# Admin notes (internal pages)

## Objective
Give the team a Notion-like space inside `/admin`: shared pages everyone edits and personal pages only the owner sees. No AI and no new dependencies.

## Context
Production already had migration `0006 organization_workspace` (table `organization_pages`, functions `validate_organization_blocks` and `mutate_organization_page`) and three pages last edited on 2026-10-14, but neither the migration file nor any interface was in this repository. The original code could not be located (not on GitHub, not in the local clone, no reachable session), so on 2026-12-15:
- `0006_organization_workspace.sql` was recovered from `supabase_migrations.schema_migrations`. Both function bodies match production by md5 of `prosrc`. Statement text is identical; only blank lines between statements differ.
- The interface was rebuilt against that existing database contract. Nothing in the database changed.

## Decisions
- Section **Notas** at `/admin/notes`, visible to every active member. It was first published as "Páginas" at `/admin/pages` and renamed the same day at the user's request; the old path redirects. Code and database keep the name `pages`.
- Every write calls `mutate_organization_page` with the signed in user's client. The table has no write grants, and row level security hides other people's personal pages, so those routes return not found.
- Saving sends the stored `version`; a concurrent edit returns `40001` and the editor asks the person to copy their text and reload. Nothing is overwritten silently.
- The editor works like a document, not a form (changed 2026-12-15 after the first version, with a type selector and buttons on every block, was rejected as unintuitive): type directly, Enter makes the next line, Backspace at the start drops the format and then joins with the line above, `/` opens the block menu, and `# `, `## `, `- `, `[] `, `> `, `---` format the line. A handle beside each block offers convert, move and delete; Alt+Shift+arrows move a block.
- Changes save automatically after a short pause (Ctrl+S saves now). The editor keeps its own copy of the stored version and only advances it with its own saves, so a refresh of the route can never hide a conflict.
- Inline formatting is plain markdown stored in the block text (no schema change): `**bold**`, `*italic*`, `~~strike~~`, `` `code` `` and `[label](url)`. A block shows the markdown while it has focus and the formatted text otherwise. Ctrl+B, Ctrl+I, Ctrl+E and Ctrl+K wrap the selection. Only `http`, `https` and `mailto` links become links.
- Closer to Notion without touching the database (2026-12-15): pasting several lines makes one block per line and reads markdown prefixes; blocks drag by their handle; Ctrl+Z and Ctrl+Y cover structure as well as typing (a burst of typing is one step); selecting text shows a format bar; the tree of notes stays beside every notes screen with branches that remember being open; Ctrl+K searches titles and content; a note can be moved into another and duplicated.
- Ctrl+K makes a link only when text is selected, otherwise it opens the search.
- Moving goes through the editor's own save (the parent is part of what it stores), so it shares the version guard with the content. Duplicating copies the stored note without its subnotes.
- Search loads the notes the person may see (row level security) and filters them on the server; fine for hundreds of notes, not for many thousands.
- Blocks: text, heading, subheading, bullet, checklist, quote, divider. The server action re-validates with the same limits as the database (200 blocks, 10,000 characters each).
- Archive takes the page and its subpages; restore brings back what was archived together. There is no permanent delete.

## Scope
- `/admin/notes`: shared and personal trees, archived view with restore.
- `/admin/notes/new`: new page or subpage (a subpage inherits the scope).
- `/admin/notes/[id]`: block editor, subpages, archive; archived pages are read only.

Later (needs a migration): numbered list, toggle, callout, code block, third level heading, indentation, emoji icon. Later still: images, links between notes, comments, history, formatting that stays rendered while typing.

## Verification
- `npx tsx --test tests/*.test.ts` all passing (`tests/admin-pages.test.ts` covers this unit); `npx tsc --noEmit` exit 0; `npm run build` ok.
- The recovered migration ran in PGlite with `0001` and `0007`: create, update, stale version (`40001`), someone else's personal page (`P0002`), invalid block and parent cycle (`22023`), archive with subpages, restore, and a direct table update (`42501`).
- Visual: index and editor rendered with `admin.css` at 1280 and 375 px, no horizontal overflow.

## Not verified
- No authenticated browser session exercised the pages against production.
- The editor was driven with a real keyboard in Chrome (46 checks: shortcuts, slash menu, split, join, move, menus, autosave, failure, conflict; 21 more for inline markdown and its shortcuts; 42 more for paste, undo, drag, format bar, search, tree and move), but bundled on its own with a stub save, not inside the deployed app. Firefox and Safari were not tried.

## Rollback
Revert the commit. The database is untouched by this unit.
