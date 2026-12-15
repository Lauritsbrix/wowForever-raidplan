-- Phase 1: Core Schema (Profiles, Guilds, Members, Invites, Audit Log)
-- Enforces UUID PKs, Discord IDs as text, strict check constraints, and single-owner invariant.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'guild_role') THEN
    CREATE TYPE public.guild_role AS ENUM ('owner', 'admin', 'officer', 'raider');
  END IF;
END $$;

-- Generic updated_at trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 1. Profiles (anchored on immutable Discord user ID as text)
CREATE TABLE IF NOT EXISTS public.profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  discord_user_id text NOT NULL UNIQUE,
  display_name text NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 1 AND 80),
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 2. Guilds (multi-tenant root)
CREATE TABLE IF NOT EXISTS public.guilds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])?$'),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 60),
  region text NOT NULL CHECK (region IN ('eu', 'us', 'kr', 'tw')),
  timezone text NOT NULL DEFAULT 'Europe/Copenhagen' CHECK (char_length(trim(timezone)) BETWEEN 2 AND 64),
  owner_id uuid NOT NULL REFERENCES public.profiles(user_id),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_guilds_active_slug
  ON public.guilds (slug)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_guilds_owner_id
  ON public.guilds (owner_id);

DROP TRIGGER IF EXISTS trg_guilds_updated_at ON public.guilds;
CREATE TRIGGER trg_guilds_updated_at
  BEFORE UPDATE ON public.guilds
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3. Guild Members (guild-scoped RBAC)
CREATE TABLE IF NOT EXISTS public.guild_members (
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  role public.guild_role NOT NULL DEFAULT 'raider',
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, user_id)
);

-- Single-owner invariant: at most one owner per guild at any time
CREATE UNIQUE INDEX IF NOT EXISTS idx_guild_members_single_owner
  ON public.guild_members (guild_id)
  WHERE role = 'owner';

CREATE INDEX IF NOT EXISTS idx_guild_members_user_id
  ON public.guild_members (user_id);

CREATE INDEX IF NOT EXISTS idx_guild_members_guild_role
  ON public.guild_members (guild_id, role);

-- 4. Guild Invites (expiring, revocable, hashed tokens only)
CREATE TABLE IF NOT EXISTS public.guild_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (char_length(token_hash) = 64),
  label text CHECK (label IS NULL OR char_length(trim(label)) <= 60),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  max_uses integer CHECK (max_uses IS NULL OR max_uses > 0),
  use_count integer NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  created_by uuid NOT NULL REFERENCES public.profiles(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (max_uses IS NULL OR use_count <= max_uses)
);

CREATE INDEX IF NOT EXISTS idx_guild_invites_guild_active
  ON public.guild_invites (guild_id, expires_at DESC)
  WHERE revoked_at IS NULL;

-- 5. Audit Log (append-only via authorized server/RPC transactions; no tokens/secrets)
CREATE TABLE IF NOT EXISTS public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.profiles(user_id),
  action text NOT NULL CHECK (char_length(trim(action)) BETWEEN 2 AND 80),
  entity_type text NOT NULL CHECK (char_length(trim(entity_type)) BETWEEN 2 AND 40),
  entity_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_guild_created
  ON public.audit_log (guild_id, created_at DESC);
