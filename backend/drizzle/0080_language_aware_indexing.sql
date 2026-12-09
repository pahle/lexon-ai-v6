-- F8 task 2 (spec §2.3): language-aware indexing for Indonesian legal text.
--
-- What this migration does:
--   1. Creates the lexon_indonesian text-search configuration: the stock
--      indonesian snowball configuration re-mapped for asciiword/asciihword/
--      hword_asciipart through the dictionary chain
--      lexon_legal_syn -> lexon_indonesian_stop -> indonesian_stem.
--      The stopword file (indonesian.stop) and the legal synonym file
--      (lexon_legal.syn) ship inside the postgres server image
--      (infra/postgres/); they cannot be defined in SQL, which is why the
--      image is a hard prerequisite documented in the deployment notes.
--      CRITICAL chain detail verified empirically on the pinned image
--      (postgres:17.11-bookworm): the simple-template stopword dictionary
--      must set ACCEPT=false — with the default ACCEPT=true it returns every
--      non-stopword as a final lexeme and the stemmer behind it never runs
--      (PostgreSQL 12.6.2 Simple Dictionary documentation: "Accept = false
--      is only useful when there is at least one following dictionary").
--   2. Adds document_chunks.ocr_low_confidence and backfills it from the OCR
--      page outcomes (a chunk is low-confidence when its page carries the
--      low_confidence outcome; chunk lineage is single-page per
--      document_chunks.page_no, so the spec's "any of its pages" rule
--      reduces to that one page — documented deviation of degree, not kind).
--   3. Backfills document_chunks.search_config from the version language:
--      'ind' -> lexon_indonesian, everything else -> 'english'. The
--      english-default for 'unknown'/NULL rows is deliberate: it preserves
--      the exact pre-migration index semantics for content the heuristic
--      could not classify, instead of silently re-tokenizing it through an
--      Indonesian stemmer. In practice the backfill is vacuous today because
--      the pre-F8 detection heuristic only ever emitted 'eng'/'unknown';
--      the machinery is verified anyway by the rewind/replay integration
--      test, which seeds pre-migration-shaped rows before replaying.
--   4. Reindexes every chunk whose search_config changed, in per-version
--      batches. Batching here bounds statement size and lock time; no claim
--      fencing is needed inside the migration itself because the deployment
--      topology (compose migrate service_completed_successfully before any
--      app/worker starts) guarantees no concurrent writer exists while the
--      migrator runs. The write paths themselves stay claim-fenced exactly
--      as before — only their tsvector computation becomes config-aware.
--   5. Replaces the two write-path definers (document_chunks_replace,
--      document_ocr_integrate) so new writes compute
--      to_tsvector(search_config::regconfig, text) with the config derived
--      from the document version's language, and stamp ocr_low_confidence.
--
-- Rewind/replay is covered by test/integration/language-indexing-migration.spec.ts
-- and the provision.ts revert chain (0080 is the chain head).

CREATE TEXT SEARCH DICTIONARY app.lexon_legal_syn (
  TEMPLATE = pg_catalog.synonym,
  SYNONYMS = 'lexon_legal'
);
--> statement-breakpoint
CREATE TEXT SEARCH DICTIONARY app.lexon_indonesian_stop (
  TEMPLATE = pg_catalog.simple,
  STOPWORDS = 'indonesian',
  ACCEPT = false
);
--> statement-breakpoint
CREATE TEXT SEARCH CONFIGURATION app.lexon_indonesian (COPY = pg_catalog.indonesian);
--> statement-breakpoint
ALTER TEXT SEARCH CONFIGURATION app.lexon_indonesian
  ALTER MAPPING FOR asciiword, asciihword, hword_asciipart
  WITH app.lexon_legal_syn, app.lexon_indonesian_stop, pg_catalog.indonesian_stem;
--> statement-breakpoint
-- Maps the ISO-639-2-ish language tag stored on document_versions to the
-- text-search configuration that indexes its chunks. Every unrecognized or
-- absent language falls back to 'english', preserving pre-F8 behavior; only
-- a positive Indonesian detection switches the configuration.
CREATE FUNCTION ops.lexon_search_config_for_language(input_language text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN input_language = 'ind' THEN 'lexon_indonesian' ELSE 'english' END;
$$;
--> statement-breakpoint
ALTER TABLE app.document_chunks
  ADD COLUMN ocr_low_confidence boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- Low-confidence backfill: the OCR page rows are the single source of truth
-- for per-page outcomes, and chunk lineage is one page per chunk row.
UPDATE app.document_chunks c SET ocr_low_confidence = true
  FROM app.document_version_ocr_pages p
 WHERE p.org_id = c.org_id
   AND p.version_id = c.document_version_id
   AND p.page_no = c.page_no
   AND p.outcome = 'low_confidence';
--> statement-breakpoint
-- search_config backfill from the version language (see header note 3).
UPDATE app.document_chunks c SET search_config = ops.lexon_search_config_for_language(v.language)
  FROM app.document_versions v
 WHERE v.org_id = c.org_id
   AND v.id = c.document_version_id
   AND c.search_config IS DISTINCT FROM ops.lexon_search_config_for_language(v.language);
--> statement-breakpoint
-- Reindex in per-version batches (see header note 4). Only rows whose
-- configuration is no longer the stock default can have stale vectors;
-- 'english' rows were indexed with the unchanged stock configuration.
DO $$
DECLARE
  batch record;
BEGIN
  FOR batch IN
    SELECT DISTINCT document_version_id
      FROM app.document_chunks
     WHERE search_config <> 'english'
  LOOP
    -- Schema-qualified regconfig literals: an unqualified cast of the stored
    -- text value would resolve through the session search_path, which is a
    -- deployment accident waiting to happen inside a migration.
    UPDATE app.document_chunks c
       SET search_vector = to_tsvector(
         CASE c.search_config
           WHEN 'lexon_indonesian' THEN 'app.lexon_indonesian'::regconfig
           ELSE 'pg_catalog.english'::regconfig
         END, c.text)
     WHERE c.document_version_id = batch.document_version_id
       AND c.search_config <> 'english';
  END LOOP;
END $$;
--> statement-breakpoint
-- Write path 1: born-digital chunk replacement. Same claim-fenced contract
-- as the 0053 predecessor; the only semantic change is that the tsvector
-- configuration follows the version's language and is stamped onto the row
-- so the read path can mirror it exactly at query time.
CREATE OR REPLACE FUNCTION ops.document_chunks_replace(
  input_org_id uuid, input_document_version_id uuid,
  input_claim_token uuid, input_chunks jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  owner_document uuid; written integer:=0; chunk jsonb;
  version_language text; chunk_config text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL
    OR input_chunks IS NULL OR jsonb_typeof(input_chunks) <> 'array' THEN
    RETURN jsonb_build_object('replaced',false); END IF;
  SELECT document_id, language INTO owner_document, version_language
    FROM app.document_versions
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('replaced',false); END IF;
  chunk_config:=ops.lexon_search_config_for_language(version_language);
  DELETE FROM app.document_chunks
   WHERE org_id=input_org_id AND document_version_id=input_document_version_id;
  FOR chunk IN SELECT value FROM jsonb_array_elements(input_chunks) LOOP
    INSERT INTO app.document_chunks
      (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor)
    VALUES (
      input_org_id,input_document_version_id,
      (chunk->>'chunk_index')::integer,
      chunk->>'text',
      chunk_config,
      to_tsvector(chunk_config::regconfig,chunk->>'text'),
      chunk->'anchor');
    written:=written+1;
  END LOOP;
  -- Promotion is idempotent here as well: the highest already-ready version
  -- stays current while this version finishes through complete.
  UPDATE app.documents d SET current_version_id=(
    SELECT v.id FROM app.document_versions v
     WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.status='ready'
     ORDER BY v.version_number DESC LIMIT 1), updated_at=clock_timestamp()
   WHERE d.org_id=input_org_id AND d.id=owner_document;
  RETURN jsonb_build_object('replaced',true,'count',written);
END $$;
--> statement-breakpoint
-- Write path 2: OCR integration (0072 shape). Same batch-scoped idempotent
-- replacement and claim contract; the tsvector configuration now follows the
-- effective language (input_language winning over the stored one, matching
-- the COALESCE update below) and chunks whose page carries the
-- low_confidence outcome are stamped ocr_low_confidence=true.
CREATE OR REPLACE FUNCTION ops.document_ocr_integrate(
  input_org_id uuid, input_document_version_id uuid,
  input_pages jsonb, input_chunks jsonb, input_language text,
  input_artifact_object uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  owner uuid; written integer:=0; page_row jsonb; chunk jsonb;
  next_index integer;
  stored_language text; effective_config text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL
    OR input_pages IS NULL OR jsonb_typeof(input_pages) <> 'array'
    OR input_chunks IS NULL OR jsonb_typeof(input_chunks) <> 'array' THEN
    RETURN jsonb_build_object('integrated',false); END IF;
  SELECT document_id, language INTO owner, stored_language
    FROM app.document_versions
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND status='ready' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('integrated',false); END IF;
  effective_config:=ops.lexon_search_config_for_language(COALESCE(input_language,stored_language));
  FOR page_row IN SELECT value FROM jsonb_array_elements(input_pages) LOOP
    INSERT INTO app.document_version_ocr_pages
      (org_id,version_id,page_no,outcome,confidence)
    VALUES (
      input_org_id,input_document_version_id,
      (page_row->>'page')::integer,
      page_row->>'outcome',
      (page_row->>'confidence')::integer)
    ON CONFLICT (version_id,page_no) DO UPDATE SET
      outcome=EXCLUDED.outcome, confidence=EXCLUDED.confidence;
  END LOOP;
  DELETE FROM app.document_chunks
   WHERE org_id=input_org_id AND document_version_id=input_document_version_id
     AND page_no IN (SELECT (value->>'page')::integer
       FROM jsonb_array_elements(input_pages));
  SELECT COALESCE(MAX(chunk_index),-1)+1 INTO next_index
    FROM app.document_chunks
   WHERE org_id=input_org_id AND document_version_id=input_document_version_id;
  FOR chunk IN SELECT value FROM jsonb_array_elements(input_chunks) LOOP
    INSERT INTO app.document_chunks
      (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
    VALUES (
      input_org_id,input_document_version_id,
      next_index,
      chunk->>'text',
      effective_config,
      to_tsvector(effective_config::regconfig,chunk->>'text'),
      chunk->'anchor',
      (chunk->>'page')::integer,
      EXISTS (SELECT 1 FROM jsonb_array_elements(input_pages) p
        WHERE (p.value->>'page')::integer=(chunk->>'page')::integer
          AND p.value->>'outcome'='low_confidence'));
    next_index:=next_index+1;
    written:=written+1;
  END LOOP;
  UPDATE app.document_versions SET
    language=COALESCE(input_language,language),
    ocr_pages_done=(SELECT count(*) FROM app.document_version_ocr_pages p
      WHERE p.org_id=input_org_id AND p.version_id=input_document_version_id
        AND p.outcome <> 'not_read'),
    ocr_artifact_object_id=COALESCE(input_artifact_object,ocr_artifact_object_id),
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id;
  RETURN jsonb_build_object('integrated',true,'chunksWritten',written);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.lexon_search_config_for_language(text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_search_config_for_language(text) TO lexon_app;
REVOKE ALL ON FUNCTION ops.document_chunks_replace(uuid,uuid,uuid,jsonb) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_integrate(uuid,uuid,jsonb,jsonb,text,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_chunks_replace(uuid,uuid,uuid,jsonb) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_integrate(uuid,uuid,jsonb,jsonb,text,uuid) TO lexon_app;
