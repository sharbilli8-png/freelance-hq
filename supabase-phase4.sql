-- PHASE 4: Run this in Supabase SQL Editor
-- Adds multi-platform support to comms table

alter table comms add column if not exists platforms text;
