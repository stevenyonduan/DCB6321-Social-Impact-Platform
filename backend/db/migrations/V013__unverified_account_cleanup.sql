-- SCRUM-30. Apply manually once after independent review. Installs objects only:
-- no account deletion, configuration defaults, managed-schema changes or Cron activation.
BEGIN;
CREATE SCHEMA sip_maintenance;
REVOKE ALL ON SCHEMA sip_maintenance FROM PUBLIC, anon, authenticated;

CREATE FUNCTION sip_maintenance.validate_cleanup_inputs(
    rollout_at timestamptz, reference_at timestamptz, batch_size integer
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog SET row_security = off AS $$
BEGIN
    IF rollout_at IS NULL OR NOT isfinite(rollout_at)
       OR reference_at IS NULL OR NOT isfinite(reference_at)
       OR rollout_at > reference_at THEN
        RAISE EXCEPTION 'SCRUM-30: an approved finite, nonfuture rollout cutoff is required'
            USING ERRCODE = '22023';
    END IF;
    IF batch_size IS NULL OR batch_size < 1 OR batch_size > 100 THEN
        RAISE EXCEPTION 'SCRUM-30: batch size must be between 1 and 100'
            USING ERRCODE = '22023';
    END IF;
END $$;

-- Check every inbound FK, including unknown CASCADE/SET NULL relationships. Only
-- email identities and signup confirmation tokens may be removed by managed cascades.
-- Other dependent rows preserve the candidate, regardless of their FK delete action.
CREATE FUNCTION sip_maintenance.dependencies_allow_cleanup(candidate_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog SET row_security = off AS $$
DECLARE
    dependency record;
    has_rows boolean;
BEGIN
    FOR dependency IN
        SELECT c.conrelid, c.conkey, c.confkey, c.confdeltype,
               n.nspname, t.relname, a.attname
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f' AND c.confrelid = 'auth.users'::regclass
    LOOP
        -- Unexpected composite/non-id relationships need separate review.
        IF cardinality(dependency.conkey) <> 1
           OR dependency.confkey <> ARRAY[(SELECT attnum FROM pg_attribute
               WHERE attrelid = 'auth.users'::regclass AND attname = 'id')] THEN
            RETURN false;
        END IF;
        IF dependency.nspname = 'auth'
           AND dependency.relname IN ('identities', 'one_time_tokens')
           AND dependency.attname = 'user_id' AND dependency.confdeltype = 'c' THEN
            -- Do not allow an unreviewed second-level cascade, SET NULL or SET DEFAULT.
            IF EXISTS (SELECT 1 FROM pg_constraint c
                       WHERE c.contype = 'f' AND c.confrelid = dependency.conrelid
                         AND c.confdeltype NOT IN ('a', 'r')) THEN
                RETURN false;
            END IF;
        ELSE
            EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I = $1)',
                dependency.nspname, dependency.relname, dependency.attname)
                INTO has_rows USING candidate_id;
            IF has_rows THEN RETURN false; END IF;
        END IF;
    END LOOP;
    RETURN true;
END $$;

-- Internal shared predicate. The reference-time argument exists for deterministic
-- isolated tests; production preflight/deletion never accept a clock override.
-- PL/pgSQL defers managed-relation resolution until invocation: installation does
-- not query Auth data and remains compatible with older minimal migration fixtures.
CREATE FUNCTION sip_maintenance.eligible_unverified_ids(
    rollout_at timestamptz, reference_at timestamptz
) RETURNS TABLE (id uuid, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog SET row_security = off AS $$
BEGIN
    PERFORM sip_maintenance.validate_cleanup_inputs(rollout_at, reference_at, 100);
    IF (SELECT count(*) FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        JOIN pg_attribute parent ON parent.attrelid = c.confrelid AND parent.attnum = c.confkey[1]
        WHERE c.contype = 'f' AND c.confrelid = 'auth.users'::regclass
          AND c.conrelid IN ('auth.identities'::regclass, 'auth.one_time_tokens'::regclass)
          AND cardinality(c.conkey) = 1 AND cardinality(c.confkey) = 1
          AND a.attname = 'user_id' AND parent.attname = 'id'
          AND c.confdeltype = 'c' AND c.convalidated) <> 2 THEN
        RAISE EXCEPTION 'SCRUM-30: reviewed Auth cascade constraints are unavailable';
    END IF;
    RETURN QUERY
    SELECT u.id, u.created_at FROM auth.users u
    WHERE u.email_confirmed_at IS NULL AND u.confirmed_at IS NULL
      AND u.phone_confirmed_at IS NULL
      AND u.created_at IS NOT NULL AND isfinite(u.created_at)
      AND u.created_at >= rollout_at
      AND u.created_at <= reference_at - INTERVAL '168 hours'
      AND u.is_anonymous IS FALSE AND u.is_sso_user IS FALSE
      AND u.email IS NOT NULL AND u.email ~ '^[^[:space:]@]+@[^[:space:]@]+$'
      AND u.raw_app_meta_data -> 'provider' = '"email"'::jsonb
      AND u.raw_app_meta_data -> 'providers' = '["email"]'::jsonb
      AND u.encrypted_password IS NOT NULL AND length(u.encrypted_password) > 0
      AND u.invited_at IS NULL AND u.last_sign_in_at IS NULL
      AND u.deleted_at IS NULL AND u.banned_until IS NULL
      AND EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'email')
      AND NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id
                      AND i.provider IS DISTINCT FROM 'email')
      AND NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM public.users p WHERE p.id = u.id
                      OR lower(p.email) = lower(u.email))
      AND NOT EXISTS (SELECT 1 FROM storage.objects o
                      WHERE o.owner = u.id OR o.owner_id = u.id::text)
      AND NOT EXISTS (SELECT 1 FROM auth.one_time_tokens t WHERE t.user_id = u.id
                      AND t.token_type::text IS DISTINCT FROM 'confirmation_token')
      AND sip_maintenance.dependencies_allow_cleanup(u.id);
