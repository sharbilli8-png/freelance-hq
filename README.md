# Freelance HQ — Setup Guide

Follow these steps to get your dashboard live on the web in ~15 minutes. Everything is free.

---

## Step 1 — Set up Supabase (your database)

1. Go to **supabase.com** and sign up for a free account
2. Click **New project** — give it a name like `freelance-hq`, set a password, choose a region close to you
3. Wait ~2 minutes for it to provision
4. In the left sidebar, click **SQL Editor** → **New query**
5. Open the file `supabase-schema.sql` from this folder, copy the entire contents, paste it into the editor, and click **Run**
6. You should see "Success" — your 3 tables (jobs, clients, comms) are now created
7. Go to **Settings** → **API** in the left sidebar
8. Copy these two values — you'll need them in Step 3:
   - **Project URL** (looks like `https://abcdefgh.supabase.co`)
   - **anon public** key (long string starting with `eyJ...`)

---

## Step 2 — Upload code to GitHub

1. Go to **github.com** and sign up / log in
2. Click **New repository** — name it `freelance-hq`, set it to **Private**, click Create
3. On your computer, unzip the project folder you downloaded
4. Open a terminal in that folder and run:

```bash
git init
git add .
git commit -m "initial commit"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/freelance-hq.git
git push -u origin main
```

> If you don't have Git installed, download it from git-scm.com first.
> Replace YOUR_USERNAME with your actual GitHub username.

---

## Step 3 — Deploy on Vercel

1. Go to **vercel.com** and sign up with your GitHub account
2. Click **Add New Project** → import your `freelance-hq` repository
3. Before clicking Deploy, click **Environment Variables** and add these two:

   | Name | Value |
   |------|-------|
   | `VITE_SUPABASE_URL` | your Project URL from Step 1 |
   | `VITE_SUPABASE_ANON_KEY` | your anon key from Step 1 |

4. Click **Deploy**
5. Wait ~1 minute — Vercel will give you a live URL like `freelance-hq.vercel.app`

---

## You're live!

Open that URL on any device — phone, tablet, another computer — and your data will always be in sync.

**To update the app later:** just push changes to GitHub and Vercel will redeploy automatically.

---

## Troubleshooting

- **"Database not connected" error** → Double-check your env vars in Vercel. Make sure there are no spaces around the values.
- **Tables not found** → Re-run the SQL schema in Supabase.
- **Can't push to GitHub** → Make sure Git is installed and you're authenticated (`git config --global user.email "you@example.com"`).
"# freelance-hq" 
