-- ============================================================
-- Employee Resignations & Automatic Mandatory Notice Period
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS public.employee_resignations (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                     UUID NOT NULL,
  employee_name               TEXT NOT NULL,
  employee_email              TEXT NOT NULL,
  manager_id                  UUID,
  role_title                  TEXT NOT NULL DEFAULT '',
  notice_period_days          INTEGER NOT NULL DEFAULT 15 CHECK (notice_period_days >= 0),
  resignation_date            DATE NOT NULL,
  calculated_last_working_day DATE NOT NULL,
  approved_last_working_day   DATE,
  reason                      TEXT NOT NULL,
  status                      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'withdrawn', 'completed')),
  reviewed_by                 UUID,
  reviewed_by_name            TEXT,
  review_note                 TEXT,
  reviewed_at                 TIMESTAMPTZ,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_resignations_user ON public.employee_resignations(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resignations_status ON public.employee_resignations(status, created_at DESC);

ALTER TABLE public.employee_resignations ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
