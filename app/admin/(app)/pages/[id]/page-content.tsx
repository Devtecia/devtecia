import { groupBlocks, type PageBlock, type PageSummary } from '../../../../../lib/admin/pages-input';

/** Read-only rendering of a page, used for archived pages. */
export function PageContent({ blocks }: { blocks: PageBlock[] }) {
  if (blocks.length === 0) return <p className="users-empty">Esta página está vacía.</p>;
  return (
    <div className="page-content">
      {groupBlocks(blocks).map(group => {
        if (group.kind === 'bullets') return <ul key={group.blocks[0].id}>{group.blocks.map(block => <li key={block.id}>{block.text}</li>)}</ul>;
        if (group.kind === 'checklist') {
          return (
            <ul key={group.blocks[0].id} className="page-checklist">
              {group.blocks.map(block => (
                <li key={block.id} data-checked={block.checked === true}>
                  <span aria-hidden="true">{block.checked ? '☑' : '☐'}</span>
                  <span className="visually-hidden">{block.checked ? 'Hecho:' : 'Pendiente:'}</span> {block.text}
                </li>
              ))}
            </ul>
          );
        }
        const { block } = group;
        if (block.type === 'heading1') return <h2 key={block.id}>{block.text}</h2>;
        if (block.type === 'heading2') return <h3 key={block.id}>{block.text}</h3>;
        if (block.type === 'quote') return <blockquote key={block.id}>{block.text}</blockquote>;
        if (block.type === 'divider') return <hr key={block.id} />;
        return <p key={block.id}>{block.text}</p>;
      })}
    </div>
  );
}

export function Subpages({ pages, parentId, canAdd }: { pages: PageSummary[]; parentId: string; canAdd: boolean }) {
  return (
    <section className="panel" aria-labelledby="subpages-title">
      <div className="page-section-head">
        <h2 id="subpages-title">Subpáginas</h2>
        {canAdd ? <a className="button button--small" href={`/admin/pages/new?parent=${parentId}`}>Nueva</a> : null}
      </div>
      {pages.length === 0 ? <p className="users-empty">Sin subpáginas.</p> : (
        <ul className="page-tree">{pages.map(page => <li key={page.id}><a href={`/admin/pages/${page.id}`}>{page.title}</a></li>)}</ul>
      )}
    </section>
  );
}
