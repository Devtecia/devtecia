import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getVersion, listVersions, loadImages } from '../../../../../../lib/admin/note-extras';
import { getPage } from '../../../../../../lib/admin/pages';
import { formatMoment, imageIds } from '../../../../../../lib/admin/pages-input';
import { listStaff } from '../../../../../../lib/admin/staff';
import { isUuid } from '../../../../../../lib/admin/task-input';
import Topbar from '../../../topbar';
import { restoreVersion } from '../../actions';
import { PageContent } from '../page-content';
import { RestoreVersionButton } from './restore-button';

export const metadata: Metadata = { title: 'Historial' };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function NoteHistory({ params, searchParams }: Props) {
  const { id } = await params;
  const selected = (await searchParams).v;
  if (!isUuid(id) || (selected !== undefined && !isUuid(selected))) notFound();
  const [page, versions, staff] = await Promise.all([getPage(id), listVersions(id), listStaff().catch(() => [])]);
  if (!page || versions === null) notFound();

  const names = new Map(staff.flatMap(person => person.profile_id ? [[person.profile_id, person.name] as const] : []));
  const version = selected ? await getVersion(id, selected) : null;
  if (selected && !version) notFound();
  const images = version ? await loadImages(imageIds(version.blocks)) ?? {} : {};

  return (
    <>
      <Topbar crumbs={[{ label: 'Notas', href: '/admin/notes' }, { label: page.title, href: `/admin/notes/${page.id}` }, { label: 'Historial' }]} />
      <main className="page staff-page page-detail">
        <header className="page-head">
          <p className="micro-label">Historial</p>
          <h1>{page.icon ? `${page.icon} ` : ''}{page.title}</h1>
          <p>Cada versión es lo que decía la nota justo antes de un cambio. Se guardan las últimas 50, como mucho una cada diez minutos por persona.</p>
        </header>

        {versions.length === 0 ? <div className="board-start"><h2>Todavía no hay versiones</h2><p>Aparecen cuando alguien cambia el título o el contenido de la nota.</p></div> : (
          <section className="panel" aria-labelledby="versions-title">
            <div className="page-section-head"><h2 id="versions-title">Versiones</h2></div>
            <ul className="version-list">
              {versions.map(item => (
                <li key={item.id}>
                  <a href={`/admin/notes/${page.id}/history?v=${item.id}`} aria-current={item.id === selected ? 'true' : undefined}>
                    <strong>{formatMoment(item.created_at)}</strong>
                    <span>{item.icon ? `${item.icon} ` : ''}{item.title}</span>
                    <small>Cambiada por {names.get(item.replaced_by ?? '') ?? 'alguien que ya no está'}</small>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        {version ? (
          <article className="panel" aria-labelledby="version-title">
            <div className="page-section-head">
              <p className="field-hint">Así estaba el {formatMoment(version.created_at)}</p>
              {page.archived_at ? <p className="field-hint">Restaura la nota para poder recuperar una versión.</p>
                : <RestoreVersionButton action={restoreVersion} pageId={page.id} versionId={version.id} version={page.version} />}
            </div>
            <h2 id="version-title" className="page-read-title">{version.icon ? `${version.icon} ` : ''}{version.title}</h2>
            <PageContent blocks={version.blocks} images={images} />
          </article>
        ) : null}
      </main>
    </>
  );
}
