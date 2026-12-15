# Admin staff directory and time off

## Objective
Manage the company's people inside the existing `/admin`: who is on the team, how much open work each person has, and who is away. No AI and no new dependencies.

## Problem and why
`/admin` already covers projects, kanban tasks, Marketing and login invitations, but "people" only existed as login accounts (`profiles`). There was no place for role, area, engagement type, people without a login (freelancers), workload per person or absences. The user first considered Notion and then chose to build it in this project (2026-12-15).

## Decisions
- New section **Personal** at `/admin/staff`, visible to every active member. `Usuarios` keeps managing logins only.
- `staff` is separate from `profiles`: a person can exist without a login, and deactivating a login does not end the engagement. Every new profile gets a staff row (trigger); an unlinked row with the same email is linked instead of duplicated. The trigger swallows its own errors so it can never block sign up.
- Contact details (phone, emergency contact, internal notes) live in `staff_private`, admin only by row level security. Members cannot read them, not even their own. No salary, ID numbers or contract documents are stored.
- Workload is derived, not stored: open tasks are unarchived tasks outside the last column of their board (the finished column). Overdue compares `due_date` with today in `America/Bogota`.
- Time off (`vacation`, `leave`, `other`) changes only through SQL functions: `request_time_off`, `decide_time_off`, `cancel_time_off`. The table has no write grants. Members request for themselves; admins register for anyone, approve, reject and cancel. Overlapping pending or approved dates are refused (`23P01`).
- A request and its note are visible to admins and the owner. The rest of the team sees approved absences through `team_time_off()`, which never returns the note.
- Staff writes use the signed in user's client (row level security enforces admin); the service role key is not used in this module.

## Scope
Done in this unit:
- Migration `0007_staff.sql` (numbered 0007 because production already records `0006 organization_workspace`, which is not in this repository's `main`): `staff`, `staff_private`, `time_off`, policies, trigger, backfill, four functions.
- `/admin/staff` directory with search, state filter, open and overdue task counts, and "away until" state.
- `/admin/staff/new` (admin) and `/admin/staff/[id]`: admin edit form with contact data; read only summary for members; assigned open tasks; the person's absences.
- `/admin/staff/time-off`: request form, upcoming team absences (60 days), requests with approve, reject and cancel.
- Sidebar entry; `a.button` color fix (link buttons rendered in browser blue).

Later: delete a person, onboarding and offboarding checklists, vacation balance, calendar view, notifications.

## Tasks
- [x] ST1 Migration with row level security and time off functions.
- [x] ST2 Validation, workload and date helpers with tests.
- [x] ST3 Directory, person page, form and time off screens.
- [x] ST4 Tests, typecheck, build, SQL behavior run and visual check.
- [x] ST5 Apply `0007` to production (2026-12-15, authorized by the user).
- [ ] ST6 Verify the pages with a real session after the code is deployed.

## Verification
- `npx tsx --test tests/*.test.ts` 198/198 (28 new in `tests/admin-staff.test.ts`); `node --test tests/contact.test.mjs` 19/19; `npx tsc --noEmit` exit 0; `npm run build` ok (four new dynamic routes); `git diff --check` clean.
- SQL behavior: `0001` + `0007` executed in PGlite with a stubbed `auth` schema (not real Supabase), 41 checks: backfill; new login gets a row; pre-registered person linked by email; members read the directory and cannot insert, update or delete; anon and inactive logins see nothing; contact data admin only; members request only for themselves; overlap, reversed range, unknown kind and ranges over a year refused; direct insert and update on `time_off` blocked; only admins decide; a decided request cannot be decided again; the team calendar returns approved rows without notes; owner withdraws pending only; admin cancels approved; removing a login keeps the person; a failing staff insert does not block the new login.
- Visual: presentational components rendered with `admin.css` and screenshotted at 1280 and 375 px; no horizontal page overflow.

## Production
Applied 2026-12-15 in one transaction and recorded as `0007 staff`. Checked afterwards: the five function bodies match this file (md5 of `prosrc`), row level security is on for the three tables, `anon` has no table or function access, `authenticated` has select only on `time_off`, and the backfill created 3 staff rows for 3 profiles.

## Not verified
- No authenticated browser session exercised the pages; the code is not deployed yet.
- Server actions are covered by source assertions and the SQL run, not by an end to end test.

## Rollback
Revert the commit. If `0007` was applied: drop trigger `staff_on_profile_created` on `public.profiles`, the four time off functions and `staff_from_profile()`, then tables `time_off`, `staff_private`, `staff`. Nothing else references them.

## Next step
Push this commit together with the missing `0006_organization_workspace.sql`, then sign in and check the directory, a person page and one time off request end to end.
