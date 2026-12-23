# Supabase

Database schema for the internal admin at `/admin` and for the contact form leads.

## Production status

Devtecia production (`izquyzflamarupavwrds`) has migrations `0001`–`0004` applied. Their CLI history was reconciled on 2026-10-12 after verifying the existing baseline and Marketing schema. Do not replay these files or reset production.

`0007_staff.sql` (staff directory and time off, `/admin/staff`) was applied on 2026-12-15 and recorded as version `0007`. `0006_organization_workspace.sql` was recovered from the production migration record on the same day (function bodies verified by checksum), so local and remote history match again. `0008_notes_blocks.sql` (more note blocks, nesting and icons) was applied the same day and recorded as `0008`. `0009_notes_history_comments_images.sql` (note history, comments and pictures) was applied on 2026-12-15 and recorded as `0009` (function bodies verified by checksum).

### Pending: `0010_leads.sql` (NOT applied)

`0010_leads.sql` creates the `leads` table: every contact from the website form, its campaign origin, a follow up status and an internal note (`/admin/leads`). **It has not been applied to production or to any database**, and it was only checked by source tests, never run against Postgres. Until it is applied the form keeps working as before: the save fails quietly and the contact still arrives by email, but nothing is stored and `/admin/leads` shows an error.

To apply it, with explicit production deployment authorization:

```bash
supabase migration list --linked                      # 0010 must be the only pending version
supabase db push --linked --dry-run --skip-vault      # must list only 0010_leads.sql
supabase db push --linked --skip-vault
```

Then verify: `supabase migration list --linked` shows `0010` on both sides; in the SQL editor, `select count(*) from public.leads;` works and `select relrowsecurity from pg_class where oid = 'public.leads'::regclass;` returns `true`. The website also needs `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the hosting environment (the admin already uses both). Send one test contact from the site and confirm it appears in `/admin/leads`. Record the date here once applied.

Access: active members read leads and may update only `status` and `note` (column grant); nobody but the service role inserts or deletes. The table stores no IP address or user agent.

## CLI quick path

The installed CLI is `2.119.0`. Authentication is local to your machine; never commit tokens, database passwords, or `.temp/` files.

```bash
supabase login --no-browser --agent no --output-format text
supabase link --project-ref izquyzflamarupavwrds
supabase migration list --linked
supabase db push --linked --dry-run --skip-vault
```

Complete CLI login in the intended Supabase browser account. Enter credentials only in the provider's authorization flow, never in chat or shell arguments. `config.toml` configures local development; initialization does not push it to production.

## Future migrations

1. Create a new migration with `supabase migration new <name>`; do not edit applied migrations.
2. Review and test its SQL locally before deployment.
3. Check `migration list` and `db push --linked --dry-run --skip-vault` against the intended project.
4. Apply pending SQL only after explicit production deployment authorization. A dry-run is not authorization to push.

If SQL was applied manually, verify the actual schema before using `migration repair <version> --status applied --linked`. Repair changes history only; it does not execute or validate migration SQL. Never mark an unverified migration applied to silence a pending diff.

References: [CLI login](https://supabase.com/docs/reference/cli/supabase-login), [migration repair](https://supabase.com/docs/reference/cli/supabase-migration-repair).

## Create the first admin

Public sign ups stay disabled. Create or promote an admin from your machine with the service role key in `.env.local`:

```bash
node scripts/create-admin.mjs ana@devtecia.com "Ana Ruiz"
```

The script asks for the password without echoing it. Set `ADMIN_PASSWORD` to skip the prompt. For an existing user it only promotes the account to admin; add `--reset-password` to also set a new password.

## Error codes from the task functions

| Code | Meaning |
|---|---|
| `40001` | Stale `version`: someone changed the task first. Reload and retry. |
| `P0002` | Project, task or status not found. |
| `22023` | Invalid input, such as an unknown status or removing the last column. |

The time off functions also raise `42501` (not allowed) and `23P01` (the person already has pending or approved time off in those dates).
