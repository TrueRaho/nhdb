// Optional real-PostgreSQL integration checks. Never uses DATABASE_URL or .env.
// NHDB_TEST_DATABASE_URL must explicitly point to Neon's schema-only "tests"
// branch, database nhdb_test, or a disposable local nhdb_test/nhdb_test_*.
// Never production. Every test builds and drops only its own nhdb_test_* schema.
// Set PG_BIN_DIR if PostgreSQL's psql is not on PATH.
import { execFile, execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isLegacySource, isSourceKey, legacyUrl, MAX_URL, siteKey, titleUrl } from "../lib/sources";
import { claimStatements, COLLECTION_TABLES } from "../scripts/lib/claim";
import type { Prisma } from "../lib/generated/prisma/client";
import type { ScrapeResult } from "../lib/scrape-payload";
import { relinkSql, titleUpsertSql, type LinkKind } from "../lib/title-upsert";
import { coverBytePrecheckSql, usageBudgetSql, userWriteLockSql, type UsageBudget } from "../lib/usage-budget";
import { COVER_GLOBAL_BYTES, COVER_GLOBAL_REQUESTS, COVER_USER_BYTES, COVER_USER_REQUESTS, READ_LIMIT, TITLE_LIMIT } from "../lib/usage-limits";
import { markReadSql } from "../lib/read-log";
import { AUDIT_TITLES_SQL, auditTitleIds, parseAuditTitles } from "../scripts/lib/audit-title-ids";
import { accountDeletionSql } from "../lib/account-deletion";
import { mergeTitlesSql } from "../lib/title-merge";
import { pairVerdictSql, seriesPositionsSql } from "../lib/title-pairs";

const databaseUrl = process.env.NHDB_TEST_DATABASE_URL;
const psql = process.env.PG_BIN_DIR ? join(process.env.PG_BIN_DIR, "psql") : "psql";
let schema = "";

