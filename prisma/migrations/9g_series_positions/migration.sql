-- Where the user moved a part of a series (lib/series.ts moveSeriesPart): the
-- part's place among the other parts, 0 first. Series themselves are not
-- stored — the names and the answers in title_pairs make them on every read —
-- so a place belongs to the title, and means something only next to the places
-- of the other parts of the series it is in now. A part without one (it joined
-- after the order was set) goes where the automatic order puts it
-- (lib/title-relation.ts placeOrdered). Moving a part rewrites the places of
-- every part of its series; "automatic order" deletes them; a title that
-- leaves or joins a series loses its own.
--
-- Rows belong to one title of one user (composite foreign key, like
-- title_pairs), and deleting the title deletes its place.
--
-- New table only: code deployed before this migration never reads it.

CREATE TABLE "series_positions" (
  "user_id"    VARCHAR(64) NOT NULL,
  "hashtag"    INTEGER     NOT NULL,
  "position"   INTEGER     NOT NULL,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "series_positions_pkey" PRIMARY KEY ("user_id", "hashtag"),
  -- A collection holds at most 5000 titles, so no series has more parts.
  CONSTRAINT "series_positions_position_check" CHECK ("position" >= 0 AND "position" < 5000),
  CONSTRAINT "series_positions_title_fkey" FOREIGN KEY ("user_id", "hashtag")
    REFERENCES "titles" ("user_id", "hashtag") ON DELETE CASCADE ON UPDATE NO ACTION
);
