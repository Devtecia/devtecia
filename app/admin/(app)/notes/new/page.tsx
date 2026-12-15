import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPage } from '../../../../../lib/admin/pages';
import { isUuid } from '../../../../../lib/admin/task-input';
import Topbar from '../../topbar';
import { createPage } from '../actions';
import { NewPageForm } from '../page-forms';

export const metadata: Metadata = { title: 'Nueva nota' };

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
      <Topbar crumbs={[{ label: 'Notas', href: '/admin/notes' }, ...(parent ? [{ label: parent.title, href: `/admin/notes/${parent.id}` }] : []), { label: parent ? 'Nueva subnota' : 'Nueva nota' }]} />
      <main className="page page--narrow">
        <header className="page-head">
          <p className="micro-label">Notas</p>
          <h1>{parent ? 'Nueva subnota' : 'Nueva nota'}</h1>
        </header>
        <NewPageForm action={createPage} parent={parent} defaultScope={params.scope === 'personal' ? 'personal' : 'shared'} />
      </main>
    </>
  );
}
