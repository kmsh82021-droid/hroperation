-- ============================================================
-- Job Role Salary / Daily Hours + Employee Job Assignments
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor (1-click)
-- ============================================================

-- 1. Add structured numeric salary & daily hours to career_roles
ALTER TABLE public.career_roles
  ADD COLUMN IF NOT EXISTS monthly_salary         NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS daily_target_hours     NUMERIC(4,2)  NOT NULL DEFAULT 9,
  ADD COLUMN IF NOT EXISTS working_days_per_month INTEGER       NOT NULL DEFAULT 26;

-- 2. Employee Job Assignments (snapshots job terms, salary & leave entitlements when hired/assigned)
CREATE TABLE IF NOT EXISTS public.employee_job_assignments (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                UUID,                                        -- Supabase 1 auth.users / user_profiles.id (auto-bound on login if hired before signup)
  employee_email         TEXT NOT NULL UNIQUE,                        -- Lowercased email (unique key for matching applicants & portal users)
  employee_name          TEXT NOT NULL DEFAULT '',
  career_role_id         UUID REFERENCES public.career_roles(id) ON DELETE SET NULL,
  role_title             TEXT NOT NULL,
  track                  TEXT NOT NULL DEFAULT 'Full-Time',
  department             TEXT NOT NULL DEFAULT 'Operations',
  location               TEXT NOT NULL DEFAULT 'Lucknow',
  duration               TEXT NOT NULL DEFAULT 'Full-Time',
  compensation_label     TEXT NOT NULL DEFAULT '',
  monthly_salary         NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency               TEXT NOT NULL DEFAULT 'INR',
  daily_target_hours     NUMERIC(4,2)  NOT NULL DEFAULT 9,
  working_days_per_month INTEGER       NOT NULL DEFAULT 26,
  work_timings           TEXT NOT NULL DEFAULT 'Mon–Sat, 10:00 AM – 6:30 PM IST',
  leaves_per_week        NUMERIC(4,1),
  leaves_per_month       NUMERIC(4,1),
  leaves_per_year        NUMERIC(5,1),
  leaves_total           NUMERIC(5,1),
  leave_clauses          TEXT NOT NULL DEFAULT '',
  terms_conditions       TEXT NOT NULL DEFAULT '',
  joined_date            DATE NOT NULL DEFAULT CURRENT_DATE,
  status                 TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  assigned_by            UUID,
  assigned_by_name       TEXT NOT NULL DEFAULT '',
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_employee_job_assignments_email
  ON public.employee_job_assignments (lower(employee_email));

CREATE INDEX IF NOT EXISTS idx_employee_job_assignments_user_id
  ON public.employee_job_assignments (user_id)
  WHERE user_id IS NOT NULL;

ALTER TABLE public.employee_job_assignments ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
