-- ============================================================
-- Add Flowmingo Public Apply URL column on Supabase 2 career_roles
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor
-- ============================================================

ALTER TABLE public.career_roles
  ADD COLUMN IF NOT EXISTS flowmingo_apply_url TEXT NOT NULL DEFAULT '';

NOTIFY pgrst, 'reload schema';
