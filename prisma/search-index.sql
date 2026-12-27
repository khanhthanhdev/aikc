-- Trigram index behind the text search in lib/search/tool-text-match.ts.
--
-- Run after every `prisma db push` (see "db:push" in package.json). Prisma
-- cannot describe this index, and `db push` leaves indexes on expressions
-- alone, so keep at least one expression in it. Search results never depend on
-- the index: without it the same queries scan the whole table.
--
-- "name" and "nameVi" are citext, whose ILIKE operator is not in gin_trgm_ops,
-- so they need an operator class that has it. The support functions are the
-- ones gin_trgm_ops uses.
--
-- fastupdate is off because a few edited tools waiting in the pending list are
-- enough for the planner to go back to scanning the table until a vacuum.
DO $$
BEGIN
  IF to_regclass('"Tool_search_trgm_idx"') IS NOT NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT FROM pg_opclass WHERE opcname = 'citext_ilike_trgm_ops'
  ) THEN
    CREATE OPERATOR CLASS citext_ilike_trgm_ops FOR TYPE text USING gin AS
      OPERATOR 4 ~~* (citext, citext),
      FUNCTION 1 btint4cmp (int4, int4),
      FUNCTION 2 gin_extract_value_trgm (text, internal),
      FUNCTION 3 gin_extract_query_trgm (text, internal, int2, internal, internal, internal, internal),
      FUNCTION 4 gin_trgm_consistent (internal, int2, text, int4, internal, internal, internal, internal),
      FUNCTION 6 gin_trgm_triconsistent (internal, int2, text, int4, internal, internal, internal),
      STORAGE int4;
  END IF;

  CREATE INDEX "Tool_search_trgm_idx" ON "Tool" USING gin (
    (name::text) citext_ilike_trgm_ops,
    ("nameVi"::text) citext_ilike_trgm_ops,
    tagline gin_trgm_ops,
    "taglineVi" gin_trgm_ops,
    description gin_trgm_ops,
    "descriptionVi" gin_trgm_ops
  ) WITH (fastupdate = off);
EXCEPTION
  -- Only a superuser can create an operator class; the Compose user is one.
  WHEN insufficient_privilege THEN
    RAISE WARNING 'Text search stays unindexed: %', SQLERRM;
END
$$;