function query(sql: string) {
  return execFileSync(psql, ["-X", "-q", "-A", "-t", "--set=ON_ERROR_STOP=1", "--dbname", databaseUrl!], {
    input: `SET search_path TO "${schema}";\n${sql}`,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

// Separate live psql sessions are needed to test competing transactions.
function concurrentQuery(sql: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(psql, ["-X", "-q", "-A", "-t", "--set=ON_ERROR_STOP=1", "--dbname", databaseUrl!],
      { encoding: "utf8" }, (error, stdout) => error ? reject(error) : resolve(stdout.trim()));
    child.stdin!.end(`SET search_path TO "${schema}";\n${sql}`);
  });
}

function assertDisposable(raw: string) {
  const url = new URL(raw);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const neon = /^[a-z0-9.-]+\.neon\.tech$/i.test(url.hostname) && url.pathname === "/nhdb_test";
  const authority = raw.match(/^postgres(?:ql)?:\/\/([^/?#]*)/i)?.[1] ?? "";
  const safeAuthority = authority && (authority.match(/@/g)?.length ?? 0) <= 1 &&
    !/[\s\\]/.test(authority) && !/%(?:2f|5c|40|3f|23)/i.test(authority);
  const safeQuery = [...url.searchParams.keys()].every((key) => ["sslmode", "channel_binding"].includes(key));
  if (!(neon || local && /^\/nhdb_test(?:_[a-z0-9_]+)?$/i.test(url.pathname)) ||
      !["postgres:", "postgresql:"].includes(url.protocol) || !safeAuthority || !safeQuery || url.hash) {
    throw new Error("NHDB_TEST_DATABASE_URL must point to local nhdb_test/nhdb_test_* or Neon tests/nhdb_test; only sslmode/channel_binding query options are allowed.");
  }
}

describe("DB integration target guard", () => {
  it.each(["postgresql://nhdb_test@127.0.0.1:55432/nhdb_test", "postgresql://localhost/nhdb_test_audit", "postgres://[::1]/nhdb_test",
    "postgresql://u:p@ep-x.c-2.eu-west-2.aws.neon.tech/nhdb_test?sslmode=require&channel_binding=require",
    "postgresql://localhost/nhdb_test?sslmode=disable",
  ])("accepts an approved disposable target: %s", (raw) => {
    expect(() => assertDisposable(raw)).not.toThrow();
  });
  it.each([
    "postgresql://cloud.example/nhdb_test",
    "postgresql://127.0.0.1/nhdb_test?host=cloud.example",
    "postgresql://127.0.0.1/production",
    "postgresql://ep-x.neon.tech/neondb",
    "postgresql://ep-x.neon.tech/nhdb_test_other",
    "postgresql://ep-x.neon.tech.evil.example/nhdb_test",
    "postgresql://evil.example@ep-x.neon.tech@127.0.0.1/nhdb_test",
    "postgresql://u%40evil:p@ep-x.neon.tech/nhdb_test",
    "postgresql://ep-x.neon.tech/nhdb_test#fragment",
    ...["host=evil", "hostaddr=1.2.3.4", "dbname=neondb", "options=x", "service=x", "port=5432", "user=other", "password=x"].map((query) => `postgresql://ep-x.neon.tech/nhdb_test?${query}`),
  ])("refuses a cloud or non-disposable test target before psql: %s", (raw) => {
    expect(() => assertDisposable(raw)).toThrow();
  });
});

// A statement the app binds, with its values written in as SQL literals for
// psql. Test parameters only — never an arbitrary value.
function withLiterals(q: Prisma.Sql): string {
  return q.text.replace(/\$(\d+)/g, (_, index: string) => {
    const v = q.values[Number(index) - 1];
    if (v === null) return "NULL";
    if (typeof v === "number") return String(v);
    if (typeof v === "string") return `'${v.replaceAll("'", "''")}'`;
    throw new Error(`no literal for ${typeof v}`);
  });
}

function claimSql(owner: string) {
  // The production driver binds these values. psql's input needs SQL literals;
  // escape only the test parameters, never identifiers or an arbitrary URL.
  return "BEGIN;\n" + claimStatements(owner).map(({ text, values }) =>
    text.replace(/\$(\d+)/g, (_, index: string) => `'${values[Number(index) - 1].replaceAll("'", "''")}'`) + ";",
  ).join("\n") + "\nCOMMIT;";
}

// Every migration directory, in the lexicographic order prisma replays them.
const migrationNames = () => readdirSync("prisma/migrations").filter((name) => /^\d+[a-z]?_/.test(name)).sort();

describe("usage budget migration (offline)", () => {
  it("replays 9b immediately after 9a and only adds a new table", () => {
    const names = migrationNames();
    expect(names.indexOf("9b_usage_budgets")).toBe(names.indexOf("9a_any_site_titles") + 1);
    const sql = readFileSync("prisma/migrations/9b_usage_budgets/migration.sql", "utf8")
      .replace(/--[^\n]*/g, "");
    expect(sql).toMatch(/CREATE TABLE usage_budget/);
    expect(sql).toContain("PRIMARY KEY (kind, user_id)");
    expect(sql).toContain("used BIGINT NOT NULL CHECK (used >= 0)");
    expect(sql).not.toMatch(/\b(?:ALTER|DROP|TRUNCATE|DELETE|UPDATE)\b/i);
  });
});

// The single-user rows migration 6 has to adopt.
const SINGLE_USER_ROWS = `INSERT INTO titles (hashtag, title_name, image_link, pages, uploaded_at)
  VALUES (101, 'legacy one', '/one', 10, '2026-01-01'), (102, 'legacy two', '/two', 20, '2026-01-02');
  INSERT INTO tags (tag_name, tag_link) VALUES ('shared', '/tag/shared');
  INSERT INTO titlestotags (hashtag, id_tag) SELECT t.hashtag, e.id_tag FROM titles t CROSS JOIN tags e;
  INSERT INTO artists (artist_name, artist_link) VALUES ('artist', '/artist');
  INSERT INTO titlestoartists SELECT 101, id_artist FROM artists;
  INSERT INTO groups (group_name, group_link) VALUES ('group', '/group');
  INSERT INTO titlestogroups SELECT 101, id_group FROM groups;
  INSERT INTO characters (character_name, character_link) VALUES ('character', '/character');
  INSERT INTO titlestocharacters SELECT 101, id_character FROM characters;
  INSERT INTO parodies (parodie_name, parodie_link) VALUES ('parody', '/parody');
  INSERT INTO titlestoparodies SELECT 101, id_parodie FROM parodies;
  INSERT INTO read_logs (hashtag) VALUES (101);`;

// Builds a fresh schema from every migration in deploy order. `seeds` maps a
// migration to SQL run just before it applies — rows written by the app
// version that migration has to adopt.
function migrate(seeds: Record<string, string>) {
  const migrations = migrationNames();
  for (const name of Object.keys(seeds)) {
    if (!migrations.includes(name)) throw new Error(`seed for a migration that does not exist: ${name}`);
  }
  schema = `nhdb_test_${process.pid}_${crypto.randomUUID().replaceAll("-", "")}`;
  query(`CREATE SCHEMA "${schema}";`);
  for (const name of migrations) {
    if (seeds[name]) query(seeds[name]);
    query(readFileSync(join("prisma/migrations", name, "migration.sql"), "utf8"));
  }
}

function addOtherUser() {
  query(`INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages, uploaded_at)
    VALUES ('other', 101, 'nhentai', '101', 'other title', '/one', 1, '2026-01-01');
    INSERT INTO tags (user_id, tag_name, tag_link) VALUES ('other', 'shared', '/tag/shared');
    INSERT INTO titlestotags (user_id, hashtag, id_tag)
    SELECT 'other', 101, id_tag FROM tags WHERE user_id = 'other';`);
}

// Neon "tests" pays a TLS round trip per psql call and replays migrations per
// test: seconds rather than milliseconds. Local disposable databases work too.
const DB_TIMEOUT = 120_000;

describe.skipIf(!databaseUrl)("multi-user PostgreSQL migration", { timeout: DB_TIMEOUT }, () => {
  beforeEach(() => {
    assertDisposable(databaseUrl!);
    // Replay in deploy order, seeding the single-user rows 6 has to adopt just
    // before it, then carry on through every later migration.
    migrate({ "6_multi_user": SINGLE_USER_ROWS });
  }, DB_TIMEOUT);

  afterEach(() => {
    if (schema) query(`DROP SCHEMA "${schema}" CASCADE;`);
    schema = "";
  }, DB_TIMEOUT);

  it("deletes the caller's collection at commit while preserving all quota counters and other users", () => {
    query(claimSql("user-a"));
    addOtherUser();
    const entities = [
      ["artists", "artist_name", "artist_link", "titlestoartists", "id_artist"],
      ["groups", "group_name", "group_link", "titlestogroups", "id_group"],
      ["characters", "character_name", "character_link", "titlestocharacters", "id_character"],
      ["parodies", "parodie_name", "parodie_link", "titlestoparodies", "id_parodie"],
      ["tags", "tag_name", "tag_link", "titlestotags", "id_tag"],
    ];
    for (const [table, name, link, joins, id] of entities) {
      if (table !== "tags") query(`
        INSERT INTO ${table} (user_id, ${name}, ${link}) VALUES ('other', 'shared', '/shared');
        INSERT INTO ${joins} (user_id, hashtag, ${id}) SELECT 'other', 101, ${id} FROM ${table} WHERE user_id = 'other';
      `);
      // Orphans with no deleted join are unreachable by the deferred triggers.
      query(`INSERT INTO ${table} (user_id, ${name}, ${link}) VALUES ('user-a', 'unlinked', '/unlinked');`);
    }
    query(`INSERT INTO read_logs (user_id, hashtag) VALUES ('other', 101);
      INSERT INTO scraper_endpoints (user_id, position, url, secret_enc)
        VALUES ('user-a', 0, 'https://a.example', 'encrypted-a'), ('other', 0, 'https://b.example', 'encrypted-b');
      INSERT INTO api_keys (user_id, source, key_enc)
        VALUES ('user-a', 'nhentai', 'encrypted-a'), ('other', 'nhentai', 'encrypted-b');
      INSERT INTO favorites (user_id, kind, name, links)
        VALUES ('user-a', 'artists', 'quill hoza', '{https://a.example/artist/quill-hoza/}'),
               ('other', 'tags', 'glasses', '{}');
      INSERT INTO scrape_budget (user_id, window_at, used) VALUES ('user-a', NOW(), 3), ('other', NOW(), 4);
      INSERT INTO usage_budget (kind, user_id, window_at, used) VALUES
        ('export', 'user-a', NOW(), 20), ('read', 'user-a', NOW(), 2), ('commit', 'other', NOW(), 3),
        ('commit', 'user-a', NOW(), 240), ('cover-user', 'user-a', NOW(), 1234),
        ('cover-request-user', 'user-a', NOW(), 10000),
        ('cover-global', '', NOW(), 100);`);
    // Discover ALL user_id tables, including any added in future migrations.
    const tables = query(`SELECT table_name FROM information_schema.columns
      WHERE table_schema = '${schema}' AND column_name = 'user_id' ORDER BY table_name`).split("\n");
    const snapshot = (table: string) => query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]'::jsonb)
      FROM "${table}" t WHERE user_id <> 'user-a'`);
    const others = tables.map(snapshot);
    const ownBudgets = new Map(["scrape_budget", "usage_budget"].map((table) => [table,
      query(`SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) FROM ${table} t WHERE user_id = 'user-a'`),
    ]));
    query(`BEGIN; ${accountDeletionSql("user-a").map((sql) => withLiterals(sql) + ";").join("\n")} COMMIT;`);
    for (let i = 0; i < tables.length; i++) {
      if (ownBudgets.has(tables[i])) {
        expect(query(`SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) FROM "${tables[i]}" t WHERE user_id = 'user-a'`))
          .toBe(ownBudgets.get(tables[i]));
      } else {
        expect(query(`SELECT count(*) FROM "${tables[i]}" WHERE user_id = 'user-a'`), tables[i]).toBe("0");
      }
      expect(snapshot(tables[i]), tables[i]).toBe(others[i]);
    }
    // A surviving login cannot delete data, sign back in and export past its cap.
    expect(query(withLiterals(usageBudgetSql({
      kind: "export", userId: "user-a", amount: 1, limit: 20, period: "day", message: "limit",
    })))).toBe("");
  });

  it("rolls back all account data deletion statements together", () => {
    query(claimSql("user-a"));
    query(`INSERT INTO scrape_budget (user_id, window_at, used) VALUES ('user-a', NOW(), 3);`);
    const before = query("SELECT row_to_json(t) FROM titles t ORDER BY hashtag");
    query(`BEGIN; ${accountDeletionSql("user-a").map((sql) => withLiterals(sql) + ";").join("\n")} ROLLBACK;`);
    expect(query("SELECT row_to_json(t) FROM titles t ORDER BY hashtag")).toBe(before);
    expect(query("SELECT count(*) FROM scrape_budget WHERE user_id = 'user-a'")).toBe("1");
    expect(query("SELECT count(*) FROM tags WHERE user_id = 'user-a'")).toBe("1");
  });

  describe("9f_title_pairs", () => {
    const title = (id: string): ScrapeResult => ({
      source: "nhentai", source_id: id, url: `https://nhentai.net/g/${id}/`, title_name: "Title",
      image_link: "", pages: 1, uploaded_at: null, tags: [], artists: [], groups: [], characters: [], parodies: [],
    });
    const save = (...ids: string[]) => { for (const id of ids) query(withLiterals(titleUpsertSql("u", title(id)))); };
    const pair = (user: string, a: number, b: number, verdict = "distinct") =>
      query(`INSERT INTO title_pairs (user_id, a, b, verdict) VALUES ('${user}', ${a}, ${b}, '${verdict}')`);

    it("stores a pair of one user's titles once, smaller first, and drops it with either title", () => {
      save("41", "42");
      expect(() => pair("u", 42, 41)).toThrow(/title_pairs_order_check/);
      expect(() => pair("u", 41, 42, "same")).toThrow(/title_pairs_verdict_check/);
      expect(() => pair("u", 41, 999)).toThrow(/title_pairs_b_fkey/);
      expect(() => pair("other", 41, 42)).toThrow(/title_pairs_a_fkey/);
      pair("u", 41, 42);
      expect(() => pair("u", 41, 42)).toThrow(/title_pairs_pkey/);
      // "Not one work" and "one series" are separate questions…
      pair("u", 41, 42, "series");
      // … but a pair holds one series answer.
      expect(() => pair("u", 41, 42, "not_series")).toThrow(/title_pairs_series_key/);
      query("DELETE FROM titles WHERE user_id = 'u' AND hashtag = 42");
      expect(query("SELECT count(*) FROM title_pairs")).toBe("0");
    });

    it("lets a series answer replace the earlier one and leaves 'distinct' alone", () => {
      save("41", "42", "43");
      query(withLiterals(pairVerdictSql("u", [[41, 42]], "distinct")));
      query(withLiterals(pairVerdictSql("u", [[41, 42]], "distinct")));
      query(withLiterals(pairVerdictSql("u", [[42, 41], [41, 43]], "series")));
      query(withLiterals(pairVerdictSql("u", [[41, 42]], "not_series")));
      expect(query("SELECT a, b, verdict FROM title_pairs ORDER BY a, b, verdict"))
        .toBe("41|42|distinct\n41|42|not_series\n41|43|series");
      // A title deleted since the page was drawn fails the answer as a whole.
      expect(() => query(withLiterals(pairVerdictSql("u", [[41, 43], [41, 999]], "not_series")))).toThrow(/title_pairs_b_fkey/);
      expect(query("SELECT verdict FROM title_pairs WHERE a = 41 AND b = 43")).toBe("series");
    });

    it("keeps one copy: the others' reads, last read, added date and custom name move to it", () => {
      save("41", "42", "43", "44");
      query(`
        UPDATE titles SET created_at = '2026-01-01', read_count = 0, alter_name = NULL WHERE user_id = 'u' AND hashtag = 41;
        UPDATE titles SET created_at = '2025-01-01', read_count = 2, last_read_at = '2025-03-01', alter_name = 'Garden'
          WHERE user_id = 'u' AND hashtag = 42;
        UPDATE titles SET created_at = '2025-06-01', read_count = 1, last_read_at = '2025-05-01', alter_name = 'Later'
          WHERE user_id = 'u' AND hashtag = 43;
        INSERT INTO read_logs (user_id, hashtag, read_at)
          VALUES ('u', 42, '2025-02-01'), ('u', 42, '2025-03-01'), ('u', 43, '2025-05-01'), ('u', 44, '2025-07-01');
        INSERT INTO title_pairs (user_id, a, b, verdict) VALUES ('u', 42, 43, 'distinct');`);
      const [fold, moveReads, remove] = mergeTitlesSql("u", 41, [42, 43]);
      const out = query(`BEGIN; ${withLiterals(userWriteLockSql("u"))}; ${withLiterals(fold)};
        ${withLiterals(moveReads)}; ${withLiterals(remove)}; COMMIT;`);
      expect(out.split("\n").filter(Boolean).sort()).toEqual(["41", "42", "43"]);
      expect(query(`SELECT read_count, last_read_at, created_at, alter_name FROM titles
        WHERE user_id = 'u' AND hashtag = 41`)).toBe("3|2025-05-01 00:00:00|2025-01-01 00:00:00|Garden");
      expect(query("SELECT hashtag, read_count FROM titles WHERE user_id = 'u' ORDER BY hashtag")).toBe("41|3\n44|0");
      expect(query("SELECT hashtag, count(*) FROM read_logs WHERE user_id = 'u' GROUP BY hashtag ORDER BY hashtag"))
        .toBe("41|3\n44|1");
      expect(query("SELECT count(*) FROM title_pairs")).toBe("0");
    });

    it("keeps the kept title's own custom name and changes nothing when it is gone", () => {
      save("41", "42");
      query("UPDATE titles SET alter_name = 'Mine' WHERE hashtag = 41; UPDATE titles SET alter_name = 'Theirs' WHERE hashtag = 42;");
      const [fold] = mergeTitlesSql("u", 41, [42]);
      query(withLiterals(fold));
      expect(query("SELECT alter_name FROM titles WHERE hashtag = 41")).toBe("Mine");
      expect(query(withLiterals(mergeTitlesSql("u", 999, [42])[0]))).toBe("");
    });
  });

  describe("9g_series_positions", () => {
    const title = (id: string): ScrapeResult => ({
      source: "nhentai", source_id: id, url: `https://nhentai.net/g/${id}/`, title_name: "Title",
      image_link: "", pages: 1, uploaded_at: null, tags: [], artists: [], groups: [], characters: [], parodies: [],
    });
    const save = (...ids: string[]) => { for (const id of ids) query(withLiterals(titleUpsertSql("u", title(id)))); };
    const places = () => query("SELECT hashtag, position FROM series_positions ORDER BY position");

    it("gives every part its place, overwrites the order, and drops a place with its title", () => {
      save("41", "42", "43");
      query(withLiterals(seriesPositionsSql("u", [42, 41, 43])));
      expect(places()).toBe("42|0\n41|1\n43|2");
      // A move rewrites every part's place in one statement.
      query(withLiterals(seriesPositionsSql("u", [41, 42, 43])));
      expect(places()).toBe("41|0\n42|1\n43|2");
      query("DELETE FROM titles WHERE user_id = 'u' AND hashtag = 42");
      expect(places()).toBe("41|0\n43|2");
    });

    it("holds places of one user's titles only, within a collection's size", () => {
      save("41");
      expect(() => query(withLiterals(seriesPositionsSql("u", [999])))).toThrow(/series_positions_title_fkey/);
      expect(() => query(withLiterals(seriesPositionsSql("other", [41])))).toThrow(/series_positions_title_fkey/);
      expect(() => query("INSERT INTO series_positions (user_id, hashtag, position) VALUES ('u', 41, -1)"))
        .toThrow(/series_positions_position_check/);
      expect(() => query("INSERT INTO series_positions (user_id, hashtag, position) VALUES ('u', 41, 5000)"))
        .toThrow(/series_positions_position_check/);
      expect(query("SELECT count(*) FROM series_positions")).toBe("0");
    });
  });

  describe("9b_usage_budgets", () => {
    const budget: UsageBudget = {
      kind: "cover-user", userId: "u", amount: 100, limit: 200, period: "month", message: "limit",
    };
    const charge = (overrides: Partial<UsageBudget> = {}) => withLiterals(usageBudgetSql({ ...budget, ...overrides }));

    // psql equivalent of consumeUsageBudget throwing on an empty RETURNING:
    // any denied charge aborts the transaction, including earlier charges.
    const atomicCharges = (budgets: UsageBudget[]) => `BEGIN;
      DO $budget$ DECLARE n integer; BEGIN
      ${budgets.map((b) => `
        WITH charged AS (${withLiterals(usageBudgetSql(b))}) SELECT count(*) INTO n FROM charged;
        IF n = 0 THEN RAISE EXCEPTION 'usage budget denied'; END IF;
      `).join("\n")}
      END $budget$; COMMIT;`;

    it("allows exact remaining bytes, refuses overflow without increments, and resets old windows", () => {
      expect(query(charge())).toBe("100");
      expect(query(charge())).toBe("200");
      expect(query(charge({ amount: 1 }))).toBe("");
      expect(query("SELECT used FROM usage_budget WHERE kind = 'cover-user' AND user_id = 'u'")).toBe("200");
      query("UPDATE usage_budget SET window_at = window_at - INTERVAL '1 month'");
      expect(query(charge())).toBe("100");
      expect(query(charge({ userId: "v", amount: 201 }))).toBe("");
      expect(query("SELECT count(*) FROM usage_budget WHERE user_id = 'v'")).toBe("0");
    });

    it("rolls back a user charge when the global ceiling denies, and vice versa", () => {
      query(charge({ kind: "cover-global", userId: "", amount: 200 }));
      // Mirrors consumeCoverBudget: a zero-row charge causes the transaction
      // callback to throw. Explicit ROLLBACK is psql's equivalent here.
      expect(query(`BEGIN; ${charge()}; ${charge({ kind: "cover-global", userId: "", amount: 1 })}; ROLLBACK;`)).toBe("100");
      expect(query("SELECT count(*) FROM usage_budget WHERE kind = 'cover-user'")).toBe("0");
      expect(query("SELECT used FROM usage_budget WHERE kind = 'cover-global'")).toBe("200");
      query(charge({ amount: 200 }));
      expect(query(`BEGIN; ${charge({ amount: 1 })}; ROLLBACK;`)).toBe("");
      expect(query("SELECT sum(used) FROM usage_budget")).toBe("400");
    });

    it("caps new rows but re-scrapes an existing identity even above the cap", () => {
      const title: ScrapeResult = {
        source: "nhentai", source_id: "42", url: "https://nhentai.net/g/42/", title_name: "one",
        image_link: "", pages: 1, uploaded_at: null, tags: [], artists: [], groups: [], characters: [], parodies: [],
      };
      expect(query(withLiterals(titleUpsertSql("u", title)))).toBe("42|t");
      query(`INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages)
        SELECT 'u', n, 'nhentai', n::text, 'seed', '', 1 FROM generate_series(100, ${100 + TITLE_LIMIT - 1}) n`);
      expect(query(withLiterals(titleUpsertSql("u", { ...title, title_name: "updated" })))).toBe("42|f");
      expect(query(withLiterals(titleUpsertSql("u", { ...title, source_id: "43", url: "https://nhentai.net/g/43/" })))).toBe("");
      expect(query(withLiterals(titleUpsertSql("v", title)))).toBe("42|t");
      expect(query("SELECT title_name FROM titles WHERE user_id = 'u' AND hashtag = 42")).toBe("updated");
    });

    it("keeps the full printed title when a re-scrape reads none", () => {
      const title: ScrapeResult = {
        source: "nhentai", source_id: "42", url: "https://nhentai.net/g/42/", title_name: "Title",
        image_link: "", pages: 1, uploaded_at: null, tags: [], artists: [], groups: [], characters: [], parodies: [],
      };
      const full = () => query("SELECT full_title FROM titles WHERE user_id = 'u' AND hashtag = 42");
      query(withLiterals(titleUpsertSql("u", title)));
      expect(full()).toBe("");
      query(withLiterals(titleUpsertSql("u", { ...title, full_title: "[Circle] Title (COMIC ExE 53)" })));
      expect(full()).toBe("[Circle] Title (COMIC ExE 53)");
      query(withLiterals(titleUpsertSql("u", title)));
      expect(full()).toBe("[Circle] Title (COMIC ExE 53)");
      query(withLiterals(titleUpsertSql("u", { ...title, full_title: "[Circle] Title [English]" })));
      expect(full()).toBe("[Circle] Title [English]");
    });

    it("acquires the owner lock in a transaction and leaves legacy scrape budgets writable", () => {
      query(`BEGIN; ${withLiterals(userWriteLockSql("u"))}; COMMIT;`);
      query("INSERT INTO scrape_budget (user_id, window_at, used) VALUES ('old-app', NOW(), 1) ON CONFLICT (user_id) DO UPDATE SET used = scrape_budget.used + 1");
      expect(query("SELECT used FROM scrape_budget WHERE user_id = 'old-app'")).toBe("1");
    });

    it.each(["hour", "day", "month"] as const)("rolls over a %s window once, then denies without moving it or incrementing", (period) => {
      const b: UsageBudget = { ...budget, period, limit: 1, amount: 1 };
      query(withLiterals(usageBudgetSql(b)));
      query(`UPDATE usage_budget SET window_at = window_at - INTERVAL '1 ${period}', used = 1`);
      expect(query(withLiterals(usageBudgetSql(b)))).toBe("1");
      const before = query("SELECT window_at, used FROM usage_budget");
      expect(query(withLiterals(usageBudgetSql(b)))).toBe("");
      expect(query("SELECT window_at, used FROM usage_budget")).toBe(before);
    });

    it.each(["user", "global"])("byte pre-check refuses an exhausted %s counter without writes and ignores stale windows", (scope) => {
      const precheck = withLiterals(coverBytePrecheckSql("u"));
      expect(query(`BEGIN READ ONLY; ${precheck}; COMMIT;`)).toBe("");
      query(charge(scope === "user"
        ? { amount: COVER_USER_BYTES, limit: COVER_USER_BYTES }
        : { kind: "cover-global", userId: "", amount: COVER_GLOBAL_BYTES, limit: COVER_GLOBAL_BYTES }));
      const before = query("SELECT kind, user_id, window_at, used FROM usage_budget");
      expect(Number(query(`BEGIN READ ONLY; ${precheck}; COMMIT;`))).toBeGreaterThan(0);
      expect(query("SELECT kind, user_id, window_at, used FROM usage_budget")).toBe(before);
      if (scope === "user") expect(query(withLiterals(coverBytePrecheckSql("other")))).toBe("");
      query("UPDATE usage_budget SET window_at = window_at - INTERVAL '1 month'");
      expect(query(`BEGIN READ ONLY; ${precheck}; COMMIT;`)).toBe("");
    });

    it.each(["bytes", "requests"])("commits both %s counters, and rolls both back on either denial", (meter) => {
      const user: UsageBudget = meter === "bytes"
        ? { ...budget, amount: 1, limit: COVER_USER_BYTES }
        : { ...budget, kind: "cover-request-user", amount: 1, limit: COVER_USER_REQUESTS, period: "day" };
      const global: UsageBudget = meter === "bytes"
        ? { ...budget, kind: "cover-global", userId: "", amount: 1, limit: COVER_GLOBAL_BYTES }
        : { ...budget, kind: "cover-request-global", userId: "", amount: 1, limit: COVER_GLOBAL_REQUESTS };
      query(atomicCharges([user, global]));
      expect(query("SELECT count(*), sum(used) FROM usage_budget")).toBe("2|2");
      query(`UPDATE usage_budget SET used = ${global.limit} WHERE kind = '${global.kind}'`);
      let before = query("SELECT kind, used, window_at FROM usage_budget ORDER BY kind");
      expect(() => query(atomicCharges([user, global]))).toThrow(/usage budget denied/);
      expect(query("SELECT kind, used, window_at FROM usage_budget ORDER BY kind")).toBe(before);
      query(`UPDATE usage_budget SET used = CASE WHEN kind = '${user.kind}' THEN ${user.limit} ELSE 1 END`);
      before = query("SELECT kind, used, window_at FROM usage_budget ORDER BY kind");
      expect(() => query(atomicCharges([user, global]))).toThrow(/usage budget denied/);
      expect(query("SELECT kind, used, window_at FROM usage_budget ORDER BY kind")).toBe(before);
    });

    it("serializes concurrent new titles at the cap and reports exactly one created row", async () => {
      query(`INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages)
        SELECT 'u', n, 'nhentai', n::text, 'seed', '', 1 FROM generate_series(100, ${100 + TITLE_LIMIT - 2}) n`);
      const attempt = (id: number) => concurrentQuery(`BEGIN ISOLATION LEVEL READ COMMITTED;
        ${withLiterals(userWriteLockSql("u"))}; SELECT pg_sleep(0.1);
        ${withLiterals(titleUpsertSql("u", {
          source: "nhentai", source_id: String(id), url: `https://nhentai.net/g/${id}/`, title_name: "new",
          image_link: "", pages: 1, uploaded_at: null, tags: [], artists: [], groups: [], characters: [], parodies: [],
        }))}; COMMIT;`);
      const results = await Promise.all([attempt(42), attempt(43)]);
      expect(results.filter((r) => /^(42|43)\|t$/.test(r))).toHaveLength(1);
      expect(results.filter((r) => r === "")).toHaveLength(1);
      expect(query("SELECT count(*) FROM titles WHERE user_id = 'u'")).toBe(String(TITLE_LIMIT));
    });

    const read = (hashtag: number) => `BEGIN ISOLATION LEVEL READ COMMITTED;
      ${withLiterals(userWriteLockSql("u"))};
      DO $read$ DECLARE changed integer; charged integer; BEGIN
        WITH updated AS (${withLiterals(markReadSql("u", hashtag))}) SELECT count(*) INTO changed FROM updated;
        IF changed > 0 THEN
          WITH accepted AS (${charge({ kind: "read", amount: 1, limit: READ_LIMIT, period: "day" })})
            SELECT count(*) INTO charged FROM accepted;
          IF charged = 0 THEN RAISE EXCEPTION 'read budget denied'; END IF;
          INSERT INTO read_logs (user_id, hashtag) VALUES ('u', ${hashtag});
        END IF;
      END $read$; COMMIT;`;
    const seedReads = () => query(`INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages)
      VALUES ('u', 42, 'nhentai', '42', 't', '', 1), ('u', 43, 'nhentai', '43', 't', '', 1)`);

    it("dedupes repeat reads without a log, count increment or budget charge, and admits a later read", () => {
      seedReads();
      query(read(42));
      const before = query("SELECT read_count, last_read_at FROM titles WHERE user_id = 'u' AND hashtag = 42");
      query(read(42));
      expect(query("SELECT read_count, last_read_at FROM titles WHERE user_id = 'u' AND hashtag = 42")).toBe(before);
      expect(query("SELECT count(*) FROM read_logs WHERE user_id = 'u'")).toBe("1");
      expect(query("SELECT used FROM usage_budget WHERE kind = 'read' AND user_id = 'u'")).toBe("1");
      query("UPDATE titles SET last_read_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '11 minutes' WHERE user_id = 'u' AND hashtag = 42");
      query(read(42));
      expect(query("SELECT read_count FROM titles WHERE user_id = 'u' AND hashtag = 42")).toBe("2");
      expect(query("SELECT count(*) FROM read_logs WHERE user_id = 'u'")).toBe("2");
    });

    it("rolls back the title update and log on the daily read cap, then resets the next UTC day", () => {
      seedReads();
      query(charge({ kind: "read", amount: READ_LIMIT, limit: READ_LIMIT, period: "day" }));
      expect(() => query(read(42))).toThrow(/read budget denied/);
      expect(query("SELECT read_count, last_read_at IS NULL FROM titles WHERE user_id = 'u' AND hashtag = 42")).toBe("0|t");
      expect(query("SELECT count(*) FROM read_logs WHERE user_id = 'u'")).toBe("0");
      expect(query("SELECT used FROM usage_budget WHERE kind = 'read' AND user_id = 'u'")).toBe(String(READ_LIMIT));
      query("UPDATE usage_budget SET window_at = window_at - INTERVAL '1 day' WHERE kind = 'read'");
      query(read(42));
      expect(query("SELECT used FROM usage_budget WHERE kind = 'read' AND user_id = 'u'")).toBe("1");
      expect(query("SELECT count(*) FROM read_logs WHERE user_id = 'u'")).toBe("1");
    });

    it("serializes competing reads so the same title creates just one log", async () => {
      seedReads();
      await Promise.all([concurrentQuery(read(42)), concurrentQuery(read(42))]);
      expect(query("SELECT read_count FROM titles WHERE user_id = 'u' AND hashtag = 42")).toBe("1");
      expect(query("SELECT count(*) FROM read_logs WHERE user_id = 'u'")).toBe("1");
      expect(query("SELECT used FROM usage_budget WHERE kind = 'read' AND user_id = 'u'")).toBe("1");
    });
  });

  it("audits only the verified collection using a read-only parameterised query", () => {
    query(`INSERT INTO titles (user_id, hashtag, source, source_id, url, title_name, image_link, pages, created_at)
      VALUES ('audit-owner', 1000000001, 'manga.example', '2019', 'https://manga.example/morningledgermvylxao-2019/', 'old id', '', 1, '2026-10-05 01:00:00'),
             ('audit-owner', 1000000002, 'manga.example', 'morningledgermvylxao-2019', 'https://manga.example/morningledgermvylxao-2019/', 'existing', '', 1, '2026-10-04'),
             ('other-owner', 1000000001, 'manga.example', '2019', 'https://manga.example/morningledgermvylxao-2019/', 'other', '', 1, '2026-10-05');`);
    expect(query(`SELECT pg_typeof(t.created_at)::text FROM (${AUDIT_TITLES_SQL.replace("$1", "'audit-owner'")}) t LIMIT 1`)).toBe("text");
    const rows = query(`BEGIN READ ONLY;
      PREPARE audit(text) AS SELECT COALESCE(json_agg(t), '[]'::json) FROM (${AUDIT_TITLES_SQL}) t;
      EXECUTE audit('audit-owner'); COMMIT;`);
    const report = auditTitleIds(parseAuditTitles(JSON.parse(rows)));
    expect(report).toMatchObject({ scanned: 2, in_window: 1, mismatches: [{ user_id: "audit-owner", hashtag: 1000000001, current_id: "morningledgermvylxao-2019", collides_with: [1000000002] }] });
    expect(report.mismatches[0].created_at).toBe("2026-10-05T01:00:00.000Z");
    expect(query("SELECT source_id FROM titles WHERE user_id = 'audit-owner' AND hashtag = 1000000001")).toBe("2019");
    expect(() => query("BEGIN READ ONLY; UPDATE titles SET title_name = 'must not write'; COMMIT;")).toThrow(/read-only transaction/);
  });

  it("backfills every table without leaving a default owner", () => {
    for (const table of COLLECTION_TABLES) {
      expect(query(`SELECT bool_and(user_id = 'nhdb:unclaimed') FROM "${table}"`)).toBe("t");
    }
    // Scoped to the collection: later migrations add user_id to tables of
    // their own (scrape_budget, scraper_endpoints) that 6 never backfilled.
    expect(query(`SELECT count(*) FROM information_schema.columns
      WHERE table_schema = '${schema}' AND column_name = 'user_id'
        AND table_name IN (${COLLECTION_TABLES.map((t) => `'${t}'`).join(", ")})
        AND is_nullable = 'NO' AND column_default IS NULL`)).toBe(String(COLLECTION_TABLES.length));
    expect(query("SELECT avg_tag_value FROM titles WHERE hashtag = 101")).toBe("2");
    expect(query("SELECT title_count FROM tags")).toBe("2");
  });

  it("rejects cross-user entity links and read history", () => {
    addOtherUser();
    for (const [table, entity, id] of [
      ["titlestoartists", "artists", "id_artist"], ["titlestogroups", "groups", "id_group"],
      ["titlestocharacters", "characters", "id_character"], ["titlestoparodies", "parodies", "id_parodie"],
      ["titlestotags", "tags", "id_tag"],
    ]) {
      expect(() => query(`INSERT INTO "${table}" (user_id, hashtag, "${id}")
        SELECT 'other', 101, "${id}" FROM "${entity}" WHERE user_id = 'nhdb:unclaimed'`)).toThrow();
    }
    expect(() => query("INSERT INTO read_logs (user_id, hashtag) VALUES ('other', 102)")).toThrow();
  });

  it("isolates duplicate hashtags, tag counts, averages and cascading cleanup", () => {
    addOtherUser();
    expect(query("SELECT avg_tag_value FROM titles WHERE user_id = 'other' AND hashtag = 101")).toBe("1");
    expect(query("SELECT avg_tag_value FROM titles WHERE user_id = 'nhdb:unclaimed' AND hashtag = 101")).toBe("2");
    query(`INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages, uploaded_at)
      VALUES ('other', 103, 'nhentai', '103', 'three', '/three', 1, '2026-01-01'),
             ('other', 104, 'nhentai', '104', 'four', '/four', 1, '2026-01-01');
      INSERT INTO titlestotags (user_id, hashtag, id_tag)
      SELECT t.user_id, t.hashtag, e.id_tag FROM titles t JOIN tags e ON e.user_id = t.user_id
      WHERE t.user_id = 'other' AND t.hashtag <> 101;`);
    expect(query("SELECT avg_tag_value FROM titles WHERE user_id = 'other' AND hashtag = 101")).toBe("3");
    expect(query("SELECT avg_tag_value FROM titles WHERE user_id = 'nhdb:unclaimed' AND hashtag = 101")).toBe("2");
    query("DELETE FROM titles WHERE user_id = 'other' AND hashtag <> 101");
    expect(query("SELECT title_count FROM tags WHERE user_id = 'other'")).toBe("1");
    expect(query("SELECT avg_tag_value FROM titles WHERE user_id = 'other' AND hashtag = 101")).toBe("1");
    query("DELETE FROM titles WHERE user_id = 'other'");
    expect(query("SELECT count(*) FROM tags WHERE user_id = 'other'")).toBe("0");
    expect(query("SELECT title_count FROM tags WHERE user_id = 'nhdb:unclaimed'")).toBe("2");
  });

  it("keeps reused entities through a delete/reinsert transaction", () => {
    query(`BEGIN;
      DELETE FROM titlestoartists WHERE user_id = 'nhdb:unclaimed' AND hashtag = 101;
      INSERT INTO titlestoartists (user_id, hashtag, id_artist) SELECT user_id, 101, id_artist FROM artists;
      COMMIT;`);
    expect(query("SELECT count(*) FROM artists")).toBe("1");
  });

  it("claims every legacy table atomically and allows a harmless repeat", () => {
    query(claimSql("new-owner"));
    for (const table of COLLECTION_TABLES) {
      expect(query(`SELECT bool_and(user_id = 'new-owner') FROM "${table}"`)).toBe("t");
    }
    expect(query("SELECT avg_tag_value FROM titles WHERE hashtag = 101")).toBe("2");
    expect(query("SELECT title_count FROM tags")).toBe("2");
    expect(() => query(claimSql("new-owner"))).not.toThrow();
  });

  it("refuses a populated target without changing either collection", () => {
    addOtherUser();
    expect(() => query(claimSql("other"))).toThrow("already has a collection");
    expect(query("SELECT count(*) FROM titles WHERE user_id = 'nhdb:unclaimed'")).toBe("2");
    expect(query("SELECT count(*) FROM titles WHERE user_id = 'other'")).toBe("1");
  });

  describe("9_title_sources", () => {
    const insert = (values: string) =>
      query(`INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages, uploaded_at)
        VALUES ${values}`);

    it("files every existing title as the nhentai gallery it always was", () => {
      expect(query("SELECT string_agg(source || ':' || source_id, ',' ORDER BY hashtag) FROM titles"))
        .toBe("nhentai:101,nhentai:102");
    });

    it("keeps the two hashtag ranges apart", () => {
      // An nhentai row's hashtag is its id, below 1e9…
      expect(() => insert("('u', 5, 'nhentai', '6', 't', '', 1, NULL)")).toThrow();
      expect(() => insert("('u', 1000000000, 'nhentai', '1000000000', 't', '', 1, NULL)")).toThrow();
      // …and nothing else may sit in that range.
      expect(() => insert("('u', 5, 'hitomi', '5', 't', '', 1, NULL)")).toThrow();
      expect(() => insert("('u', 1000000000, 'Hitomi!', '5', 't', '', 1, NULL)")).toThrow();
      expect(() => insert("('u', 1000000000, 'hitomi', '', 't', '', 1, NULL)")).toThrow();
      insert("('u', 5, 'nhentai', '5', 't', '', 1, NULL)");
      insert("('u', 1000000000, 'hitomi', '5', 't', '', 1, NULL)");
    });

    it("refuses a second row for the same title of the same user, not of another user", () => {
      insert("('u', 1000000001, 'hitomi', '5', 't', '', 1, NULL)");
      expect(() => insert("('u', 1000000002, 'hitomi', '5', 't', '', 1, NULL)")).toThrow();
      insert("('v', 1000000003, 'hitomi', '5', 't', '', 1, NULL)");
    });

    it("hands out foreign keys from 1e9 and stores an unknown upload date", () => {
      expect(query("SELECT nextval('titles_foreign_hashtag_seq')")).toBe("1000000000");
      insert("('u', nextval('titles_foreign_hashtag_seq'), 'hentai2read', 'a_b', 't', '', 0, NULL)");
      expect(query("SELECT hashtag, uploaded_at IS NULL FROM titles WHERE source_id = 'a_b'")).toBe("1000000001|t");
    });

    it("upserts by (user, source, source_id) and burns no key on a re-scrape", () => {
      // The statement upsertScrapedTitle runs, with literals for its parameters.
      const upsert = (title: string) => query(`
        INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages, uploaded_at)
        VALUES ('u', COALESCE(
            (SELECT hashtag FROM titles WHERE user_id = 'u' AND source = 'hitomi' AND source_id = '77'),
            nextval('titles_foreign_hashtag_seq')),
          'hitomi', '77', '${title}', '', 3, NULL::date)
        ON CONFLICT (user_id, source, source_id) DO UPDATE SET
          title_name = EXCLUDED.title_name, image_link = EXCLUDED.image_link,
          pages = EXCLUDED.pages, uploaded_at = EXCLUDED.uploaded_at
        RETURNING hashtag`);
      const first = upsert("one");
      expect(upsert("two")).toBe(first);
      expect(query("SELECT title_name FROM titles WHERE source_id = '77'")).toBe("two");
      expect(query("SELECT last_value FROM titles_foreign_hashtag_seq")).toBe(first);
    });
  });

  describe("9a_any_site_titles", () => {
    const lit = (v: string | null) => (v === null ? "NULL" : `'${v.replaceAll("'", "''")}'`);
    const insert = (values: string) =>
      query(`INSERT INTO titles (user_id, hashtag, source, source_id, url, title_name, image_link, pages, uploaded_at)
        VALUES ${values}`);
    const row = (hashtag: string | number, source: string, id: string, url: string | null, image = "") =>
      `('u', ${hashtag}, ${lit(source)}, ${lit(id)}, ${lit(url)}, 't', ${lit(image)}, 1, NULL)`;

    // The statement upsertScrapedTitle runs (lib/title-upsert.ts), for user 'u'.
    const save = (title: Partial<ScrapeResult> & Pick<ScrapeResult, "source" | "source_id" | "url">) =>
      query(withLiterals(titleUpsertSql("u", {
        title_name: "t", image_link: "", pages: 3, uploaded_at: null,
        tags: [], artists: [], groups: [], characters: [], parodies: [], ...title,
      }))).split("|")[0]; // This helper returns the key; 9b tests pin `created` too.
    const upsertNow = (source: string, id: string, url: string, title = "t") =>
      save({ source, source_id: id, url, title_name: title });

    // The same statement as the previous (migration 9) app version ran it: it
    // knows nothing of `url`, and may still be serving while 9a is applied.
    const upsertBefore9a = (source: string, id: string, title = "t") => query(`
      INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages, uploaded_at)
      VALUES ('u', COALESCE(
          (SELECT hashtag FROM titles WHERE user_id = 'u' AND source = ${lit(source)} AND source_id = ${lit(id)}),
          nextval('titles_foreign_hashtag_seq')),
        ${lit(source)}, ${lit(id)}, ${lit(title)}, '', 3, NULL::date)
      ON CONFLICT (user_id, source, source_id) DO UPDATE SET
        title_name = EXCLUDED.title_name, image_link = EXCLUDED.image_link,
        pages = EXCLUDED.pages, uploaded_at = EXCLUDED.uploaded_at
      RETURNING hashtag`);

    it("replays right after 9_title_sources", () => {
      // '_' sorts before 'a', so the lexicographic replay keeps the order.
      const names = migrationNames();
      expect(names.indexOf("9a_any_site_titles")).toBe(names.indexOf("9_title_sources") + 1);
    });

    it("gives every legacy title the page address lib/sources.ts rebuilds for it", () => {
      // Rebuild with one row per legacy key, written the migration-9 way
      // (no url column yet), in place when 9a runs.
      query(`DROP SCHEMA "${schema}" CASCADE;`);
      migrate({
        "6_multi_user": SINGLE_USER_ROWS,
        "9a_any_site_titles": `INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages, uploaded_at)
          VALUES ('u', 177013, 'nhentai', '177013', 't', '', 1, NULL),
            ('u', nextval('titles_foreign_hashtag_seq'), 'ehentai', '899557/edd545586a', 't', '', 1, NULL),
            ('u', nextval('titles_foreign_hashtag_seq'), 'hitomi', '1234567', 't', '', 1, NULL),
            ('u', nextval('titles_foreign_hashtag_seq'), 'hentaifox', '42', 't', '', 1, NULL),
            ('u', nextval('titles_foreign_hashtag_seq'), 'imhentai', '1000', 't', '', 1, NULL),
            ('u', nextval('titles_foreign_hashtag_seq'), 'pururin', '12345', 't', '', 1, NULL),
            ('u', nextval('titles_foreign_hashtag_seq'), 'hentai2read', 'morning_ledger_sctoaea', 't', '', 1, NULL);`,
      });
      const rows = query("SELECT source, source_id, url FROM titles ORDER BY user_id, hashtag")
        .split("\n").map((line) => line.split("|"));
      expect(Object.fromEntries(rows.map(([source, id, url]) => [`${source}:${id}`, url]))).toEqual({
        "nhentai:101": "https://nhentai.net/g/101/",
        "nhentai:102": "https://nhentai.net/g/102/",
        "nhentai:177013": "https://nhentai.net/g/177013/",
        "ehentai:899557/edd545586a": "https://e-hentai.org/g/899557/edd545586a/",
        "hitomi:1234567": "https://hitomi.la/galleries/1234567.html",
        "hentaifox:42": "https://hentaifox.com/gallery/42/",
        "imhentai:1000": "https://imhentai.xxx/gallery/1000/",
        "pururin:12345": "https://pururin.me/gallery/12345/x",
        "hentai2read:morning_ledger_sctoaea": "https://hentai2read.com/morning_ledger_sctoaea/",
      });
      // The SQL CASE and the app's LEGACY table must name the same pages, or
      // a re-scrape of a backfilled row would move it to another address.
      for (const [source, id, url] of rows) {
        expect(isLegacySource(source)).toBe(true);
        expect(url).toBe(legacyUrl(source, id));
      }
      expect(new Set(rows.map(([source]) => source)).size).toBe(7);
    });

    it("files a title from any site under its host name, with a surrogate key and its page", () => {
      // Not a legacy site: siteKey keeps the host name as the source.
      expect(siteKey("hentaiera.com")).toBe("hentaiera.com");
      const first = upsertNow("hentaiera.com", "1234567", "https://hentaiera.com/gallery/1234567/", "one");
      expect(Number(first)).toBeGreaterThanOrEqual(1_000_000_000);
      // A re-scrape keeps the key, burns none, and stores the page it read now.
      expect(upsertNow("hentaiera.com", "1234567", "https://hentaiera.com/g/1234567/", "two")).toBe(first);
      expect(query("SELECT url, title_name FROM titles WHERE source = 'hentaiera.com'"))
        .toBe("https://hentaiera.com/g/1234567/|two");
      expect(query("SELECT last_value FROM titles_foreign_hashtag_seq")).toBe(first);
      // The same id on another site is another title; ids need not be numbers.
      expect(upsertNow("hentairox.com", "1234567", "https://hentairox.com/gallery/1234567/")).not.toBe(first);
      upsertNow("exhentai.org", "899557/edd545586a", "https://exhentai.org/g/899557/edd545586a/");
      upsertNow("doujins.com", "some-series/some-title-84234", "http://doujins.com/some-series/some-title-84234");
      expect(query("SELECT count(*) FROM titles WHERE user_id = 'u'")).toBe("4");
    });

    it("is as wide as the write boundary lets a title be", () => {
      // The longest host name isSourceKey admits, the longest id and the
      // longest page and cover addresses parseScrapePayload admits.
      const host = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;
      const fill = (prefix: string, length: number) => prefix + "x".repeat(length - prefix.length);
      const id = "9".repeat(255);
      const url = fill(`https://${host}/g/`, MAX_URL);
      const cover = fill("https://cdn.example-cdn.net/signed/", MAX_URL);
      expect(host).toHaveLength(253);
      expect(isSourceKey(host)).toBe(true);
      insert(row(1_000_000_000, host, id, url, cover));
      expect(query("SELECT length(source), length(source_id), length(url), length(image_link) FROM titles WHERE user_id = 'u'"))
        .toBe(`253|255|${MAX_URL}|${MAX_URL}`);
      expect(() => insert(row(1_000_000_001, `${host}e`, "1", null))).toThrow();
      expect(() => insert(row(1_000_000_001, "hentaiera.com", `${id}9`, null))).toThrow();
      expect(() => insert(row(1_000_000_001, "hentaiera.com", "1", `${url}x`))).toThrow();
      expect(() => insert(row(1_000_000_001, "hentaiera.com", "1", null, `${cover}x`))).toThrow();
    });

    it("refuses a source that is neither a host name nor a legacy key", () => {
      for (const source of ["Bad Host", "Hitomi!", "HentaiFox.com", "-hentaifox.com", "hentaifox.com-", ".hentaifox.com", ""]) {
        // Both the write boundary and the backstop say no.
        expect(isSourceKey(source)).toBe(false);
        expect(() => insert(row(1_000_000_000, source, "42", null))).toThrow("titles_source_format_check");
      }
      for (const id of ["", "12 34", "899557/ edd545586a"]) {
        expect(() => insert(row(1_000_000_000, "hentaifox.com", id, null))).toThrow("titles_source_format_check");
      }
      insert(row(1_000_000_000, "hentaifox.com", "42", null));
    });

    it("refuses a page address that is not a web address", () => {
      for (const url of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,<b>x</b>",
        "//hentaifox.com/gallery/42/", "ftp://hentaifox.com/gallery/42/", "/gallery/42/", ""]) {
        expect(() => insert(row(1_000_000_000, "hentaifox.com", "42", url))).toThrow("titles_url_check");
      }
      insert(row(1_000_000_000, "hentaifox.com", "42", "https://hentaifox.com/gallery/42/"));
      insert(row(1_000_000_001, "doujins.com", "84234", "http://doujins.com/series/title-84234"));
      expect(query("SELECT count(*) FROM titles WHERE user_id = 'u'")).toBe("2");
    });

    it("still files an nhentai title under its gallery id, below 1e9", () => {
      expect(() => insert(row(5, "nhentai", "6", "https://nhentai.net/g/6/"))).toThrow("titles_source_hashtag_check");
      expect(() => insert(row(1_000_000_000, "nhentai", "1000000000", "https://nhentai.net/g/1000000000/")))
        .toThrow("titles_source_hashtag_check");
      // A host-name source stays out of nhentai's range — the host nhentai
      // lives at included, which the app files under the legacy key anyway.
      expect(() => insert(row(5, "hentaiera.com", "5", "https://hentaiera.com/gallery/5/")))
        .toThrow("titles_source_hashtag_check");
      expect(() => insert(row(5, "nhentai.net", "5", "https://nhentai.net/g/5/"))).toThrow("titles_source_hashtag_check");
      expect(siteKey("nhentai.net")).toBe("nhentai");
      insert(row(5, "nhentai", "5", "https://nhentai.net/g/5/"));
      expect(query("SELECT hashtag, url FROM titles WHERE user_id = 'u'")).toBe("5|https://nhentai.net/g/5/");
    });

    it("lets two entities share a link, while names stay unique per user", () => {
      for (const [table, idCol, nameCol, linkCol] of [
        ["artists", "id_artist", "artist_name", "artist_link"], ["groups", "id_group", "group_name", "group_link"],
        ["characters", "id_character", "character_name", "character_link"],
        ["parodies", "id_parodie", "parodie_name", "parodie_link"], ["tags", "id_tag", "tag_name", "tag_link"],
      ]) {
        // The statement batchUpsertEntities runs. Two spellings that slug to
        // one page, and two entities whose off-site links the write boundary
        // dropped to "", arrive in one title's save.
        const link = `https://nhentai.net/${table}/quill-ruva/`;
        const ids = query(`
          INSERT INTO "${table}" (user_id, "${nameCol}", "${linkCol}", total_works)
          VALUES ('u', 'quill ruva', '${link}', 0), ('u', 'quill-ruva', '${link}', 0), ('u', 'x', '', 0), ('u', 'y', '', 0)
          ON CONFLICT (user_id, "${nameCol}") DO UPDATE
            SET "${linkCol}" = EXCLUDED."${linkCol}",
                total_works = COALESCE(NULLIF(EXCLUDED.total_works, 0), "${table}".total_works)
          RETURNING "${idCol}"`).split("\n");
        expect(new Set(ids).size).toBe(4);
        expect(query(`SELECT count(*) FROM "${table}" WHERE user_id = 'u' AND "${linkCol}" = '${link}'`)).toBe("2");
        expect(() => query(`INSERT INTO "${table}" (user_id, "${nameCol}", "${linkCol}") VALUES ('u', 'quill ruva', '')`))
          .toThrow(`${table}_user_id_${nameCol}_key`);
      }
      expect(query(`SELECT count(*) FROM pg_indexes WHERE schemaname = '${schema}' AND indexname LIKE '%link_key'`))
        .toBe("0");
    });

    it("keeps what a re-scrape's page no longer shows: pages, upload date, cover", () => {
      // The reader stores 0 pages, no date and no cover when a page does not
      // show them, and the page read now may show less than the one read
      // before: Hitomi's page has no count — the old adapter read it from the
      // gallery's script — and nhentai's mirrors print no date.
      const cover = "https://tn.example-cdn.net/77.webp";
      const hitomi = { source: "hitomi", source_id: "77", url: "https://hitomi.la/galleries/77.html" };
      const key = save({ ...hitomi, title_name: "one", image_link: cover, pages: 24, uploaded_at: "2020-01-02" });
      expect(save({ ...hitomi, title_name: "two", image_link: "", pages: 0, uploaded_at: null })).toBe(key);
      const stored = () => query("SELECT title_name, pages, uploaded_at, image_link FROM titles WHERE source = 'hitomi'");
      expect(stored()).toBe(`two|24|2020-01-02|${cover}`);
      // What the page does show replaces what was stored.
      save({ ...hitomi, title_name: "three", image_link: `${cover}?v=2`, pages: 30, uploaded_at: "2021-03-04" });
      expect(stored()).toBe(`three|30|2021-03-04|${cover}?v=2`);
      // The same for an nhentai title, whose key is its gallery id.
      const nh = { source: "nhentai", source_id: "177013", url: "https://nhentai.net/g/177013/" };
      expect(save({ ...nh, pages: 225, uploaded_at: "2016-06-23", image_link: cover })).toBe("177013");
      expect(save({ ...nh, pages: 0, uploaded_at: null, image_link: "" })).toBe("177013");
      expect(query("SELECT pages, uploaded_at, image_link FROM titles WHERE source = 'nhentai' AND hashtag = 177013"))
        .toBe(`225|2016-06-23|${cover}`);
      // A first save stores what it has: nothing is invented for a new title.
      save({ source: "hentaifox", source_id: "42", url: "https://hentaifox.com/gallery/42/", pages: 0 });
      expect(query("SELECT pages, coalesce(uploaded_at::text, 'NULL'), image_link FROM titles WHERE source = 'hentaifox'"))
        .toBe("0|NULL|");
    });

    it("still takes the previous version's writes, which leave url unset", () => {
      // Expand-only: the migration-9 app may still be serving after 9a applies.
      query(`INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages, uploaded_at)
        VALUES ('u', 7, 'nhentai', '7', 't', '', 1, NULL)`);
      const key = upsertBefore9a("hitomi", "77", "one");
      expect(query("SELECT string_agg(source || ':' || coalesce(url, 'NULL'), ',' ORDER BY hashtag) FROM titles WHERE user_id = 'u'"))
        .toBe("nhentai:NULL,hitomi:NULL");
      // Such a row is still read at its legacy page.
      expect(titleUrl("nhentai", "7", null)).toBe("https://nhentai.net/g/7/");
      expect(titleUrl("hitomi", "77", null)).toBe("https://hitomi.la/galleries/77.html");
      // The new version fills it in on its next save, and the old version's
      // re-scrape — which does not name the column — leaves it alone.
      expect(upsertNow("hitomi", "77", "https://hitomi.la/galleries/77.html", "two")).toBe(key);
      expect(upsertBefore9a("hitomi", "77", "three")).toBe(key);
      expect(query("SELECT url, title_name FROM titles WHERE source = 'hitomi'"))
        .toBe("https://hitomi.la/galleries/77.html|three");
    });
  });

  // lib/title-upsert.ts relinkSql against the real migration-3/6 triggers.
  describe("title links (relinkSql)", () => {
    // Three titles of one user; #1 and #2 share tag "a", #3 carries only "a".
    function seed() {
      query(`INSERT INTO titles (user_id, hashtag, source, source_id, title_name, image_link, pages)
          SELECT 'u', n, 'nhentai', n::text, 't', '', 1 FROM generate_series(1, 3) n;
        INSERT INTO tags (user_id, tag_name, tag_link) VALUES ('u', 'a', ''), ('u', 'b', ''), ('u', 'c', '');
        INSERT INTO artists (user_id, artist_name, artist_link) VALUES ('u', 'x', ''), ('u', 'y', '');`);
      const id = (table: string, column: string, name: string) =>
        Number(query(`SELECT id_${column} FROM ${table} WHERE user_id = 'u' AND ${column}_name = '${name}'`));
      return { tag: (name: string) => id("tags", "tag", name), artist: (name: string) => id("artists", "artist", name) };
    }
    const relink = (hashtag: number, kind: LinkKind, ids: number[]) =>
      query(`BEGIN;\n${relinkSql("u", hashtag, kind, ids).map((q) => withLiterals(q) + ";").join("\n")}\nCOMMIT;`);
    const stats = () => query(`SELECT string_agg(tag_name || '=' || title_count, ',' ORDER BY tag_name) FROM tags WHERE user_id = 'u';
      SELECT string_agg(hashtag || '=' || coalesce(avg_tag_value::text, 'NULL'), ',' ORDER BY hashtag) FROM titles WHERE user_id = 'u'`);
    // xmin moves whenever a row is rewritten, so an unchanged one proves no trigger touched it.
    const versions = () => query("SELECT string_agg(xmin::text, ',' ORDER BY hashtag) FROM titles WHERE user_id = 'u'");

    it("keeps the counts right while it adds, swaps and drops links", () => {
      const { tag } = seed();
      relink(1, "tags", [tag("a"), tag("b")]);
      relink(2, "tags", [tag("a")]);
      relink(3, "tags", [tag("a")]);
      expect(stats()).toBe("a=3,b=1,c=0\n1=2,2=3,3=3");
      // Swap b for c on #1: a is untouched, c gains a title, and b — which lost
      // its last one — is reaped by the deferred orphan sweep at commit.
      relink(1, "tags", [tag("a"), tag("c")]);
      expect(stats()).toBe("a=3,c=1\n1=2,2=3,3=3");
      // No tags at all: the title has no average, the shared tag one title fewer.
      relink(1, "tags", []);
      expect(stats()).toBe("a=2\n1=NULL,2=2,3=2");
    });

    it("rewrites no title when a re-scrape brings the same links", () => {
      const { tag } = seed();
      relink(1, "tags", [tag("a"), tag("b")]);
      relink(2, "tags", [tag("a")]);
      relink(3, "tags", [tag("a")]);
      const before = versions();
      const counts = stats();
      // Same set, another order, a duplicate: nothing changes, nothing is rewritten.
      relink(1, "tags", [tag("b"), tag("a"), tag("b")]);
      expect(versions()).toBe(before);
      expect(stats()).toBe(counts);
      expect(query("SELECT count(*) FROM titlestotags WHERE user_id = 'u'")).toBe("4");
    });

    it("points the other kinds at their ids too, and the orphan sweep still reaps a dropped entity", () => {
      const { artist } = seed();
      relink(1, "artists", [artist("x"), artist("y")]);
      relink(1, "artists", [artist("y")]);
      expect(query("SELECT string_agg(artist_name, ',' ORDER BY artist_name) FROM artists WHERE user_id = 'u'")).toBe("y");
      expect(query("SELECT count(*) FROM titlestoartists WHERE user_id = 'u' AND hashtag = 1")).toBe("1");
    });
  });
});
