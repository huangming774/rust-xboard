-- One active embedding space per installation. Never infer a provider from the
-- default chat model: sending public text to a new endpoint requires opt-in.
CREATE TABLE v2_ai_rag_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    enabled boolean NOT NULL DEFAULT false,
    provider_id bigint REFERENCES v2_ai_provider(id) ON DELETE SET NULL,
    model varchar(160) NOT NULL DEFAULT '',
    dimensions int NOT NULL DEFAULT 0 CHECK (dimensions BETWEEN 0 AND 4096),
    min_similarity real NOT NULL DEFAULT 0.5 CHECK (min_similarity BETWEEN 0 AND 1),
    daily_token_quota bigint NOT NULL DEFAULT 200000 CHECK (daily_token_quota BETWEEN 1 AND 1000000000),
    generation bigint NOT NULL DEFAULT 1,
    CHECK (NOT enabled OR (provider_id IS NOT NULL AND dimensions > 0 AND model <> ''))
);
INSERT INTO v2_ai_rag_config DEFAULT VALUES;

-- Absence of a row means "pending". Replacing a document invalidates its
-- in-flight lease as well as every searchable chunk in the same transaction.
CREATE TABLE v2_ai_rag_document (
    article_id bigint PRIMARY KEY REFERENCES v2_knowledge(id) ON DELETE CASCADE,
    lease uuid NOT NULL,
    retry_at timestamptz NOT NULL,
    attempts int NOT NULL DEFAULT 1,
    indexed_at timestamptz,
    chunks int NOT NULL DEFAULT 0,
    last_error text
);

CREATE FUNCTION xboard_rag_article_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM v2_ai_rag_document WHERE article_id = OLD.id;
    RETURN NEW;
END;
$$;
CREATE TRIGGER rag_article_changed AFTER UPDATE OF title, category, language, body, show
    ON v2_knowledge FOR EACH ROW
    WHEN ((OLD.title, OLD.category, OLD.language, OLD.body, OLD.show)
          IS DISTINCT FROM (NEW.title, NEW.category, NEW.language, NEW.body, NEW.show))
    EXECUTE FUNCTION xboard_rag_article_changed();

CREATE FUNCTION xboard_rag_provider_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.base_url IS DISTINCT FROM NEW.base_url
        OR NOT NEW.enabled OR NEW.api_key_ciphertext IS NULL THEN
        UPDATE v2_ai_rag_config SET enabled=false, dimensions=0, generation=generation+1
        WHERE provider_id=OLD.id;
        IF FOUND THEN
            DELETE FROM v2_ai_rag_document;
        END IF;
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER rag_provider_changed BEFORE DELETE OR UPDATE OF base_url, enabled, api_key_ciphertext
    ON v2_ai_provider FOR EACH ROW EXECUTE FUNCTION xboard_rag_provider_changed();

-- Old installations without pgvector can still migrate and use keyword search.
-- If installed later, the schema owner can run this function without elevating
-- the runtime role. The extension itself is provisioned by the DBA / init script.
CREATE FUNCTION xboard_install_rag() RETURNS void LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
    dim int;
BEGIN
    CREATE TABLE IF NOT EXISTS v2_ai_rag_chunk (
        article_id bigint NOT NULL REFERENCES v2_ai_rag_document(article_id) ON DELETE CASCADE,
        position int NOT NULL,
        excerpt text NOT NULL,
        embedding vector NOT NULL,
        PRIMARY KEY (article_id, position)
    );
    -- Expression indexes only contain rows for their own dimension. Other
    -- widths use exact cosine search, without truncating or padding embeddings.
    IF EXISTS (SELECT 1 FROM pg_am WHERE amname='hnsw') THEN
        FOREACH dim IN ARRAY ARRAY[384,512,768,1024,1536] LOOP
            EXECUTE format('CREATE INDEX IF NOT EXISTS rag_cosine_%s ON v2_ai_rag_chunk
                USING hnsw ((embedding::vector(%s)) vector_cosine_ops)
                WHERE vector_dims(embedding)=%s', dim, dim, dim);
        END LOOP;
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION xboard_install_rag() FROM PUBLIC;
DO $$
BEGIN
    IF to_regtype('vector') IS NOT NULL AND EXISTS (SELECT FROM pg_extension WHERE extname='vector') THEN
        PERFORM xboard_install_rag();
    END IF;
END;
$$;
