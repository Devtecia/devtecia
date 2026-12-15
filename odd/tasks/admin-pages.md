# Admin pages (internal notes)

## Objective
Give the team a Notion-like space inside `/admin`: shared pages everyone edits and personal pages only the owner sees. No AI and no new dependencies.

## Context
Production already had migration `0006 organization_workspace` (table `organization_pages`, functions `validate_organization_blocks` and `mutate_organization_page`) and three pages last edited on 2026-10-14, but neither the migration file nor any interface was in this repository. The original code could not be located (not on GitHub, not in the local clone, no reachable session), so on 2026-12-15:
- `0006_organization_workspace.sql` was recovered from `supabase_migrations.schema_migrations`. Both function bodies match production by md5 of `prosrc`. Statement text is identical; only blank lines between statements differ.
- The interface was rebuilt against that existing database contract. Nothing in the database changed.

## Decisions
- Section **Páginas** at `/admin/pages`, visible to every active member.
- Every write calls `mutate_organization_page` with the signed in user's client. The table has no write grants, and row level security hides other people's personal pages, so those routes return not found.
- Saving sends the stored `version`; a concurrent edit returns `40001` and the editor asks the person to copy their text and reload. Nothing is overwritten silently.
- Blocks: text, heading, subheading, bullet, checklist, quote, divider. The server action re-validates with the same limits as the database (200 blocks, 10,000 characters each).
- Archive takes the page and its subpages; restore brings back what was archived together. There is no permanent delete.
- Moving a page to another parent is not offered yet: saves keep the current parent.

## Scope
- `/admin/pages`: shared and personal trees, archived view with restore.
- `/admin/pages/new`: new page or subpage (a subpage inherits the scope).
- `/admin/pages/[id]`: block editor, subpages, archive; archived pages are read only.

Later: move pages, search, links between pages and to tasks, autosave.

## Verification
- `npx tsx --test tests/*.test.ts` 216/216 (18 new in `tests/admin-pages.test.ts`); `npx tsc --noEmit` exit 0; `npm run build` ok.
- The recovered migration ran in PGlite with `0001` and `0007`: create, update, stale version (`40001`), someone else's personal page (`P0002`), invalid block and parent cycle (`22023`), archive with subpages, restore, and a direct table update (`42501`).
- Visual: index and editor rendered with `admin.css` at 1280 and 375 px, no horizontal overflow.

## Not verified
- No authenticated browser session exercised the pages. The editor's client behavior (add, reorder, Enter to continue a list, unsaved changes warning) was not run in a browser.

## Rollback
Revert the commit. The database is untouched by this unit.
