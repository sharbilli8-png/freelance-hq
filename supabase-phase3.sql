-- PHASE 3: Run this in Supabase SQL Editor
-- Adds job_type column to jobs table

alter table jobs add column if not exists job_type text;
