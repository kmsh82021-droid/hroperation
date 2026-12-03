-- Add Casual, Holiday, and Medical Leave columns to career_roles & employee_job_assignments
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor

ALTER TABLE public.career_roles
  ADD COLUMN IF NOT EXISTS casual_leaves  NUMERIC(4,1) NOT NULL DEFAULT 6,
  ADD COLUMN IF NOT EXISTS holiday_leaves NUMERIC(4,1) NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS medical_leaves NUMERIC(4,1) NOT NULL DEFAULT 6;

ALTER TABLE public.employee_job_assignments
  ADD COLUMN IF NOT EXISTS casual_leaves  NUMERIC(4,1) NOT NULL DEFAULT 6,
  ADD COLUMN IF NOT EXISTS holiday_leaves NUMERIC(4,1) NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS medical_leaves NUMERIC(4,1) NOT NULL DEFAULT 6;

NOTIFY pgrst, 'reload schema';
