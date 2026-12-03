-- ============================================================
-- Career Role Cards (Internship Tracks & Full-Time Roles)
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor
-- Managed from /company -> Admin -> Hiring & Applicants -> Manage Open Roles
-- Rendered live on https://zivicnexus.com/careers
-- ============================================================

CREATE TABLE IF NOT EXISTS public.career_roles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT NOT NULL,
  track       TEXT NOT NULL DEFAULT 'Internship' CHECK (track IN ('Internship', 'Full-Time')),
  department  TEXT NOT NULL DEFAULT 'Operations',
  location    TEXT NOT NULL DEFAULT 'Lucknow / Hybrid',
  duration    TEXT NOT NULL DEFAULT '3 – 6 Months',
  highlights  TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'Recruiting' CHECK (status IN ('Recruiting', 'Not recruiting')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.career_roles ENABLE ROW LEVEL SECURITY;

-- Seed starter cards only if table is empty
INSERT INTO public.career_roles (title, track, department, location, duration, highlights, status)
SELECT * FROM (VALUES
  ('Digital Marketing & Social Media Intern', 'Internship', 'Sales', 'Lucknow / Hybrid', '3 – 6 Months', 'Meta/Google Ads, Reels, SEO & local B2B growth campaigns', 'Recruiting'),
  ('Full-Stack Web Development Intern', 'Internship', 'R&D', 'Remote / Lucknow', '3 – 6 Months', 'Next.js, React, TypeScript, Supabase & AI workflows', 'Recruiting'),
  ('Business Development & Sales Intern', 'Internship', 'Sales', 'Lucknow', '3 – 6 Months', 'Vendor onboarding, client outreach & B2B partnerships', 'Recruiting'),
  ('HRBP & Talent Operations Intern', 'Internship', 'Operations', 'Lucknow / Hybrid', '3 – 6 Months', 'Campus hiring, interview coordination & team onboarding', 'Recruiting'),
  ('Business Development Executive (B2B Marketplace)', 'Full-Time', 'Sales', 'Lucknow', 'Full-Time', 'Acquire & scale verified service vendors and B2B accounts', 'Recruiting'),
  ('Waste Management Operations Coordinator (SWM 2026)', 'Full-Time', 'Operations', 'Lucknow', 'Full-Time', 'Coordinate Bulk Waste Generators, ULB compliance & AMC vendors', 'Recruiting')
) AS v(title, track, department, location, duration, highlights, status)
WHERE NOT EXISTS (SELECT 1 FROM public.career_roles);

NOTIFY pgrst, 'reload schema';
