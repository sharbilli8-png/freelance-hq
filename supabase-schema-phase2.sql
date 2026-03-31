-- Run ONLY the new parts below in Supabase SQL Editor
-- Your existing jobs/clients/comms/settings tables stay as-is

-- Add new columns to jobs table
alter table jobs add column if not exists waiting_for_reply boolean default false;
alter table jobs add column if not exists last_message_at timestamptz;
alter table jobs add column if not exists follow_up_needed boolean default false;
alter table jobs add column if not exists last_updated_at timestamptz default now();
alter table jobs add column if not exists updated_by text;

-- Activity log table
create table if not exists activity_log (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references jobs(id) on delete cascade,
  job_client text,
  job_product text,
  actor text not null default 'You',
  action text not null,
  detail text,
  created_at timestamptz default now()
);

alter table activity_log enable row level security;
create policy "Allow all" on activity_log for all using (true) with check (true);

-- Add inactive_days threshold to settings
insert into settings (key, value) values ('inactive_days', '3')
on conflict (key) do nothing;

insert into settings (key, value) values ('current_user', '"You"')
on conflict (key) do nothing;
