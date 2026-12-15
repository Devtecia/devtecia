import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPage, listPages } from '../../../../../lib/admin/pages';
import { moveTargets, PAGE_SCOPES, pageAncestors } from '../../../../../lib/admin/pages-input';
import { formatDay } from '../../../../../lib/admin/staff-workload';
import { isUuid } from '../../../../../lib/admin/task-input';
import Topbar from '../../topbar';
import { changePageArchive, duplicatePage, savePage } from '../actions';
import { PageArchiveButton, PageDuplicateButton } from '../page-forms';
import { PageContent, Subpages } from './page-content';
import PageEditor from './page-editor';

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const page = isUuid(id) ? await getPage(id).catch(() => null) : null;
  return { title: page?.title ?? 'Notas' };
}

export default async function PageDetail({ params }: { params: Params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  // Row level security hides other people's personal pages, so they are simply not found.
  const [page, pages] = await Promise.all([getPage(id), listPages()]);
  if (!page) notFound();

  const archived = Boolean(page.archived_at);
  const children = pages.filter(item => item.parent_id === page.id && Boolean(item.archived_at) === archived)
    .sort((a, b) => a.title.localeCompare(b.title, 'es'));
  const crumbs = [
    { label: 'Notas', href: '/admin/notes' },
    ...pageAncestors(pages, page.id).map(item => ({ label: item.title, href: `/admin/notes/${item.id}` })),
    { label: page.title },
  ];

  return (
    <>
      <Topbar crumbs={crumbs} />
      <main className="page staff-page page-detail">
        <header className="page-meta">
          <p className="micro-label">{PAGE_SCOPES[page.scope]}{page.scope === 'personal' ? ' · solo la ves tú' : ''}</p>
          <div className="page-meta-row">
            <p className="field-hint">Última edición: {formatDay(page.updated_at.slice(0, 10))}</p>
            <div className="page-meta-actions">
              {archived ? null : <PageDuplicateButton action={duplicatePage} id={page.id} title={page.title} />}
              <PageArchiveButton action={changePageArchive} id={page.id} version={page.version} kind={archived ? 'restore' : 'archive'} title={page.title} />
            </div>
          </div>
        </header>

        {archived ? (
          <>
            <p className="form-message" role="status">Esta nota está archivada. Restáurala para editarla.</p>
            <article className="panel">
              <h1 className="page-read-title">{page.icon ? `${page.icon} ` : ''}{page.title}</h1>
              <PageContent blocks={page.blocks} />
            </article>
          </>
        ) : (
          <PageEditor page={{ id: page.id, version: page.version, parent_id: page.parent_id, title: page.title, icon: page.icon, blocks: page.blocks }} save={savePage} moveTargets={moveTargets(pages, page)} />
        )}

        <Subpages pages={children} parentId={page.id} canAdd={!archived} />
      </main>
    </>
  );
}
