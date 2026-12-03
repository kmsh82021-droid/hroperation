-- ============================================================
-- Career Role Cards (Internship Tracks & Full-Time Roles)
-- Run in Supabase 2 (wspinrmafrhwpgaegqni) SQL Editor
-- Includes: Stipend/Salary, Work Timings, and Terms & Conditions
-- ============================================================

CREATE TABLE IF NOT EXISTS public.career_roles (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title            TEXT NOT NULL,
  track            TEXT NOT NULL DEFAULT 'Internship' CHECK (track IN ('Internship', 'Full-Time')),
  department       TEXT NOT NULL DEFAULT 'Operations',
  location         TEXT NOT NULL DEFAULT 'Lucknow / Hybrid',
  duration         TEXT NOT NULL DEFAULT '3 – 6 Months',
  compensation     TEXT NOT NULL DEFAULT '',
  work_timings     TEXT NOT NULL DEFAULT 'Mon–Sat, 10:00 AM – 6:30 PM IST',
  highlights       TEXT NOT NULL DEFAULT '',
  terms_conditions TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'Recruiting' CHECK (status IN ('Recruiting', 'Not recruiting')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Safe upgrade if career_roles already exists
ALTER TABLE public.career_roles
  ADD COLUMN IF NOT EXISTS compensation     TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS work_timings     TEXT NOT NULL DEFAULT 'Mon–Sat, 10:00 AM – 6:30 PM IST',
  ADD COLUMN IF NOT EXISTS terms_conditions TEXT NOT NULL DEFAULT '';

ALTER TABLE public.career_roles ENABLE ROW LEVEL SECURITY;

INSERT INTO public.career_roles (title, track, department, location, duration, compensation, work_timings, highlights, terms_conditions, status)
SELECT * FROM (VALUES
  ('Digital Marketing & Social Media Intern', 'Internship', 'Sales', 'Lucknow / Hybrid', '3 – 6 Months', 'Performance-based Stipend + Certificate & PPO', 'Mon–Sat, 10:00 AM – 6:30 PM IST', 'Meta/Google Ads, Reels, SEO & local B2B growth campaigns', 'Daily Face ID & GPS verified attendance required. Minimum 85% monthly task completion required for completion certificate & PPO.', 'Recruiting'),
  ('Full-Stack Web Development Intern', 'Internship', 'R&D', 'Remote / Lucknow', '3 – 6 Months', 'Performance-based Stipend + Certificate & PPO', 'Mon–Sat, 10:00 AM – 6:30 PM IST', 'Next.js, React, TypeScript, Supabase & AI workflows', 'Daily GitHub PR/commit submission & verified attendance required. Strict NDA applies to all Zivic Nexus codebases.', 'Recruiting'),
  ('Business Development & Sales Intern', 'Internship', 'Sales', 'Lucknow', '3 – 6 Months', 'Stipend + Incentives + PPO', 'Mon–Sat, 10:00 AM – 6:30 PM IST', 'Vendor onboarding, client outreach & B2B partnerships', 'Verified attendance & daily outreach reporting required. Incentives paid monthly on verified vendor/client onboarding.', 'Recruiting'),
  ('HRBP & Talent Operations Intern', 'Internship', 'Operations', 'Lucknow / Hybrid', '3 – 6 Months', 'Stipend + Certificate & PPO', 'Mon–Sat, 10:00 AM – 6:30 PM IST', 'Campus hiring, interview coordination & team onboarding', 'Candidate data confidentiality & daily attendance verification strictly enforced.', 'Recruiting'),
  ('Business Development Executive (B2B Marketplace)', 'Full-Time', 'Sales', 'Lucknow', 'Full-Time', 'Competitive Fixed + Performance Incentives', 'Mon–Sat, 10:00 AM – 7:00 PM IST', 'Acquire & scale verified service vendors and B2B accounts', '3-month probation period. Verified attendance & monthly revenue targets apply.', 'Recruiting'),
  ('Waste Management Operations Coordinator (SWM 2026)', 'Full-Time', 'Operations', 'Lucknow', 'Full-Time', 'Competitive Fixed + Field Allowance', 'Mon–Sat, 9:30 AM – 6:30 PM IST', 'Coordinate Bulk Waste Generators, ULB compliance & AMC vendors', 'Field visits & verified attendance required. 30-day notice period post-probation.', 'Recruiting')
) AS v(title, track, department, location, duration, compensation, work_timings, highlights, terms_conditions, status)
WHERE NOT EXISTS (SELECT 1 FROM public.career_roles);

NOTIFY pgrst, 'reload schema';
