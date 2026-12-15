import type { Metadata } from 'next';
import { listPages } from '../../../../lib/admin/pages';
import { buildPageTree } from '../../../../lib/admin/pages-input';
import Topbar from '../topbar';
import { changePageArchive } from './actions';
import { ArchivedPages, PageTree } from './page-tree';

export const metadata: Metadata = { title: 'Páginas' };

export default async function PagesIndex({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const archivedView = (await searchParams).vista === 'archivadas';

  let pages;
  try { pages = await listPages(); } catch { /* Show an actionable error below without breaking navigation. */ }
  const active = pages?.filter(page => !page.archived_at) ?? [];
  const archived = pages?.filter(page => page.archived_at) ?? [];

  return (
    <>
      <Topbar crumbs={archivedView ? [{ label: 'Páginas', href: '/admin/pages' }, { label: 'Archivadas' }] : [{ label: 'Páginas' }]} />
      <main className="page staff-page">
        <header className="directory-head">
          <div>
            <p className="micro-label">Equipo</p>
            <h1>{archivedView ? 'Páginas archivadas' : 'Páginas'}</h1>
            <p>{archivedView ? 'Restaura una página para volver a editarla. Sus subpáginas archivadas con ella vuelven también.' : 'Procesos, guías y notas del equipo, y un espacio personal que solo ves tú.'}</p>
          </div>
          <div className="staff-head-actions">
            {archivedView
              ? <a className="button" href="/admin/pages">Volver a páginas</a>
              : <><a className="button" href="/admin/pages?vista=archivadas">Archivadas{archived.length ? ` (${archived.length})` : ''}</a><a className="button button--primary" href="/admin/pages/new">Nueva página</a></>}
          </div>
        </header>
        {!pages ? (
          <div className="form-message form-message--error" role="alert">No pudimos cargar las páginas. <a href="/admin/pages">Volver a intentar</a></div>
        ) : archivedView ? (
          <section className="panel" aria-label="Páginas archivadas"><ArchivedPages pages={archived} action={changePageArchive} /></section>
        ) : (
          <div className="users-layout page-columns">
            <section className="panel" aria-labelledby="pages-shared-title">
              <div className="page-section-head">
                <h2 id="pages-shared-title">Compartidas</h2>
                <a className="button button--small" href="/admin/pages/new?scope=shared">Nueva</a>
              </div>
              <PageTree nodes={buildPageTree(active.filter(page => page.scope === 'shared'))} empty="Todavía no hay páginas compartidas." />
            </section>
            <section className="panel" aria-labelledby="pages-personal-title">
              <div className="page-section-head">
                <h2 id="pages-personal-title">Personales</h2>
                <a className="button button--small" href="/admin/pages/new?scope=personal">Nueva</a>
              </div>
              <PageTree nodes={buildPageTree(active.filter(page => page.scope === 'personal'))} empty="Aquí van tus notas. Nadie más las ve." />
            </section>
          </div>
        )}
      </main>
    </>
  );
}
