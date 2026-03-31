-- Run this in your Supabase SQL Editor
-- It adds the new settings table for syncing accounts, team members, and platforms

create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  client text not null,
  product text,
  assigned text,
  acct integer not null default 0,
  deadline date,
  status text not null default 'trial_ip',
  notes text,
  created_at timestamptz default now()
);

create table if not exists clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  platform text,
  acct integer not null default 0,
  prefs text,
  last_job text,
  created_at timestamptz default now()
);

create table if not exists comms (
  id uuid primary key default gen_random_uuid(),
  client text not null,
  platform text not null,
  handle text,
  last_date date,
  created_at timestamptz default now()
);

-- NEW: settings table for syncing accounts, team members, platforms across devices
create table if not exists settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz default now()
);

-- Enable Row Level Security
alter table jobs enable row level security;
alter table clients enable row level security;
alter table comms enable row level security;
alter table settings enable row level security;

-- Allow full access
create policy "Allow all" on jobs for all using (true) with check (true);
create policy "Allow all" on clients for all using (true) with check (true);
create policy "Allow all" on comms for all using (true) with check (true);
create policy "Allow all" on settings for all using (true) with check (true);

-- Seed default settings (only if not already present)
insert into settings (key, value) values
  ('accounts', '[{"name":"Hamza","color":"#7c5cfc"},{"name":"Faraz","color":"#22e87a"},{"name":"Irfan","color":"#ffaa20"}]'),
  ('team_members', '[]'),
  ('comm_platforms', '["WhatsApp","Discord","Email","Slack"]')
on conflict (key) do nothing;
