-- Phase 6: Attendance table
-- Run in Supabase → SQL Editor

create table if not exists attendance (
  id         uuid primary key default gen_random_uuid(),
  member     text not null,
  date       date not null,
  check_in   text,
  created_at timestamptz default now(),
  unique(member, date)
);

alter table attendance enable row level security;
create policy "Allow all" on attendance for all using (true) with check (true);
