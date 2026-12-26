# Success Mentorix CRM

Lead CRM for the admissions team: every lead from Meta, the website (free and Google Ads clicks), CSV
imports and manual entry lands here, is given to a counsellor automatically, and each counsellor's
**Today** list tells them who to call next. Replaces the Google Sheets CRM.

Next.js 16 · Neon Postgres · Drizzle · Neon Auth (Google or email and password) · Zod.
Its own Vercel project, at crm.successmentorix.com. It does not touch the website in the parent folder.

## What it does

- **Intake** (`POST /api/intake`): takes the same `{ secret, lead }` body the website already sends
  to the sheet, so moving the website over is only a change of webhook address. Meta leads come from
  the sheet's Apps Script (see `docs/apps-script-crm.gs`).
- **No doubles**: the same mobile (or, with no mobile, the same email) joins the first lead as a repeat
  enquiry and its owner sees it at the top of their list. A retried webhook delivery is ignored.
- **Sharing out**: take turns (or lightest load first), skipping people on leave, off the team, or at
  their daily limit; people on shift first; optional rules by university, course, source or language.
  Leads nobody can take wait and go out on the next tick.
- **First-call alert**: a lead not called within 15 working minutes is flagged on the dashboard;
  optionally it moves to the next person after N minutes.
- **No-answer cadence**: tries at +1 h, +4 h, next morning, then every other morning; closes as
  Not reachable after 6 tries. "Spoke" needs a status, and Interested/Counselled/Applied need a
  next-call date, so no lead is left without a next step.
- **Roles**: counsellor (own leads), team lead (their team), manager and owner (everything). Checked
  on the server for every page, action and export.
- Dashboard, leads table with filters and bulk reassign, CSV export (managers), CSV import with
  column matching, team, settings, routing rules, audit log.

## Local development

```bash
cp .env.example .env.local      # fill in values; never commit it
npm install
npm run db:migrate && npm run db:seed
npm run dev                     # http://localhost:3200
npm test                        # needs a local Postgres in DATABASE_URL
```

For a local run without Neon Auth set `CRM_DEV_LOGIN=1` (development only; ignored in production):
the sign-in page then takes any team member's email with no password.

## First deploy (in this order)

1. **Neon**: create the account with beingadnankhan678@gmail.com, a project in region
   AWS ap-south-1 (Mumbai), then enable Neon Auth on it. Turn on Google sign-in and email/password
   **with email verification required**.
2. **Vercel**: new project from this repo with **Root Directory = `crm`**. Environment variables:
   `DATABASE_URL`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET` (`openssl rand -base64 32`),
   `CRM_INTAKE_SECRET` and `CRM_CRON_SECRET` (each `openssl rand -hex 24`), `CRM_OWNER_EMAIL`,
   `NEXT_PUBLIC_APP_URL=https://crm.successmentorix.com`.
3. From your Mac, once: `cd crm && npm install && npm run db:migrate && npm run db:seed`
   with `DATABASE_URL` set to the Neon string (puts in the statuses and you as owner).
4. **Domain**: add `crm.successmentorix.com` to the Vercel project and the CNAME it shows at your DNS.
   Add the same address as a trusted domain in Neon Auth.
5. Sign in, open **Team**, add the counsellors (their work emails, shifts, daily limits).
6. **Apps Script**: add `docs/apps-script-crm.gs` to the syncLeads project, set its three script
   properties, call `forwardToCrm_` from the Meta sync, and add the 5-minute `crmTick` trigger.
7. **Website**: in the website's Vercel settings set `LEAD_WEBHOOK_URL` to
   `https://crm.successmentorix.com/api/intake` and `LEAD_WEBHOOK_SECRET` to the CRM_INTAKE_SECRET.
   (Partner enquiries arrive too and wait unassigned for a manager.)
8. **Old leads**: download each sheet tab as CSV and use **Import** with "The counsellor named in the file".

Keep the sheet running in parallel for two weeks, then retire it.
# crm-uni
