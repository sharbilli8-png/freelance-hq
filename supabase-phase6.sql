-- PHASE 6: Run in Supabase SQL Editor
-- Adds columns needed for tasks restructure

-- Time tracking
alter table jobs add column if not exists time_required_h  integer default 0;
alter table jobs add column if not exists time_required_m  integer default 0;
alter table jobs add column if not exists assigned_at      timestamptz;
alter table jobs add column if not exists reminder_hours   numeric;

-- Links (stored as JSON array: [{label, url}])
alter table jobs add column if not exists links text default '[]';

-- Task history: when approved_by_client is set, record it
alter table jobs add column if not exists approved_at timestamptz;

-- Remove pin limit (already unlimited in logic, just confirming column exists)
alter table jobs add column if not exists pinned boolean default false;

-- Client notes table (for history timeline in clients tab)
create table if not exists client_notes (
  id uuid primary key default gen_random_uuid(),
  client_name text not null,
  note text not null,
  created_at timestamptz default now()
);
alter table client_notes enable row level security;
drop policy if exists "Allow all client_notes" on client_notes;
create policy "Allow all client_notes" on client_notes for all using (true) with check (true);

-- Task history table (approved tasks archive per client)
create table if not exists task_history (
  id uuid primary key default gen_random_uuid(),
  client_name text not null,
  task_name text,
  product text,
  job_type text,
  assigned text,
  acct integer,
  time_required_h integer,
  time_required_m integer,
  approved_at timestamptz,
  created_at timestamptz default now()
);
alter table task_history enable row level security;
drop policy if exists "Allow all task_history" on task_history;
create policy "Allow all task_history" on task_history for all using (true) with check (true);
