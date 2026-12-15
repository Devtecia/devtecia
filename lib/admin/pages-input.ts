import { isUuid } from './task-input';

export const BLOCK_TYPES = {
  paragraph: 'Texto', heading1: 'Título', heading2: 'Subtítulo', bullet: 'Viñeta',
  checklist: 'Tarea', quote: 'Cita', divider: 'Separador',
} as const;
export type BlockType = keyof typeof BLOCK_TYPES;
export type PageBlock = { id: string; type: BlockType; text: string; checked?: boolean };

export const PAGE_SCOPES = { shared: 'Compartida', personal: 'Personal' } as const;
export type PageScope = keyof typeof PAGE_SCOPES;

export type PageSummary = {
  id: string; scope: PageScope; owner_id: string | null; parent_id: string | null;
  title: string; version: number; archived_at: string | null; updated_at: string;
};
export type OrganizationPage = PageSummary & { blocks: PageBlock[] };
export type PageNode = PageSummary & { children: PageNode[] };

// The same limits the database enforces in validate_organization_blocks and mutate_organization_page.
export const MAX_BLOCKS = 200;
export const MAX_BLOCK_TEXT = 10_000;
export const MAX_TITLE = 200;
const MAX_INPUT_BYTES = 95_000;

const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** Returns clean blocks (known keys only) or a message the person can act on. */
export function parseBlocks(raw: unknown): { ok: true; value: PageBlock[] } | { ok: false; message: string } {
  if (!Array.isArray(raw)) return { ok: false, message: 'No pudimos leer el contenido de la nota.' };
  if (raw.length > MAX_BLOCKS) return { ok: false, message: `Una nota admite hasta ${MAX_BLOCKS} bloques.` };
  const seen = new Set<string>();
  const value: PageBlock[] = [];
  for (const item of raw) {
    const block = object(item);
    if (!block || !isUuid(block.id) || typeof block.type !== 'string' || !Object.hasOwn(BLOCK_TYPES, block.type) || typeof block.text !== 'string') {
      return { ok: false, message: 'No pudimos leer el contenido de la nota.' };
    }
    const id = block.id.toLowerCase();
    if (seen.has(id)) return { ok: false, message: 'No pudimos leer el contenido de la nota.' };
    seen.add(id);
    const type = block.type as BlockType;
    if (block.text.length > MAX_BLOCK_TEXT) return { ok: false, message: `Cada bloque admite hasta ${MAX_BLOCK_TEXT} caracteres.` };
    if (type === 'checklist') value.push({ id, type, text: block.text, checked: block.checked === true });
    else value.push({ id, type, text: type === 'divider' ? '' : block.text });
  }
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_INPUT_BYTES) return { ok: false, message: 'La nota es demasiado larga. Divídela en subnotas.' };
  return { ok: true, value };
}

export function parseTitle(raw: unknown): { ok: true; value: string } | { ok: false; message: string } {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return value && value.length <= MAX_TITLE ? { ok: true, value } : { ok: false, message: `Escribe un título de máximo ${MAX_TITLE} caracteres.` };
}

export const isPageScope = (value: unknown): value is PageScope => typeof value === 'string' && Object.hasOwn(PAGE_SCOPES, value);

/** Maps the SQL error codes raised by mutate_organization_page to copy the person can act on. */
export function pageErrorMessage(code?: string): string {
  if (code === '40001') return 'Alguien más cambió esta nota mientras la editabas. Copia lo que escribiste y recarga para ver la versión actual.';
  if (code === 'P0002') return 'Esta nota ya no está disponible.';
  if (code === '42501') return 'No tienes permiso para esta acción.';
  if (code === '22023') return 'No pudimos guardar: revisa el título y el contenido.';
  return 'No pudimos guardar la nota. Intenta de nuevo.';
}

/** Nests pages under their parent. A page whose parent is not in the list becomes a root. */
export function buildPageTree(pages: PageSummary[]): PageNode[] {
  const nodes = new Map(pages.map(page => [page.id, { ...page, children: [] as PageNode[] }]));
  const roots: PageNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parent_id ? nodes.get(node.parent_id) : undefined;
    (parent && parent.id !== node.id ? parent.children : roots).push(node);
  }
  const sort = (list: PageNode[]) => {
    list.sort((a, b) => a.title.localeCompare(b.title, 'es') || a.id.localeCompare(b.id));
    list.forEach(node => sort(node.children));
  };
  sort(roots);
  return roots;
}

