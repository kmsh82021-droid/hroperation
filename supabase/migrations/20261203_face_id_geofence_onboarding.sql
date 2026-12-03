-- ============================================================
-- Employee First-Login Onboarding, Face ID & 500m GPS Geofence
-- Run in Supabase 1 (kmlrxrkekfwwthqvihde) SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS public.employee_onboarding_profiles (
  user_id             UUID PRIMARY KEY REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  phone               TEXT NOT NULL,
  work_address        TEXT NOT NULL,
  work_lat            DOUBLE PRECISION NOT NULL,
  work_lng            DOUBLE PRECISION NOT NULL,
  allowed_radius_m    INTEGER NOT NULL DEFAULT 500 CHECK (allowed_radius_m >= 50 AND allowed_radius_m <= 50000),
  face_descriptor     DOUBLE PRECISION[] NOT NULL,
  face_photo_data_url TEXT,
  terms_accepted      BOOLEAN NOT NULL DEFAULT false,
  terms_accepted_at   TIMESTAMPTZ,
  is_locked           BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Add GPS + Face ID verification audit columns to attendance
ALTER TABLE public.attendance
  ADD COLUMN IF NOT EXISTS clock_in_lat        DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS clock_in_lng        DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS clock_in_distance_m INTEGER,
  ADD COLUMN IF NOT EXISTS face_match_distance DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS face_verified       BOOLEAN NOT NULL DEFAULT false;

-- RLS Policies
ALTER TABLE public.employee_onboarding_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users_read_own_onboarding" ON public.employee_onboarding_profiles;
CREATE POLICY "users_read_own_onboarding" ON public.employee_onboarding_profiles
  FOR SELECT USING (user_id = auth.uid());

DROP POLICY IF EXISTS "admin_manage_all_onboarding" ON public.employee_onboarding_profiles;
CREATE POLICY "admin_manage_all_onboarding" ON public.employee_onboarding_profiles
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = auth.uid() AND ur.role::text IN ('admin', 'director')
    )
  );

NOTIFY pgrst, 'reload schema';
