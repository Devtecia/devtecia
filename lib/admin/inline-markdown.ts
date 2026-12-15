// Inline formatting stored as plain markdown inside a block's text:
// **bold**, *italic* or _italic_, ~~strike~~, `code` and [label](https://link).

export type InlineNode =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold' | 'italic' | 'strike'; children: InlineNode[] }
  | { kind: 'link'; href: string; children: InlineNode[] };

const TOKEN = new RegExp([
  '`([^`\\n]+)`',                                        // 1 code
  '\\[([^\\]\\n]+)\\]\\(([^)\\s]+)\\)',                  // 2 label, 3 url
  '\\*\\*(?=\\S)([\\s\\S]+?)(?<=\\S)\\*\\*(?!\\*)',             // 4 bold
  '~~(?=\\S)([\\s\\S]+?)(?<=\\S)~~',                     // 5 strike
  '\\*(?=\\S)([^*\\n]+?)(?<=\\S)\\*',                    // 6 italic with asterisks
  '(?<![\\p{L}\\p{N}_])_(?=\\S)([^_\\n]+?)(?<=\\S)_(?![\\p{L}\\p{N}_])', // 7 italic with underscores
].join('|'), 'gu');

/** Only links a person can safely follow become links; anything else stays as written. */
const INTERNAL = /^\/admin\/(notes|staff)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** True for a link to another note or to a person inside this panel. */
export const isInternalHref = (href: string): boolean => INTERNAL.test(href);

export function safeHref(raw: string): string | null {
  if (INTERNAL.test(raw)) return raw;
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(raw)) return raw;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export function parseInline(text: string, depth = 0): InlineNode[] {
  const nodes: InlineNode[] = [];
  const push = (value: string) => {
    if (!value) return;
    const last = nodes.at(-1);
    if (last?.kind === 'text') last.text += value; else nodes.push({ kind: 'text', text: value });
  };
  if (depth > 4) { push(text); return nodes; }
  let cursor = 0;
  for (const match of text.matchAll(TOKEN)) {
    const [whole, code, label, url, bold, strike, star, underscore] = match;
    push(text.slice(cursor, match.index));
    cursor = match.index + whole.length;
    if (code !== undefined) nodes.push({ kind: 'code', text: code });
    else if (label !== undefined) {
      const href = safeHref(url);
      if (href) nodes.push({ kind: 'link', href, children: parseInline(label, depth + 1) }); else push(whole);
    }
    else if (bold !== undefined) nodes.push({ kind: 'bold', children: parseInline(bold, depth + 1) });
    else if (strike !== undefined) nodes.push({ kind: 'strike', children: parseInline(strike, depth + 1) });
    else nodes.push({ kind: 'italic', children: parseInline(star ?? underscore, depth + 1) });
  }
  push(text.slice(cursor));
  return nodes;
}

export const hasInlineFormat = (text: string): boolean => parseInline(text).some(node => node.kind !== 'text');
