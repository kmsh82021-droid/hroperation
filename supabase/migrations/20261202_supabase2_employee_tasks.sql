-- Run this SQL once in Supabase 2 (wspinrmafrhwpgaegqni) -> SQL Editor
-- Stores all Daily / Weekly / Custom employee tasks and powers the live Monthly Efficiency Leaderboard.

create table if not exists public.employee_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  assigned_to uuid not null,
  assigned_to_name text not null,
  assigned_to_email text not null,
  assigned_by uuid not null,
  assigned_by_name text not null,
  period_type text not null default 'daily' check (period_type in ('daily', 'weekly', 'custom')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  start_date date not null,
  due_date date not null,
  status text not null default 'assigned' check (status in ('assigned', 'in_progress', 'submitted', 'completed')),
  submission_note text,
  proof_url text,
  submitted_at timestamptz,
  review_note text,
  approved_by uuid,
  approved_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_employee_tasks_assigned_to on public.employee_tasks (assigned_to);
create index if not exists idx_employee_tasks_due_date on public.employee_tasks (due_date);
create index if not exists idx_employee_tasks_status on public.employee_tasks (status);

grant all on table public.employee_tasks to service_role;
