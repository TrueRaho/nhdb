-- A user's favourite artists, groups, tags, parodies and characters (lib/favorites.ts),
-- listed on /favorites with their pages on the sites the user reads.
--
-- Keyed by NAME, not by an entity row. The orphan triggers (migration 4) delete
-- an entity once no title links it, and a favourite must outlive that: you
-- can follow an artist whose last title you deleted, or one you have not
-- added yet. `name` is folded like entity names (normalizeEntityName), so a
-- favourite and the collection's entity of the same name are one thing.
--
-- `links` holds pages for the name on any site, at most one per site: the
-- link the collection had when the name was starred, or one the user pasted.
-- The collection's current link is added when the list is read.
--
-- New table only: code deployed before this migration never reads it.

CREATE TABLE "favorites" (
  "user_id"    VARCHAR(64)  NOT NULL,
  -- Same words as the scrape payload's entity kinds.
  "kind"       VARCHAR(16)  NOT NULL,
  "name"       VARCHAR(255) NOT NULL,
  "links"      TEXT[]       NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

  CONSTRAINT "favorites_pkey" PRIMARY KEY ("user_id", "kind", "name"),
  CONSTRAINT "favorites_kind_check"
    CHECK ("kind" IN ('artists', 'groups', 'tags', 'parodies', 'characters')),
  CONSTRAINT "favorites_name_check" CHECK (length("name") > 0),
  CONSTRAINT "favorites_links_check" CHECK (cardinality("links") <= 16)
);

-- No foreign key, like scraper_endpoints and api_keys. Account deletion
-- removes the rows (lib/account-deletion.ts).
