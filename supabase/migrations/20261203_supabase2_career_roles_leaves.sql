-- Add structured Leave Policy fields to career_roles in Supabase 2 (wspinrmafrhwpgaegqni)
ALTER TABLE public.career_roles
  ADD COLUMN IF NOT EXISTS leaves_per_week  NUMERIC(4,1) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS leaves_per_month NUMERIC(4,1) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS leaves_per_year  NUMERIC(5,1) DEFAULT 12,
  ADD COLUMN IF NOT EXISTS leaves_total     NUMERIC(5,1) DEFAULT 6,
  ADD COLUMN IF NOT EXISTS leave_clauses    TEXT NOT NULL DEFAULT '';

NOTIFY pgrst, 'reload schema';
