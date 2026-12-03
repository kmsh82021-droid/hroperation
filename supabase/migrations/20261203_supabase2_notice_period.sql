-- Add Mandatory Notice Period (in days) to career_roles and employee_job_assignments
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor

ALTER TABLE public.career_roles
  ADD COLUMN IF NOT EXISTS notice_period_days INTEGER NOT NULL DEFAULT 15 CHECK (notice_period_days >= 0);

ALTER TABLE public.employee_job_assignments
  ADD COLUMN IF NOT EXISTS notice_period_days INTEGER NOT NULL DEFAULT 15 CHECK (notice_period_days >= 0);

NOTIFY pgrst, 'reload schema';
