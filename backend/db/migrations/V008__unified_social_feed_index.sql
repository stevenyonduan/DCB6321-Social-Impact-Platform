-- Apply manually after V001–V007. Organization posts share the authenticated community feed.
-- The V006 partial index cannot cover rows with organization_id populated.
BEGIN;
CREATE INDEX posts_unified_feed_idx ON public.posts(created_at DESC, id DESC);
COMMIT;
