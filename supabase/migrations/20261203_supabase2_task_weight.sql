-- Add task weight (1 to 10) to employee_tasks in Supabase 2 (wspinrmafrhwpgaegqni)
ALTER TABLE public.employee_tasks
  ADD COLUMN IF NOT EXISTS weight SMALLINT NOT NULL DEFAULT 5
  CHECK (weight >= 1 AND weight <= 10);

NOTIFY pgrst, 'reload schema';
