-- PHASE 2: Run this in Supabase SQL Editor
-- Adds communication tracking fields to jobs and creates the activity log table

alter table jobs add column if not exists waiting_for_reply boolean default false;
alter table jobs add column if not exists last_message_at timestamptz;
alter table jobs add column if not exists follow_up_needed boolean default false;
alter table jobs add column if not exists last_updated_at timestamptz default now();

create table if not exists activity_log (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references jobs(id) on delete cascade,
  actor text not null default 'Team',
  action text not null,
  created_at timestamptz default now()
);

alter table activity_log enable row level security;
create policy "Allow all" on activity_log for all using (true) with check (true);
