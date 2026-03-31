-- Phase 2 schema additions

-- Add new columns to jobs table
alter table jobs add column if not exists waiting_for_reply boolean default false;
alter table jobs add column if not exists last_message_at timestamptz;
alter table jobs add column if not exists follow_up_needed boolean default false;
alter table jobs add column if not exists last_updated_at timestamptz default now();
alter table jobs add column if not exists inactive_threshold integer default 3;

-- Activity log table
create table if not exists activity_log (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references jobs(id) on delete cascade,
  actor text not null,
  action text not null,
  detail text,
  created_at timestamptz default now()
);

alter table activity_log enable row level security;
create policy "Allow all" on activity_log for all using (true) with check (true);

-- Index for fast job-level log queries
create index if not exists activity_log_job_id_idx on activity_log(job_id);
create index if not exists activity_log_created_at_idx on activity_log(created_at desc);
