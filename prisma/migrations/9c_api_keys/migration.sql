-- A user's key for a site's official API (lib/api-key.ts; today only
-- nhentai's). nhentai lets a keyed client read 45 titles a minute instead of
-- 20. The scrape route passes the key to the user's OWN scraper hosts, with
-- titles of that site only. A host's own NHENTAI_API_KEY is the fallback.
--
-- key_enc is AES-256-GCM ciphertext from lib/secret-box.ts, like
-- scraper_endpoints.secret_enc: it is a credential for someone's account on
-- another site, sitting in a table shared between users. Clearing the key
-- deletes the row, so a row always holds one.
--
-- New table only: code deployed before this migration never reads it.

CREATE TABLE "api_keys" (
  "user_id"    VARCHAR(64) NOT NULL,
  -- Same site key as titles.source.
  "source"     VARCHAR(16) NOT NULL,
  "key_enc"    TEXT        NOT NULL,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "api_keys_pkey" PRIMARY KEY ("user_id", "source"),
  CONSTRAINT "api_keys_source_check" CHECK ("source" ~ '^[a-z0-9]{1,16}$')
);

-- No foreign key, like scraper_endpoints: a user can set this up before they
-- own a single title. Account deletion removes the row (lib/account-deletion.ts).
