-- Apply manually once after V001–V008, following review of the target migration history.
-- The organization-leading V003 index cannot provide global chronological ordering.
BEGIN;
CREATE INDEX events_start_id_idx ON public.events (event_start ASC, id ASC);
COMMIT;
