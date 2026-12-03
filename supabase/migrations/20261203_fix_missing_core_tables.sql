-- ============================================================
-- Fix Missing Core HR Portal Tables in Supabase 1 (kmlrxrkekfwwthqvihde)
-- Safe & 100% idempotent (can be re-run without breaking existing data)
-- Fixes: Clock In/Out, WFH, Timesheets, Corrections, Leaves, Diary,
--        Locations, Approvers, Calendar Events, Visitors, Work Schedules
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Safe Enum Creation
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'attendance_status') THEN
    CREATE TYPE attendance_status AS ENUM ('present', 'absent', 'late', 'wfh', 'half_day', 'holiday', 'weekend');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'correction_status') THEN
    CREATE TYPE correction_status AS ENUM ('submitted', 'approved', 'rejected', 'applied');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'correction_field') THEN
    CREATE TYPE correction_field AS ENUM ('clock_in', 'clock_out', 'break_start', 'break_end');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'wfh_type') THEN
    CREATE TYPE wfh_type AS ENUM ('full', 'half_am', 'half_pm');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'leave_type') THEN
    CREATE TYPE leave_type AS ENUM ('annual', 'sick', 'personal', 'compassionate', 'unpaid', 'maternity');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'leave_status') THEN
    CREATE TYPE leave_status AS ENUM ('pending', 'approved', 'rejected', 'cancelled', 'withdrawn');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'day_type') THEN
    CREATE TYPE day_type AS ENUM ('full', 'half_am', 'half_pm');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'visitor_status') THEN
    CREATE TYPE visitor_status AS ENUM ('booked', 'checked_in', 'checked_out', 'cancelled', 'expired', 'no_show');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'calendar_event_type') THEN
    CREATE TYPE calendar_event_type AS ENUM ('leave', 'wfh', 'visitor', 'holiday', 'early_leave', 'team');
  END IF;
END $$;

-- 2. Locations
CREATE TABLE IF NOT EXISTS public.locations (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name        TEXT NOT NULL UNIQUE,
  address     TEXT,
  city        TEXT,
  postcode    TEXT,
  capacity    INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. User Approvers (Manager -> Direct Report mapping)
CREATE TABLE IF NOT EXISTS public.user_approvers (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id       UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  approver_id   UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  priority      INTEGER NOT NULL DEFAULT 1 CHECK (priority BETWEEN 1 AND 3),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, approver_id),
  UNIQUE(user_id, priority)
);

-- 4. Attendance (Clock In / Break / Clock Out)
CREATE TABLE IF NOT EXISTS public.attendance (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id            UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  work_date          DATE NOT NULL,
  clock_in           TIMESTAMPTZ,
  clock_out          TIMESTAMPTZ,
  break_start        TIMESTAMPTZ,
  break_end          TIMESTAMPTZ,
  total_hours        NUMERIC(4,2),
  status             attendance_status NOT NULL DEFAULT 'present',
  early_leave        BOOLEAN NOT NULL DEFAULT false,
  early_leave_reason TEXT,
  running_late       BOOLEAN NOT NULL DEFAULT false,
  notes              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON public.attendance(user_id, work_date DESC);

-- 5. WFH Records
CREATE TABLE IF NOT EXISTS public.wfh_records (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  wfh_date    DATE NOT NULL,
  wfh_type    wfh_type NOT NULL DEFAULT 'full',
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, wfh_date)
);
CREATE INDEX IF NOT EXISTS idx_wfh_user_date ON public.wfh_records(user_id, wfh_date DESC);

