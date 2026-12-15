import type { PageNode, PageSummary } from '../../../../lib/admin/pages-input';
import { formatDay } from '../../../../lib/admin/staff-workload';
import type { PageActionState } from './actions';
import { PageArchiveButton } from './page-forms';

const MAX_DEPTH = 32;

function Branch({ nodes, depth }: { nodes: PageNode[]; depth: number }) {
  if (nodes.length === 0 || depth > MAX_DEPTH) return null;
  return (
    <ul className="page-tree">
      {nodes.map(node => (
        <li key={node.id}>
          <a href={`/admin/notes/${node.id}`}>{node.icon ? `${node.icon} ` : ''}{node.title}</a>
          <Branch nodes={node.children} depth={depth + 1} />
        </li>
      ))}
    </ul>
  );
}

export function PageTree({ nodes, empty }: { nodes: PageNode[]; empty: string }) {
  return nodes.length ? <Branch nodes={nodes} depth={1} /> : <p className="users-empty">{empty}</p>;
}

type ArchivedProps = {
  pages: PageSummary[];
  action: (state: PageActionState, formData: FormData) => Promise<PageActionState>;
};

export function ArchivedPages({ pages, action }: ArchivedProps) {
  if (pages.length === 0) return <p className="users-empty">No hay notas archivadas.</p>;
  return (
    <ul className="page-archived">
      {pages.map(page => (
        <li key={page.id}>
          <span>
            <a href={`/admin/notes/${page.id}`}>{page.icon ? `${page.icon} ` : ''}{page.title}</a>
            <small>{page.scope === 'personal' ? 'Personal' : 'Compartida'} · archivada el {formatDay(page.archived_at?.slice(0, 10))}</small>
          </span>
          <PageArchiveButton action={action} id={page.id} version={page.version} kind="restore" title={page.title} />
        </li>
      ))}
    </ul>
  );
}
