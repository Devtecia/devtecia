import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPage } from '../../../../../lib/admin/pages';
import { isUuid } from '../../../../../lib/admin/task-input';
import Topbar from '../../topbar';
import { createPage } from '../actions';
import { NewPageForm } from '../page-forms';

export const metadata: Metadata = { title: 'Nueva página' };

export default async function NewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  let parent;
  if (params.parent !== undefined) {
    if (!isUuid(params.parent)) notFound();
    const page = await getPage(params.parent);
    if (!page || page.archived_at) notFound();
    parent = { id: page.id, title: page.title, scope: page.scope };
  }

  return (
    <>
      <Topbar crumbs={[{ label: 'Páginas', href: '/admin/pages' }, ...(parent ? [{ label: parent.title, href: `/admin/pages/${parent.id}` }] : []), { label: parent ? 'Nueva subpágina' : 'Nueva página' }]} />
      <main className="page page--narrow">
        <header className="page-head">
          <p className="micro-label">Páginas</p>
          <h1>{parent ? 'Nueva subpágina' : 'Nueva página'}</h1>
        </header>
        <NewPageForm action={createPage} parent={parent} defaultScope={params.scope === 'personal' ? 'personal' : 'shared'} />
      </main>
    </>
  );
}
