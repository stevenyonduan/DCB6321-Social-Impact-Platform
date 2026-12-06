-- Disposable Testcontainers ONLY. A behavioral fixture, not a managed Supabase schema replica.
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE cleanup_unprivileged;
CREATE TABLE auth.users (
    id uuid PRIMARY KEY,
    email varchar(255),
    created_at timestamptz,
    email_confirmed_at timestamptz,
    phone_confirmed_at timestamptz,
    confirmed_at timestamptz GENERATED ALWAYS AS
        (least(email_confirmed_at, phone_confirmed_at)) STORED,
    is_anonymous boolean NOT NULL DEFAULT false,
    is_sso_user boolean NOT NULL DEFAULT false,
    invited_at timestamptz,
    last_sign_in_at timestamptz,
    raw_app_meta_data jsonb,
    encrypted_password varchar(255),
    deleted_at timestamptz,
    banned_until timestamptz,
    confirmation_sent_at timestamptz
);
CREATE TABLE auth.identities (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    provider text NOT NULL
);
CREATE TABLE auth.sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE TYPE auth.one_time_token_type AS ENUM ('confirmation_token', 'recovery_token');
CREATE TABLE auth.one_time_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    token_type auth.one_time_token_type NOT NULL
);
-- Ownership is deliberately not an FK: mirrors the race the maintenance lock must cover.
CREATE TABLE storage.objects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner uuid,
    owner_id text
);
