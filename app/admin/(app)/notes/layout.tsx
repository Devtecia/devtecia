import { listPages } from '../../../../lib/admin/pages';
import { findNotes } from './actions';
import NotesNav from './notes-nav';

/** Keeps the tree of notes beside every notes screen. */
export default async function NotesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const pages = await listPages().catch(() => null);
  const active = (pages ?? []).filter(page => !page.archived_at)
    .map(({ id, title, icon, scope, parent_id }) => ({ id, title, icon, scope, parent_id }));
  return (
    <div className="notes-shell">
      <NotesNav pages={active} failed={pages === null} search={findNotes} />
      <div className="notes-main">{children}</div>
    </div>
  );
}
