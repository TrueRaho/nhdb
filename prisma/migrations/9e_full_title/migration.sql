-- The whole title as its site prints it: "(C92) [Circle (Artist)] Title
-- (COMIC ExE 53) [English]". The reader takes credits from its brackets and
-- stores the display name without them, so a magazine issue, an event or a
-- language was kept nowhere, and the search box could not find a title by them.
--
-- "" where the site prints nothing more than the display name, and on every
-- row saved before this migration until it is re-scraped (`pnpm rescrape
-- --full-title`): the full title cannot be rebuilt from what is stored.
--
-- Expand-only: a constant default makes ADD COLUMN a catalog change (no table
-- rewrite), and code deployed before this migration neither reads nor writes
-- the column — its inserts get the default.

ALTER TABLE "titles" ADD COLUMN "full_title" VARCHAR(1024) NOT NULL DEFAULT '';
