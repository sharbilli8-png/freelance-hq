-- Run this entire script in your Supabase SQL Editor
-- Go to: supabase.com → your project → SQL Editor → New query → paste this → Run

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

-- Enable Row Level Security (keeps your data private)
alter table jobs enable row level security;
alter table clients enable row level security;
alter table comms enable row level security;

-- Allow full access (since this is a private personal tool)
create policy "Allow all" on jobs for all using (true) with check (true);
create policy "Allow all" on clients for all using (true) with check (true);
create policy "Allow all" on comms for all using (true) with check (true);