-- 6. Attendance Corrections
CREATE TABLE IF NOT EXISTS public.attendance_corrections (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  attendance_id   UUID NOT NULL REFERENCES public.attendance(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  field           correction_field NOT NULL,
  original_value  TEXT,
  proposed_value  TEXT NOT NULL,
  reason          TEXT NOT NULL,
  status          correction_status NOT NULL DEFAULT 'submitted',
  reviewed_by     UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  reviewed_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Leave Requests
CREATE TABLE IF NOT EXISTS public.leave_requests (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id          UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  leave_type       leave_type NOT NULL,
  start_date       DATE NOT NULL,
  end_date         DATE NOT NULL,
  day_type         day_type NOT NULL DEFAULT 'full',
  days_count       NUMERIC(4,2) NOT NULL,
  reason           TEXT NOT NULL,
  status           leave_status NOT NULL DEFAULT 'pending',
  approver_id      UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  reviewed_at      TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_leave_user ON public.leave_requests(user_id, status);

-- 8. Diary Entries
CREATE TABLE IF NOT EXISTS public.diary_entries (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  content     TEXT,
  tags        TEXT[] DEFAULT '{}',
  reminder_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_diary_user ON public.diary_entries(user_id, created_at DESC);

-- 9. Calendar Events
CREATE TABLE IF NOT EXISTS public.calendar_events (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  description     TEXT,
  event_date      DATE NOT NULL,
  event_end_date  DATE,
  event_type      calendar_event_type NOT NULL,
  source_id       UUID,
  source_table    TEXT,
  is_all_day      BOOLEAN NOT NULL DEFAULT true,
  is_company_wide BOOLEAN NOT NULL DEFAULT false,
  department_id   UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  location_id     UUID REFERENCES public.locations(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 10. Visitors
CREATE TABLE IF NOT EXISTS public.visitors (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  host_user_id        UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  visitor_name        TEXT NOT NULL,
  visitor_email       TEXT NOT NULL,
  company             TEXT,
  purpose             TEXT NOT NULL,
  visit_date          DATE NOT NULL,
  time_window_start   TIME NOT NULL,
  time_window_end     TIME NOT NULL,
  location_id         UUID REFERENCES public.locations(id) ON DELETE SET NULL,
  guest_count         INTEGER NOT NULL DEFAULT 1,
  requires_id         BOOLEAN NOT NULL DEFAULT false,
  accessibility_notes TEXT,
  reference_code      TEXT NOT NULL UNIQUE,
  status              visitor_status NOT NULL DEFAULT 'booked',
  badge_number        TEXT,
  checked_in_at       TIMESTAMPTZ,
  checked_out_at      TIMESTAMPTZ,
  checked_in_by       UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 11. Work Schedules
CREATE TABLE IF NOT EXISTS public.work_schedules (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id    UUID NOT NULL UNIQUE REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  mon_hours  NUMERIC(4,2) DEFAULT 8,
  tue_hours  NUMERIC(4,2) DEFAULT 8,
  wed_hours  NUMERIC(4,2) DEFAULT 8,
  thu_hours  NUMERIC(4,2) DEFAULT 8,
  fri_hours  NUMERIC(4,2) DEFAULT 8,
  sat_hours  NUMERIC(4,2) DEFAULT 0,
  sun_hours  NUMERIC(4,2) DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 12. Enable RLS & Safe Policies
ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_approvers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wfh_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.diary_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_schedules ENABLE ROW LEVEL SECURITY;

-- Attendance: users manage own, admins manage all
DROP POLICY IF EXISTS "users_manage_own_attendance" ON public.attendance;
CREATE POLICY "users_manage_own_attendance" ON public.attendance FOR ALL
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "admin_manage_all_attendance" ON public.attendance;
CREATE POLICY "admin_manage_all_attendance" ON public.attendance FOR ALL
  USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text IN ('admin', 'director')));

-- WFH: users manage own, admins manage all
DROP POLICY IF EXISTS "users_manage_own_wfh" ON public.wfh_records;
CREATE POLICY "users_manage_own_wfh" ON public.wfh_records FOR ALL
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "admin_manage_all_wfh" ON public.wfh_records;
CREATE POLICY "admin_manage_all_wfh" ON public.wfh_records FOR ALL
  USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text IN ('admin', 'director')));

-- Corrections: users manage own, admins manage all
DROP POLICY IF EXISTS "users_manage_own_corrections" ON public.attendance_corrections;
CREATE POLICY "users_manage_own_corrections" ON public.attendance_corrections FOR ALL
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "admin_manage_all_corrections" ON public.attendance_corrections;
CREATE POLICY "admin_manage_all_corrections" ON public.attendance_corrections FOR ALL
  USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text IN ('admin', 'director')));

-- Leave Requests: users manage own, approvers & admins read/update
DROP POLICY IF EXISTS "users_manage_own_leaves" ON public.leave_requests;
CREATE POLICY "users_manage_own_leaves" ON public.leave_requests FOR ALL
  USING (user_id = auth.uid() OR approver_id = auth.uid())
  WITH CHECK (user_id = auth.uid() OR approver_id = auth.uid());

DROP POLICY IF EXISTS "admin_manage_all_leaves" ON public.leave_requests;
CREATE POLICY "admin_manage_all_leaves" ON public.leave_requests FOR ALL
  USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text IN ('admin', 'director')));

-- Diary: strictly private per user
DROP POLICY IF EXISTS "users_manage_own_diary" ON public.diary_entries;
CREATE POLICY "users_manage_own_diary" ON public.diary_entries FOR ALL
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Locations & Calendar & Approvers & Visitors & Work Schedules
DROP POLICY IF EXISTS "auth_read_locations" ON public.locations;
CREATE POLICY "auth_read_locations" ON public.locations FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "admin_manage_locations" ON public.locations;
CREATE POLICY "admin_manage_locations" ON public.locations FOR ALL
  USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

DROP POLICY IF EXISTS "auth_read_approvers" ON public.user_approvers;
CREATE POLICY "auth_read_approvers" ON public.user_approvers FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "admin_manage_approvers" ON public.user_approvers;
CREATE POLICY "admin_manage_approvers" ON public.user_approvers FOR ALL
  USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

DROP POLICY IF EXISTS "auth_manage_calendar" ON public.calendar_events;
CREATE POLICY "auth_manage_calendar" ON public.calendar_events FOR ALL USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "auth_manage_visitors" ON public.visitors;
CREATE POLICY "auth_manage_visitors" ON public.visitors FOR ALL USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "users_read_own_schedule" ON public.work_schedules;
CREATE POLICY "users_read_own_schedule" ON public.work_schedules FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS "admin_manage_schedules" ON public.work_schedules;
CREATE POLICY "admin_manage_schedules" ON public.work_schedules FOR ALL
  USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

-- 13. Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
