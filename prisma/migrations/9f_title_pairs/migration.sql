-- What the user decided about two titles the app paired up:
--   'distinct'   — /duplicates showed them as one work saved twice, and the
--                  user said they are not (lib/duplicates.ts skips the pair);
--   'series'     — two parts of one series the names alone did not prove
--                  ("one series" on a suggestion, lib/series.ts);
--   'not_series' — the names looked like one series and the user said no
--                  ("not a series", "not part of this series").
--
-- A pair is stored smaller hashtag first. The two questions are separate: a
-- pair can be 'distinct' (not one work) and 'series' (parts of one series)
-- at once, so the verdict is part of the key; 'series' and 'not_series'
-- answer one question and exclude each other (the partial unique index, which
-- a later answer upserts on).
--
-- Both halves are titles of the same user (composite foreign keys, like the
-- join tables), and deleting either title deletes the decision with it: a
-- later title under a reused key is a different title.
--
-- New table only: code deployed before this migration never reads it. A later
-- kind of decision widens the CHECK.

CREATE TABLE "title_pairs" (
  "user_id"    VARCHAR(64) NOT NULL,
  "a"          INTEGER     NOT NULL,
  "b"          INTEGER     NOT NULL,
  "verdict"    VARCHAR(16) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "title_pairs_pkey" PRIMARY KEY ("user_id", "a", "b", "verdict"),
  CONSTRAINT "title_pairs_order_check" CHECK ("a" < "b"),
  CONSTRAINT "title_pairs_verdict_check" CHECK ("verdict" IN ('distinct', 'series', 'not_series')),
  CONSTRAINT "title_pairs_a_fkey" FOREIGN KEY ("user_id", "a")
    REFERENCES "titles" ("user_id", "hashtag") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "title_pairs_b_fkey" FOREIGN KEY ("user_id", "b")
    REFERENCES "titles" ("user_id", "hashtag") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- One series answer per pair: "one series" after "not a series" replaces it.
CREATE UNIQUE INDEX "title_pairs_series_key" ON "title_pairs" ("user_id", "a", "b")
  WHERE "verdict" <> 'distinct';

-- The primary key serves lookups by (user_id, a); deleting a title also
-- looks pairs up by b.
CREATE INDEX "title_pairs_user_id_b_idx" ON "title_pairs" ("user_id", "b");
