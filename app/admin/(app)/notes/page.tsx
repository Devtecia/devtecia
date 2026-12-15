import type { Metadata } from 'next';
import { listPages } from '../../../../lib/admin/pages';
import { formatDay } from '../../../../lib/admin/staff-workload';
import Topbar from '../topbar';
import { changePageArchive } from './actions';
import { ArchivedPages } from './page-tree';

export const metadata: Metadata = { title: 'Notas' };

export default async function PagesIndex({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const archivedView = (await searchParams).vista === 'archivadas';

  let pages;
  try { pages = await listPages(); } catch { /* Show an actionable error below without breaking navigation. */ }
  const active = pages?.filter(page => !page.archived_at) ?? [];
  const archived = pages?.filter(page => page.archived_at) ?? [];

  return (
    <>
      <Topbar crumbs={archivedView ? [{ label: 'Notas', href: '/admin/notes' }, { label: 'Archivadas' }] : [{ label: 'Notas' }]} />
      <main className="page staff-page">
        <header className="directory-head">
          <div>
            <p className="micro-label">Equipo</p>
            <h1>{archivedView ? 'Notas archivadas' : 'Notas'}</h1>
            <p>{archivedView ? 'Restaura una nota para volver a editarla. Sus subnotas archivadas con ella vuelven también.' : 'Procesos, guías y notas del equipo, y un espacio personal que solo ves tú. El árbol completo está a la izquierda.'}</p>
          </div>
          <div className="staff-head-actions">
            {archivedView
              ? <a className="button" href="/admin/notes">Volver a notas</a>
              : <><a className="button" href="/admin/notes?vista=archivadas">Archivadas{archived.length ? ` (${archived.length})` : ''}</a><a className="button button--primary" href="/admin/notes/new">Nueva nota</a></>}
          </div>
        </header>
        {!pages ? (
          <div className="form-message form-message--error" role="alert">No pudimos cargar las notas. <a href="/admin/notes">Volver a intentar</a></div>
        ) : archivedView ? (
          <section className="panel" aria-label="Notas archivadas"><ArchivedPages pages={archived} action={changePageArchive} /></section>
        ) : (
          <section className="panel" aria-labelledby="notes-recent-title">
            <div className="page-section-head"><h2 id="notes-recent-title">Editadas hace poco</h2></div>
            {active.length === 0 ? <p className="users-empty">Todavía no hay notas. Crea la primera.</p> : (
              <ul className="page-archived">
                {[...active].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 10).map(page => (
                  <li key={page.id}>
                    <span>
                      <a href={`/admin/notes/${page.id}`}>{page.icon ? `${page.icon} ` : ''}{page.title}</a>
                      <small>{page.scope === 'personal' ? 'Personal' : 'Compartida'} · {formatDay(page.updated_at.slice(0, 10))}</small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>
    </>
  );
}
