import type { ReactNode } from 'react';
import { isInternalHref, parseInline, type InlineNode } from '../../../../lib/admin/inline-markdown';

function render(nodes: InlineNode[], focusable: boolean, prefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${prefix}${index}`;
    if (node.kind === 'text') return node.text;
    if (node.kind === 'code') return <code key={key}>{node.text}</code>;
    const children = render(node.children, focusable, `${key}-`);
    if (node.kind === 'link') {
      // Links to other notes and to people stay in this tab; everything else opens outside.
      return isInternalHref(node.href)
        ? <a key={key} className="page-mention" href={node.href} tabIndex={focusable ? undefined : -1}>{children}</a>
        : <a key={key} href={node.href} target="_blank" rel="noopener noreferrer" tabIndex={focusable ? undefined : -1}>{children}</a>;
    }
    if (node.kind === 'bold') return <strong key={key}>{children}</strong>;
    if (node.kind === 'italic') return <em key={key}>{children}</em>;
    return <s key={key}>{children}</s>;
  });
}

/** Renders a block's markdown text. `focusable={false}` keeps links out of the tab order (editor preview). */
export function InlineText({ text, focusable = true }: { text: string; focusable?: boolean }) {
  return <>{render(parseInline(text), focusable, 'n')}</>;
}
