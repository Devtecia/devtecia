# Supabase

Database schema for the internal admin at `/admin` and for the contact form leads.

## Production status

Devtecia production (`izquyzflamarupavwrds`) has migrations `0001`–`0004` applied. Their CLI history was reconciled on 2026-10-12 after verifying the existing baseline and Marketing schema. Do not replay these files or reset production.

`0007_staff.sql` (staff directory and time off, `/admin/staff`) was applied on 2026-12-15 and recorded as version `0007`. `0006_organization_workspace.sql` was recovered from the production migration record on the same day (function bodies verified by checksum), so local and remote history match again. `0008_notes_blocks.sql` (more note blocks, nesting and icons) was applied the same day and recorded as `0008`. `0009_notes_history_comments_images.sql` (note history, comments and pictures) was applied on 2026-12-15 and recorded as `0009` (function bodies verified by checksum).

### `0010_leads.sql` (applied 2026-12-23)

`0010_leads.sql` creates the `leads` table: every contact from the website form, its campaign origin, a follow up status and an internal note (`/admin/leads`). It was applied to production on 2026-12-23 through the Supabase connector and recorded as version `0010` (the connector recorded a timestamp version, renamed to `0010` so local and remote history match). Checked afterwards: the table exists and is empty, row level security is on, `authenticated` can only select and update `status` and `note`, and there are no grants to `anon`.

Still to verify: `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set in the hosting environment of the website (the admin already uses both), and one test contact sent from the site appears in `/admin/leads`.

Access: active members read leads and may update only `status` and `note` (column grant); nobody but the service role inserts or deletes. The table stores no IP address or user agent.

### `0011_contact_rate_limit.sql` (PENDING: not applied)

`0011_contact_rate_limit.sql` creates the `contact_rate_limits` table and the `contact_rate_limit_hit` function: the counter behind the contact form rate limit (see "Límite de envíos" in the main `README.md`). **It has not been applied to production.** Until it is, the website's call to the function fails, the limit does nothing and the form works exactly as before; the server log shows `[rate-limit] not checked, submission allowed: status 404` on each submission.

To apply it, with explicit production deployment authorization:

1. `supabase migration list --linked` and confirm `0011` is the only pending version.
2. `supabase db push --linked --dry-run --skip-vault`, review that only `0011_contact_rate_limit.sql` would run, then `supabase db push --linked --skip-vault`. (Or apply the file's SQL through the Supabase connector and record it as version `0011`, as was done for `0010`.)
3. Check afterwards: row level security is on for `contact_rate_limits` and it has no policies; `anon` and `authenticated` have no privileges on the table and cannot execute the function (`select has_function_privilege('anon', 'public.contact_rate_limit_hit(text, integer, integer, integer, integer)', 'execute');` must be `false`, same for `authenticated`).
4. On the deployed website, send the form six times within ten minutes from one connection: the sixth must show the "too many submissions" message. Delete those test contacts from `leads` afterwards.
5. Record the date here and change this heading to "applied".

Nothing else has to be configured: the website already has `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. The `CONTACT_RATE_LIMIT_*` variables are optional.

Access: no policies and no grants for `anon` or `authenticated`; only the service role reads, writes or calls the function. The table stores no IP address: keys are `global` or `ip:` plus a keyed SHA-256 computed by the web server, and a check constraint rejects anything else. Rows older than two days are deleted by the function on every call. The SQL was run on a local PostgreSQL 16 with stand-in roles (limits, window expiry, clean up, 40 concurrent calls, refused access for `anon` and `authenticated`); it has not run on Supabase.

To undo it: `drop function public.contact_rate_limit_hit(text, integer, integer, integer, integer); drop table public.contact_rate_limits;`. The website then goes back to having no limit.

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
