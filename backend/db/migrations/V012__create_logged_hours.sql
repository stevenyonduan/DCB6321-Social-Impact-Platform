-- Apply manually once after V001–V011 and independent review. No startup migration.
BEGIN;
CREATE TABLE public.logged_hours (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    volunteer_id UUID NOT NULL,
    organization_id UUID NOT NULL,
    event_id UUID,
    work_date DATE NOT NULL,
    hours NUMERIC(5,2) NOT NULL,
    description TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    verified_by UUID,
    submitted_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ,
    CONSTRAINT logged_hours_pkey PRIMARY KEY (id),
    CONSTRAINT logged_hours_volunteer_fkey FOREIGN KEY (volunteer_id)
        REFERENCES public.users(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
    CONSTRAINT logged_hours_organization_fkey FOREIGN KEY (organization_id)
        REFERENCES public.organizations(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
    CONSTRAINT logged_hours_event_fkey FOREIGN KEY (event_id)
        REFERENCES public.events(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
    CONSTRAINT logged_hours_reviewer_fkey FOREIGN KEY (verified_by)
        REFERENCES public.users(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
    CONSTRAINT logged_hours_status_check CHECK (status IN ('PENDING','APPROVED','DENIED')),
    CONSTRAINT logged_hours_amount_check CHECK (hours >= 0.01 AND hours <= 24.00),
    CONSTRAINT logged_hours_description_check CHECK (
        description ~ '[^[:space:]]' AND char_length(description) <= 2000),
    CONSTRAINT logged_hours_decision_check CHECK (
        (status = 'PENDING' AND verified_by IS NULL AND updated_at IS NULL)
        OR (status IN ('APPROVED','DENIED') AND verified_by IS NOT NULL AND updated_at IS NOT NULL)),
    CONSTRAINT logged_hours_not_self_check CHECK (verified_by IS NULL OR verified_by <> volunteer_id),
    CONSTRAINT logged_hours_decision_time_check CHECK (updated_at IS NULL OR updated_at >= submitted_at)
);
COMMENT ON COLUMN public.logged_hours.updated_at IS 'Approval/denial timestamp, NULL while pending; API decidedAt.';
CREATE INDEX logged_hours_volunteer_time_idx ON public.logged_hours(volunteer_id, submitted_at DESC, id DESC);
CREATE INDEX logged_hours_organization_status_time_idx ON public.logged_hours(organization_id, status, submitted_at ASC, id ASC);
CREATE INDEX logged_hours_event_idx ON public.logged_hours(event_id);
CREATE INDEX logged_hours_reviewer_idx ON public.logged_hours(verified_by);
ALTER TABLE public.logged_hours ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.logged_hours FROM PUBLIC, anon, authenticated;
-- No browser policies. Review existing backend JDBC privileges and effective RLS access separately.
COMMIT;
