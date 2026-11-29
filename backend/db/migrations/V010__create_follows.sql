-- Apply manually once after V001–V009 and review of migration history/JDBC access.
-- NO ACTION retains parent records until explicit deletion workflows are reviewed.
BEGIN;

CREATE TABLE public.user_follows (
    follower_user_id UUID NOT NULL,
    followed_user_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT user_follows_pkey PRIMARY KEY (follower_user_id, followed_user_id),
    CONSTRAINT user_follows_not_self_check CHECK (follower_user_id <> followed_user_id),
    CONSTRAINT user_follows_follower_fkey FOREIGN KEY (follower_user_id)
        REFERENCES public.users(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
    CONSTRAINT user_follows_followed_fkey FOREIGN KEY (followed_user_id)
        REFERENCES public.users(id) ON UPDATE NO ACTION ON DELETE NO ACTION
);

CREATE TABLE public.organization_follows (
    follower_user_id UUID NOT NULL,
    organization_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT organization_follows_pkey PRIMARY KEY (follower_user_id, organization_id),
    CONSTRAINT organization_follows_follower_fkey FOREIGN KEY (follower_user_id)
        REFERENCES public.users(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
    CONSTRAINT organization_follows_organization_fkey FOREIGN KEY (organization_id)
        REFERENCES public.organizations(id) ON UPDATE NO ACTION ON DELETE NO ACTION
);

-- Primary keys cover following lookups; reverse indexes cover followers and target FKs.
CREATE INDEX user_follows_followed_idx ON public.user_follows (followed_user_id, follower_user_id);
CREATE INDEX organization_follows_organization_idx
    ON public.organization_follows (organization_id, follower_user_id);
ALTER TABLE public.user_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_follows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_follows, public.organization_follows FROM PUBLIC, anon, authenticated;
-- No browser policies. Review effective backend SELECT/INSERT/DELETE grants and RLS separately.
COMMIT;
