-- ============================================================
-- Employee First-Login Onboarding, Face ID & 500m GPS Geofence
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS public.employee_onboarding_profiles (
  user_id             UUID PRIMARY KEY,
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

-- Enable RLS (accessed securely via server-side SUPABASE_2_SERVICE_ROLE_KEY)
ALTER TABLE public.employee_onboarding_profiles ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
