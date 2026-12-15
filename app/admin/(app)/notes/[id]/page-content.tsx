import type { CSSProperties } from 'react';
import { numberBlocks } from '../../../../../lib/admin/page-editing';
import type { PageBlock, PageSummary } from '../../../../../lib/admin/pages-input';
import { InlineText } from '../inline-text';

const HEADINGS = { heading1: 'h2', heading2: 'h3', heading3: 'h4' } as const;

/** Read-only rendering of a note, used for archived notes. Toggles are shown open. */
export function PageContent({ blocks, images = {} }: { blocks: PageBlock[]; images?: Record<string, { url: string; width: number; height: number }> }) {
  if (blocks.length === 0) return <p className="users-empty">Esta nota está vacía.</p>;
  const numbers = numberBlocks(blocks);
  return (
    <div className="page-content">
      {blocks.map(block => {
        const style = block.indent ? { '--indent': block.indent } as CSSProperties : undefined;
        const props = { className: `page-read page-read--${block.type}`, style };
        const key = block.id;
        const text = <InlineText text={block.text} />;
        if (block.type === 'divider') return <hr key={key} {...props} />;
        if (block.type === 'image') {
          const picture = block.image ? images[block.image] : undefined;
          return (
            <figure key={key} {...props}>
              {picture
                ? <img src={picture.url} width={picture.width} height={picture.height} alt={block.text || 'Imagen de la nota'} loading="lazy" decoding="async" />
                : <p className="page-block-image--missing">Esta imagen no está disponible.</p>}
              {block.text ? <figcaption>{text}</figcaption> : null}
            </figure>
          );
        }
        if (block.type === 'code') return <pre key={key} {...props}><code>{block.text}</code></pre>;
        if (block.type === 'quote') return <blockquote key={key} {...props}>{text}</blockquote>;
        if (block.type === 'heading1' || block.type === 'heading2' || block.type === 'heading3') {
          const Heading = HEADINGS[block.type];
          return <Heading key={key} {...props}>{text}</Heading>;
        }
        if (block.type === 'checklist') {
          return (
            <p key={key} {...props} data-checked={block.checked === true}>
              <span className="page-read-mark" aria-hidden="true">{block.checked ? '☑' : '☐'}</span>
              <span className="visually-hidden">{block.checked ? 'Hecho:' : 'Pendiente:'}</span> <span>{text}</span>
            </p>
          );
        }
        const mark = block.type === 'bullet' ? '•' : block.type === 'numbered' ? `${numbers.get(block.id)}.` : block.type === 'toggle' ? '▾' : block.type === 'callout' ? '💡' : null;
        return <p key={key} {...props}>{mark ? <span className="page-read-mark" aria-hidden={block.type !== 'numbered' || undefined}>{mark}</span> : null}{mark ? ' ' : null}<span>{text}</span></p>;
      })}
    </div>
  );
}

export function Subpages({ pages, parentId, canAdd }: { pages: PageSummary[]; parentId: string; canAdd: boolean }) {
  return (
    <section className="panel" aria-labelledby="subpages-title">
      <div className="page-section-head">
        <h2 id="subpages-title">Subnotas</h2>
        {canAdd ? <a className="button button--small" href={`/admin/notes/new?parent=${parentId}`}>Nueva</a> : null}
      </div>
      {pages.length === 0 ? <p className="users-empty">Sin subnotas.</p> : (
        <ul className="page-tree">{pages.map(page => <li key={page.id}><a href={`/admin/notes/${page.id}`}>{page.icon ? `${page.icon} ` : ''}{page.title}</a></li>)}</ul>
      )}
    </section>
  );
}

export function Backlinks({ pages }: { pages: Pick<PageSummary, 'id' | 'title' | 'icon' | 'scope'>[] }) {
  if (pages.length === 0) return null;
  return (
    <section className="panel" aria-labelledby="backlinks-title">
      <div className="page-section-head"><h2 id="backlinks-title">Enlazada desde</h2></div>
      <ul className="page-tree">{pages.map(page => <li key={page.id}><a href={`/admin/notes/${page.id}`}>{page.icon ? `${page.icon} ` : ''}{page.title}</a></li>)}</ul>
    </section>
  );
}
