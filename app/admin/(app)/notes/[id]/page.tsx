import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { listComments, listVersions, loadImages } from '../../../../../lib/admin/note-extras';
import { getPage, listPages, listPagesForSearch } from '../../../../../lib/admin/pages';
import { findBacklinks, imageIds, moveTargets, PAGE_SCOPES, pageAncestors, type MentionTarget } from '../../../../../lib/admin/pages-input';
import { getAdminSession } from '../../../../../lib/admin/session';
import { listStaff } from '../../../../../lib/admin/staff';
import { formatDay } from '../../../../../lib/admin/staff-workload';
import { isUuid } from '../../../../../lib/admin/task-input';
import Topbar from '../../topbar';
import { addComment, addNoteImage, changeComment, changePageArchive, duplicatePage, savePage } from '../actions';
import { PageArchiveButton, PageDuplicateButton } from '../page-forms';
import Comments from './comments';
import { Backlinks, PageContent, Subpages } from './page-content';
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
  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');
  const [page, pages] = await Promise.all([getPage(id), listPages()]);
  if (!page) notFound();

  // Each extra is optional: when it cannot be read the note still opens without that section.
  const [staff, linked, comments, versions, images] = await Promise.all([
    listStaff().catch(() => []),
    listPagesForSearch().then(all => findBacklinks(all, page.id)).catch(() => []),
    listComments(page.id),
    listVersions(page.id),
    loadImages(imageIds(page.blocks)),
  ]);
  const names = new Map(staff.flatMap(person => person.profile_id ? [[person.profile_id, person.name] as const] : []));
  // A shared note may only point at shared notes, so the title of a personal one is never shown to others.
  const mentionTargets: MentionTarget[] = [
    ...pages.filter(item => !item.archived_at && item.id !== page.id && (page.scope === 'personal' || item.scope === 'shared'))
      .map(item => ({ kind: 'note' as const, id: item.id, label: item.title, icon: item.icon, detail: PAGE_SCOPES[item.scope] })),
    ...staff.filter(person => person.active).map(person => ({ kind: 'person' as const, id: person.id, label: person.name, detail: person.job_title || undefined })),
  ];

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
              {versions?.length ? <a className="button button--small" href={`/admin/notes/${page.id}/history`}>Historial</a> : null}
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
              <PageContent blocks={page.blocks} images={images ?? {}} />
            </article>
          </>
        ) : (
          <PageEditor page={{ id: page.id, version: page.version, parent_id: page.parent_id, title: page.title, icon: page.icon, blocks: page.blocks }} save={savePage} moveTargets={moveTargets(pages, page)}
            mentionTargets={mentionTargets} images={images ?? {}} uploadImage={images === null ? undefined : addNoteImage} />
        )}

        <Subpages pages={children} parentId={page.id} canAdd={!archived} />
        <Backlinks pages={linked} />
        {comments === null ? null : (
          <Comments pageId={page.id} isAdmin={session.profile.role === 'admin'} add={addComment} change={changeComment}
            comments={comments.map(comment => ({
              id: comment.id, body: comment.body, created_at: comment.created_at, resolved: Boolean(comment.resolved_at),
              mine: comment.author_id === session.profile.id, author: names.get(comment.author_id ?? '') ?? 'Alguien que ya no está',
            }))} />
        )}
      </main>
    </>
  );
}
