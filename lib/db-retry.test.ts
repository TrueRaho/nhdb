import { describe, expect, it, vi } from "vitest";
import { PrismaClient } from "./generated/prisma/client";
import { Prisma } from "./generated/prisma/client";
import { isConnectionError, isReadOnlySql, isRetryableRead, rawSqlText, withReadRetry } from "./db-retry";

// What the Neon pool throws when a pooled WebSocket died while idle: not an
// Error at all, but the socket's ErrorEvent.
class ErrorEvent extends Event {
  message = "";
  constructor() { super("error"); }
}

describe("isConnectionError", () => {
  it("recognises a dropped connection, however it is wrapped", () => {
    expect(isConnectionError(new ErrorEvent())).toBe(true);
    expect(isConnectionError(new Error("ErrorEvent"))).toBe(true);
    expect(isConnectionError(new Error("[object ErrorEvent]"))).toBe(true);
    expect(isConnectionError(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isConnectionError(new Error("query failed", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) }))).toBe(true);
    expect(isConnectionError({ error: new ErrorEvent() })).toBe(true);
  });

  it("leaves a wrong query alone", () => {
    expect(isConnectionError(new Error('relation "titels" does not exist'))).toBe(false);
    expect(isConnectionError(new Error("Unique constraint failed on the fields: (`hashtag`)"))).toBe(false);
    expect(isConnectionError(null)).toBe(false);
  });
});

describe("which operations are retried", () => {
  it("retries model reads, never model writes", () => {
    for (const op of ["findMany", "findFirst", "findUnique", "count", "aggregate", "groupBy"]) {
      expect(isRetryableRead("Title", op, {})).toBe(true);
    }
    for (const op of ["create", "update", "upsert", "delete", "deleteMany", "updateMany", "createMany"]) {
      expect(isRetryableRead("Title", op, {})).toBe(false);
    }
  });

  it("retries a raw SELECT, but not one that writes, locks or draws a sequence", () => {
    const tagged = (strings: string[], ...values: unknown[]) => [strings, ...values];
    expect(isRetryableRead(undefined, "$queryRaw", tagged(["SELECT * FROM titles WHERE user_id = ", ""], "u"))).toBe(true);
    expect(isRetryableRead(undefined, "$queryRaw", [Prisma.sql`WITH t AS (SELECT 1) SELECT * FROM t`])).toBe(true);
    expect(isRetryableRead(undefined, "$queryRaw", [Prisma.sql`UPDATE titles SET read_count = 1 RETURNING read_count`])).toBe(false);
    expect(isRetryableRead(undefined, "$queryRaw", [Prisma.sql`WITH x AS (INSERT INTO a VALUES (1) RETURNING *) SELECT * FROM x`])).toBe(false);
    expect(isRetryableRead(undefined, "$queryRaw", [Prisma.sql`SELECT id FROM titles FOR UPDATE`])).toBe(false);
    expect(isRetryableRead(undefined, "$queryRaw", [Prisma.sql`SELECT nextval('titles_foreign_hashtag_seq')`])).toBe(false);
    expect(isRetryableRead(undefined, "$executeRaw", [Prisma.sql`SELECT 1`])).toBe(false);
    expect(isRetryableRead(undefined, "$queryRawUnsafe", ["SELECT 1"])).toBe(false);
  });

  it("reads the SQL of both raw call shapes", () => {
    expect(rawSqlText([["SELECT a FROM b WHERE c = ", ""], 1])).toBe("SELECT a FROM b WHERE c = ?");
    expect(rawSqlText([Prisma.sql`SELECT a FROM b WHERE c = ${1}`])).toBe("SELECT a FROM b WHERE c = ?");
    expect(rawSqlText(undefined)).toBe("");
    expect(isReadOnlySql("  select updated_at, uploaded_at from titles")).toBe(true);
  });
});

// A driver adapter whose first query fails the way a dead pooled socket does.
function flakyClient(failures: number) {
  let left = failures;
  const queryRaw = vi.fn(async () => {
    if (left-- > 0) throw new ErrorEvent();
    return { columnNames: ["n"], columnTypes: [0], rows: [[7]] };
  });
  const executeRaw = vi.fn(async () => {
    if (left-- > 0) throw new ErrorEvent();
    return 1;
  });
  const adapter = {
    provider: "postgres" as const, adapterName: "flaky",
    queryRaw, executeRaw,
    executeScript: async () => {},
    startTransaction: async () => { throw new Error("no transactions here"); },
    dispose: async () => {},
  };
  const factory = { provider: "postgres" as const, adapterName: "flaky", connect: async () => adapter };
  const client = withReadRetry(new PrismaClient({ adapter: factory as never }));
  return { client, queryRaw, executeRaw };
}

describe("withReadRetry on a client", () => {
  it("tries a read again once after a dropped connection", async () => {
    const { client, queryRaw } = flakyClient(1);
    expect(await client.$queryRaw<{ n: number }[]>`SELECT 7 AS n`).toEqual([{ n: 7 }]);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it("gives up after the second failure", async () => {
    const { client, queryRaw } = flakyClient(2);
    await expect(client.$queryRaw`SELECT 7 AS n`).rejects.toBeTruthy();
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it("never repeats a write", async () => {
    const execute = flakyClient(1);
    await expect(execute.client.$executeRaw`UPDATE titles SET pages = 1`).rejects.toBeTruthy();
    expect(execute.executeRaw).toHaveBeenCalledOnce();

    const returning = flakyClient(1);
    await expect(returning.client.$queryRaw`UPDATE titles SET pages = 1 RETURNING pages`).rejects.toBeTruthy();
    expect(returning.queryRaw).toHaveBeenCalledOnce();
  });
});
