# Supabase

Database schema for the internal admin at `/admin` and for the contact form leads.

## Production status

Devtecia production (`izquyzflamarupavwrds`) has migrations `0001`–`0004` applied. Their CLI history was reconciled on 2026-10-12 after verifying the existing baseline and Marketing schema. Do not replay these files or reset production.

`0007_staff.sql` (staff directory and time off, `/admin/staff`) was applied on 2026-12-15 and recorded as version `0007`. `0006_organization_workspace.sql` was recovered from the production migration record on the same day (function bodies verified by checksum), so local and remote history match again. `0008_notes_blocks.sql` (more note blocks, nesting and icons) was applied the same day and recorded as `0008`. `0009_notes_history_comments_images.sql` (note history, comments and pictures) was applied on 2026-12-15 and recorded as `0009` (function bodies verified by checksum).

### `0010_leads.sql` (applied 2026-12-23)

`0010_leads.sql` creates the `leads` table: every contact from the website form, its campaign origin, a follow up status and an internal note (`/admin/leads`). It was applied to production on 2026-12-23 through the Supabase connector and recorded as version `0010` (the connector recorded a timestamp version, renamed to `0010` so local and remote history match). Checked afterwards: the table exists and is empty, row level security is on, `authenticated` can only select and update `status` and `note`, and there are no grants to `anon`.

Still to verify: `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set in the hosting environment of the website (the admin already uses both), and one test contact sent from the site appears in `/admin/leads`.

Access: active members read leads and may update only `status` and `note` (column grant); nobody but the service role inserts. Until `0012` is applied, nobody but the service role deletes either. The table stores no IP address or user agent.

### `0011_contact_rate_limit.sql` (applied 2026-12-24)

`0011_contact_rate_limit.sql` creates the `contact_rate_limits` table and the `contact_rate_limit_hit` function: the counter behind the contact form rate limit (see "Límite de envíos" in the main `README.md`). It was applied to production on 2026-12-24 (UTC) through the Supabase connector and recorded as version `0011`. Checked afterwards: six calls with a test key and a limit of five returned five `ok` and one `origin`; the test rows were removed; row level security is on; `anon` and `authenticated` can neither read the table nor execute the function.

Still to verify: the limit acting on the deployed website (the IP headers of the hosting and the 429 message in a browser).

### `0012_leads_delete.sql` (PENDING: not applied)

`0012_leads_delete.sql` lets an active **admin** delete a lead, so the team can honour a data erasure request from `/admin/leads/<id>` (see "Solicitudes de eliminación de datos" in the main `README.md`). It adds one row level security policy, `"Admins delete leads"` (`for delete to authenticated using (public.is_admin())`), and `grant delete on public.leads to authenticated`. It creates no table, column or function and changes no existing row. Members keep exactly what they had: read, and update `status` and `note`.

It has **not** been applied to production. It was tested only on a throwaway local PostgreSQL 16 cluster with stand-ins for the Supabase roles and `auth.uid()`.

Until it is applied: the "Eliminar contacto" button is visible to admins, but the database refuses the delete (`42501`, permission denied) and the panel shows "La base de datos no permitió eliminar el contacto". Nothing is deleted and nothing else breaks. A lead can still be removed by hand from the Supabase dashboard (service role).

To apply it, after explicit authorization:

1. `supabase migration list --linked` and `supabase db push --linked --dry-run --skip-vault`: the only pending migration must be `0012`.
2. Apply it (`supabase db push --linked --skip-vault`, or the SQL through the Supabase connector, then record it as version `0012`).
3. Check: `select policyname, cmd from pg_policies where tablename = 'leads';` lists `Admins delete leads` for `DELETE`; `select has_table_privilege('authenticated', 'public.leads', 'DELETE'), has_table_privilege('anon', 'public.leads', 'DELETE');` returns `true, false`.
4. In the panel: as a member, the section shows no button; as an admin, send a test contact from the site, delete it in `/admin/leads` and confirm the row is gone.
5. Move this section to "applied" with the date.

To undo: `drop policy "Admins delete leads" on public.leads; revoke delete on public.leads from authenticated;`.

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