/** The chain from the top page down to the parent of the given page, for breadcrumbs. */
export function pageAncestors(pages: PageSummary[], id: string): PageSummary[] {
  const byId = new Map(pages.map(page => [page.id, page]));
  const chain: PageSummary[] = [];
  const seen = new Set([id]);
  for (let current = byId.get(id)?.parent_id; current && !seen.has(current); current = byId.get(current)?.parent_id) {
    const page = byId.get(current);
    if (!page) break;
    seen.add(current);
    chain.unshift(page);
  }
  return chain;
}

export type BlockGroup = { kind: 'block'; block: PageBlock } | { kind: 'bullets'; blocks: PageBlock[] } | { kind: 'checklist'; blocks: PageBlock[] };
/** Groups consecutive bullets and checklist items so they render as one list. */
export function groupBlocks(blocks: PageBlock[]): BlockGroup[] {
  const groups: BlockGroup[] = [];
  for (const block of blocks) {
    const kind = block.type === 'bullet' ? 'bullets' : block.type === 'checklist' ? 'checklist' : 'block';
    const last = groups.at(-1);
    if (kind === 'block') groups.push({ kind, block });
    else if (last && last.kind === kind) last.blocks.push(block);
    else groups.push({ kind, blocks: [block] });
  }
  return groups;
}

/** Ids of every page nested under the given one. */
export function descendantIds(pages: Pick<PageSummary, 'id' | 'parent_id'>[], id: string): Set<string> {
  const found = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const page of pages) {
      if (page.parent_id && !found.has(page.id) && page.id !== id && (page.parent_id === id || found.has(page.parent_id))) { found.add(page.id); grew = true; }
    }
  }
  return found;
}

export type MoveTarget = { id: string; title: string; depth: number };
/** Where a note can be moved: active notes of the same kind, except itself and what hangs from it. */
export function moveTargets(pages: PageSummary[], page: Pick<PageSummary, 'id' | 'scope'>): MoveTarget[] {
  const blocked = descendantIds(pages, page.id);
  const allowed = pages.filter(item => item.scope === page.scope && !item.archived_at && item.id !== page.id && !blocked.has(item.id));
  const flat: MoveTarget[] = [];
  const walk = (nodes: PageNode[], depth: number) => {
    for (const node of nodes) { flat.push({ id: node.id, title: node.title, depth }); if (depth < 32) walk(node.children, depth + 1); }
  };
  walk(buildPageTree(allowed), 0);
  return flat;
}

export type SearchHit = { id: string; title: string; scope: PageScope; snippet: string };
const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
const stripMarks = (value: string) => value.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1').replace(/(\*\*|~~|`)/g, '').replace(/\s+/g, ' ').trim();

/** Finds notes whose title or content has every word of the query. Title matches come first. */
export function searchNotes(pages: Pick<OrganizationPage, 'id' | 'title' | 'scope' | 'blocks'>[], query: string, limit = 20): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean).slice(0, 8);
  if (words.length === 0) return [];
  const hits: (SearchHit & { rank: number })[] = [];
  for (const page of pages) {
    const title = fold(page.title);
    const texts = (Array.isArray(page.blocks) ? page.blocks : []).map(block => typeof block?.text === 'string' ? block.text : '');
    const body = fold(texts.join('\n'));
    if (!words.every(word => title.includes(word) || body.includes(word))) continue;
    const inTitle = words.every(word => title.includes(word));
    const line = texts.find(text => words.some(word => fold(text).includes(word))) ?? texts.find(text => text.trim()) ?? '';
    const clean = stripMarks(line);
    // Only skip ahead when the match is far into the line, so short lines are shown whole.
    const found = fold(clean).indexOf(words.find(word => fold(clean).includes(word)) ?? '');
    const at = found > 80 ? found - 40 : 0;
    const snippet = (at > 0 ? '…' : '') + clean.slice(at, at + 120) + (clean.length > at + 120 ? '…' : '');
    hits.push({ id: page.id, title: page.title, scope: page.scope, snippet, rank: inTitle ? (title.startsWith(words[0]) ? 0 : 1) : 2 });
  }
  return hits.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title, 'es')).slice(0, limit).map(({ rank: _rank, ...hit }) => hit);
}