END $$;

CREATE FUNCTION sip_maintenance.preflight_unverified_cleanup(rollout_at timestamptz)
RETURNS TABLE (reference_at timestamptz, eligible_count bigint)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog SET row_security = off AS $$
DECLARE invocation_at timestamptz := clock_timestamp();
BEGIN
    PERFORM sip_maintenance.validate_cleanup_inputs(rollout_at, invocation_at, 100);
    BEGIN
        RETURN QUERY SELECT invocation_at, count(*)
        FROM sip_maintenance.eligible_unverified_ids(rollout_at, invocation_at);
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'SCRUM-30: preflight failed; review schema and maintenance privileges'
            USING ERRCODE = 'P0001';
    END;
END $$;

CREATE FUNCTION sip_maintenance.cleanup_unverified_accounts(
    rollout_at timestamptz, batch_size integer DEFAULT 100
) RETURNS TABLE (reference_at timestamptz, selected_count integer, deleted_count integer)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog SET row_security = off AS $$
DECLARE
    invocation_at timestamptz := clock_timestamp();
    candidate_ids uuid[];
    actual_deleted integer;
BEGIN
    PERFORM sip_maintenance.validate_cleanup_inputs(rollout_at, invocation_at, batch_size);
    -- Fresh statement snapshots are required for the explicit post-lock recheck.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'SCRUM-30: cleanup requires READ COMMITTED isolation'
            USING ERRCODE = '22023';
    END IF;
    BEGIN
        -- Serialize writes to predicates not fully protected by the Auth parent FK
        -- (notably Storage owner fields and conflicting application email records).
        -- SHARE locks coexist across cleanup runs, but briefly block ordinary writes.
        LOCK TABLE public.users, storage.objects IN SHARE MODE;

        SELECT coalesce(array_agg(locked.id ORDER BY locked.created_at, locked.id), ARRAY[]::uuid[])
        INTO candidate_ids
        FROM (
            SELECT u.id, u.created_at FROM auth.users u
            JOIN sip_maintenance.eligible_unverified_ids(rollout_at, invocation_at) e ON e.id = u.id
            ORDER BY u.created_at, u.id
            LIMIT batch_size FOR UPDATE OF u SKIP LOCKED
        ) locked;

        -- Parent row locks block new FK references. Lock existing editable child
        -- rows as well, so provider/token-type changes cannot race the recheck.
        PERFORM i.id FROM auth.identities i WHERE i.user_id = ANY(candidate_ids)
            ORDER BY i.id FOR UPDATE;
        PERFORM t.id FROM auth.one_time_tokens t WHERE t.user_id = ANY(candidate_ids)
            ORDER BY t.id FOR UPDATE;

        -- A separate statement obtains a fresh READ COMMITTED snapshot after locks.
        DELETE FROM auth.users u
        WHERE u.id = ANY(candidate_ids)
          AND EXISTS (SELECT 1 FROM sip_maintenance.eligible_unverified_ids(rollout_at, invocation_at) e
                      WHERE e.id = u.id);
        GET DIAGNOSTICS actual_deleted = ROW_COUNT;
        RETURN QUERY SELECT invocation_at, cardinality(candidate_ids), actual_deleted;
    EXCEPTION WHEN OTHERS THEN
        -- Subtransaction rolls back the whole batch. Do not leak FK details/PII
        -- or return false success to Cron. Operator investigates privately.
        RAISE EXCEPTION 'SCRUM-30: cleanup batch rolled back; operator review required'
            USING ERRCODE = 'P0001';
    END;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA sip_maintenance FROM PUBLIC, anon, authenticated;
-- Remove installer default-ACL grants from these new objects only.
DO $$
DECLARE recipient text;
BEGIN
    FOR recipient IN
        SELECT DISTINCT r.rolname FROM pg_roles r JOIN (
            SELECT acl.grantee FROM pg_namespace n,
                LATERAL aclexplode(n.nspacl) acl
                WHERE n.nspname = 'sip_maintenance' AND acl.grantee <> n.nspowner
            UNION
            SELECT acl.grantee FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace,
                LATERAL aclexplode(p.proacl) acl
                WHERE n.nspname = 'sip_maintenance' AND acl.grantee <> p.proowner
        ) grants ON grants.grantee = r.oid
    LOOP
        EXECUTE format('REVOKE ALL ON SCHEMA sip_maintenance FROM %I', recipient);
        EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA sip_maintenance FROM %I', recipient);
    END LOOP;
END $$;
-- Only the installing maintenance role owns/can execute these invoker functions.
-- No role receives new Auth table privileges. Review actual effective access before use.
COMMIT;
