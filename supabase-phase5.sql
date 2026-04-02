-- PHASE 5: Run in Supabase SQL Editor

-- Pin support for jobs
alter table jobs add column if not exists pinned boolean default false;

-- Follow-up reminder date
alter table jobs add column if not exists followup_date date;

-- Client notes table
create table if not exists client_notes (
  id uuid primary key default gen_random_uuid(),
  client_name text not null,
  note text not null,
  created_at timestamptz default now()
);
alter table client_notes enable row level security;
create policy "Allow all" on client_notes for all using (true) with check (true);

-- Job templates table
create table if not exists job_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  job_type text,
  status text default 'unassigned',
  notes text,
  created_at timestamptz default now()
);
alter table job_templates enable row level security;
create policy "Allow all" on job_templates for all using (true) with check (true);
