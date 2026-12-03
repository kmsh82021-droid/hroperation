-- ============================================================
-- Employee Phone & Work Address Update Approval Workflow
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS public.profile_change_requests (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL,
  employee_name     TEXT NOT NULL,
  employee_email    TEXT NOT NULL,
  manager_id        UUID,
  current_phone     TEXT,
  current_address   TEXT,
  new_phone         TEXT,
  new_work_address  TEXT,
  new_work_lat      DOUBLE PRECISION,
  new_work_lng      DOUBLE PRECISION,
  reason            TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by       UUID,
  reviewed_by_name  TEXT,
  review_note       TEXT,
  reviewed_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profile_change_req_user ON public.profile_change_requests(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profile_change_req_status ON public.profile_change_requests(status, created_at DESC);

ALTER TABLE public.profile_change_requests ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
