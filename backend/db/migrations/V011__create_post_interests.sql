-- Apply manually after V001–V010 and before deploying post interest support.
BEGIN;

CREATE TABLE public.post_interests (
    post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
    interest_id UUID NOT NULL REFERENCES public.interests(id),
    PRIMARY KEY (post_id, interest_id)
);

CREATE INDEX post_interests_interest_idx ON public.post_interests (interest_id, post_id);
ALTER TABLE public.post_interests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.post_interests FROM PUBLIC, anon, authenticated;

COMMIT;
