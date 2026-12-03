-- Add onboarding documents JSONB column (Sanity CDN URLs for 10th, 12th, Graduation, Aadhaar, PAN, Character Certificate)
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor

ALTER TABLE public.employee_onboarding_profiles
  ADD COLUMN IF NOT EXISTS documents JSONB NOT NULL DEFAULT '{}'::jsonb;

NOTIFY pgrst, 'reload schema';
