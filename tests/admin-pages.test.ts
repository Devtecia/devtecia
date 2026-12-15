import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AdminSidebar from '../app/admin/(app)/admin-sidebar';
import { PageContent, Subpages } from '../app/admin/(app)/pages/[id]/page-content';
import PageEditor from '../app/admin/(app)/pages/[id]/page-editor';
import { NewPageForm, PageArchiveButton } from '../app/admin/(app)/pages/page-forms';
import { ArchivedPages, PageTree } from '../app/admin/(app)/pages/page-tree';
import {
  buildPageTree, groupBlocks, isPageScope, pageAncestors, pageErrorMessage, parseBlocks, parseTitle,
  type PageBlock, type PageSummary,
} from '../lib/admin/pages-input';

const sql = readFileSync(new URL('../supabase/migrations/0006_organization_workspace.sql', import.meta.url), 'utf8');
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const page = (n: number, overrides: Partial<PageSummary> = {}): PageSummary => ({
  id: id(n), scope: 'shared', owner_id: null, parent_id: null, title: `Página ${n}`, version: 1, archived_at: null, updated_at: '2026-12-15T10:00:00Z', ...overrides,
});
const block = (n: number, type: PageBlock['type'], text = '', extra: Partial<PageBlock> = {}): PageBlock => ({ id: id(n), type, text, ...extra });
const noop = async () => ({});

// --- Migration (recovered from production; bodies were compared by checksum there) ---

test('pages are readable by scope and writable only through the function', () => {
  assert.match(sql, /alter table public\.organization_pages enable row level security/);
  assert.match(sql, /using \(public\.is_active_member\(\) and \(scope = 'shared' or owner_id = auth\.uid\(\)\)\)/);
  assert.match(sql, /revoke all on public\.organization_pages from public, anon, authenticated/);
  assert.match(sql, /grant select on public\.organization_pages to authenticated/);
  assert.doesNotMatch(sql, /grant[^;]*(insert|update|delete)[^;]*on public\.organization_pages/);
  assert.match(sql, /revoke all on function public\.mutate_organization_page\(jsonb\) from public, anon/);
  assert.match(sql, /errcode = '40001'/);
});

// --- Input ---

test('accepts valid blocks and keeps only known fields', () => {
  const parsed = parseBlocks([
    { id: id(1).toUpperCase(), type: 'paragraph', text: 'Hola', extra: 'x', checked: true },
    { id: id(2), type: 'checklist', text: 'Enviar', checked: true },
    { id: id(3), type: 'checklist', text: 'Sin marca' },
    { id: id(4), type: 'divider', text: 'no debería quedar' },
  ]);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value, [
    { id: id(1), type: 'paragraph', text: 'Hola' },
    { id: id(2), type: 'checklist', text: 'Enviar', checked: true },
    { id: id(3), type: 'checklist', text: 'Sin marca', checked: false },
    { id: id(4), type: 'divider', text: '' },
  ]);
});

test('rejects blocks the database would refuse', () => {
  const bad: unknown[] = [
    'texto', null, [{ id: 'x', type: 'paragraph', text: '' }], [{ id: id(1), type: 'video', text: '' }],
    [{ id: id(1), type: 'paragraph', text: 5 }], [{ id: id(1), type: 'paragraph', text: '' }, { id: id(1), type: 'paragraph', text: '' }],
    [{ id: id(1), type: 'paragraph', text: 'x'.repeat(10_001) }], ['x'],
    Array.from({ length: 201 }, (_, n) => ({ id: id(n), type: 'paragraph', text: '' })),
    Array.from({ length: 12 }, (_, n) => ({ id: id(n), type: 'paragraph', text: 'ñ'.repeat(9_000) })),
  ];
  for (const value of bad) assert.equal(parseBlocks(value).ok, false);
  const long = parseBlocks([{ id: id(1), type: 'paragraph', text: 'x'.repeat(10_001) }]);
  assert.ok(!long.ok);
  assert.match(long.message, /10000 caracteres/);
});

test('validates titles and scopes', () => {
  assert.deepEqual(parseTitle('  Procesos  '), { ok: true, value: 'Procesos' });
  for (const value of ['', '   ', 'x'.repeat(201), null, 5]) assert.equal(parseTitle(value).ok, false);
  assert.equal(isPageScope('shared'), true);
  assert.equal(isPageScope('personal'), true);
  for (const value of ['public', '', null, 'toString']) assert.equal(isPageScope(value), false);
});

test('maps database codes to safe spanish copy', () => {
  assert.match(pageErrorMessage('40001'), /Alguien más cambió esta página/);
  assert.match(pageErrorMessage('P0002'), /ya no está disponible/);
  assert.match(pageErrorMessage('42501'), /permiso/);
  assert.match(pageErrorMessage('22023'), /revisa el título/);
  assert.match(pageErrorMessage(), /Intenta de nuevo/);
});

// --- Tree ---

test('nests pages under their parent and sorts by title', () => {
  const tree = buildPageTree([
    page(1, { title: 'Ventas' }), page(2, { title: 'Árbol', parent_id: id(1) }), page(3, { title: 'Bodega', parent_id: id(1) }),
    page(4, { title: 'Huérfana', parent_id: id(99) }), page(5, { title: 'Nieta', parent_id: id(3) }),
  ]);
  assert.deepEqual(tree.map(node => node.title), ['Huérfana', 'Ventas']);
  assert.deepEqual(tree[1].children.map(node => node.title), ['Árbol', 'Bodega']);
  assert.deepEqual(tree[1].children[1].children.map(node => node.title), ['Nieta']);
});

test('builds breadcrumbs and survives a broken parent chain', () => {
  const pages = [page(1), page(2, { parent_id: id(1) }), page(3, { parent_id: id(2) }), page(4, { parent_id: id(5) }), page(5, { parent_id: id(4) })];
  assert.deepEqual(pageAncestors(pages, id(3)).map(item => item.id), [id(1), id(2)]);
  assert.deepEqual(pageAncestors(pages, id(1)), []);
  assert.deepEqual(pageAncestors(pages, id(4)).map(item => item.id), [id(5)]);
  assert.deepEqual(pageAncestors(pages, id(42)), []);
});

test('groups consecutive list items', () => {
  const groups = groupBlocks([block(1, 'bullet', 'a'), block(2, 'bullet', 'b'), block(3, 'paragraph', 'c'), block(4, 'checklist', 'd', { checked: true }), block(5, 'bullet', 'e')]);
  assert.deepEqual(groups.map(group => group.kind === 'block' ? 'block' : `${group.kind}:${group.blocks.length}`), ['bullets:2', 'block', 'checklist:1', 'bullets:1']);
});

// --- Interface ---

test('everyone sees the pages entry in the sidebar', () => {
  const profile = { id: id(1), name: 'Ana', email: 'ana@devtecia.com', initials: 'A', color: '#B8F23D', role: 'member' as const, active: true };
  const html = renderToStaticMarkup(createElement(AdminSidebar, { profile, pathname: `/admin/pages/${id(3)}`, signOut: async () => {} }));
  assert.match(html, /href="\/admin\/pages"[^>]*aria-current="page"[\s\S]*Páginas/);
});

test('tree links to each page and explains when it is empty', () => {
  const html = renderToStaticMarkup(createElement(PageTree, { nodes: buildPageTree([page(1, { title: 'Guías' }), page(2, { title: 'Onboarding <b>', parent_id: id(1) })]), empty: 'Nada aún.' }));
  assert.match(html, new RegExp(`<a href="/admin/pages/${id(1)}">Guías</a><ul class="page-tree"><li><a href="/admin/pages/${id(2)}">Onboarding &lt;b&gt;</a>`));
  assert.match(renderToStaticMarkup(createElement(PageTree, { nodes: [], empty: 'Nada aún.' })), /Nada aún\./);
});

test('archived list offers restore with the stored version', () => {
  const html = renderToStaticMarkup(createElement(ArchivedPages, { pages: [page(1, { title: 'Vieja', version: 7, archived_at: '2026-12-01T12:00:00Z', scope: 'personal' })], action: noop }));
  assert.match(html, /Personal · archivada el 1 dic 2026/);
  assert.match(html, /name="version" value="7"/);
  assert.match(html, /name="kind" value="restore"/);
  assert.match(html, /aria-label="Restaurar Vieja"/);
  assert.match(renderToStaticMarkup(createElement(ArchivedPages, { pages: [], action: noop })), /No hay páginas archivadas/);
});

test('new page form asks who sees it, and subpages inherit the scope', () => {
  const root = renderToStaticMarkup(createElement(NewPageForm, { action: noop, defaultScope: 'personal' }));
  assert.match(root, /<label for="page-title">Título<\/label>/);
  assert.match(root, /<input type="radio"[^>]*checked=""[^>]*value="personal"|<input type="radio"[^>]*value="personal"[^>]*checked=""/);
  assert.doesNotMatch(root, /<input type="radio"[^>]*checked=""[^>]*value="shared"|<input type="radio"[^>]*value="shared"[^>]*checked=""/);
  assert.doesNotMatch(root, /name="parentId"/);
  const child = renderToStaticMarkup(createElement(NewPageForm, { action: noop, parent: { id: id(1), title: 'Guías', scope: 'shared' } }));
  assert.match(child, new RegExp(`type="hidden" name="parentId" value="${id(1)}"`));
  assert.match(child, /type="hidden" name="scope" value="shared"/);
  assert.doesNotMatch(child, /type="radio"/);
});

test('archive button names the page it acts on', () => {
  const html = renderToStaticMarkup(createElement(PageArchiveButton, { action: noop, id: id(1), version: 3, kind: 'archive', title: 'Guías' }));
  assert.match(html, /aria-label="Archivar Guías"/);
  assert.match(html, /button--danger/);
});

test('editor labels every control and starts with nothing to save', () => {
  const blocks = [block(1, 'heading1', 'Proceso'), block(2, 'checklist', 'Enviar factura', { checked: true }), block(3, 'divider'), block(4, 'paragraph', 'línea 1\nlínea 2')];
  const html = renderToStaticMarkup(createElement(PageEditor, { page: { id: id(9), version: 2, parent_id: null, title: 'Cobros', blocks }, save: async () => ({ ok: true as const }) }));
  assert.match(html, /<label for="page-editor-title" class="visually-hidden">Título de la página<\/label>/);
  assert.match(html, /value="Cobros"/);
  assert.match(html, /aria-label="Título, bloque 1"/);
  assert.match(html, /type="checkbox"[^>]*checked=""[^>]*aria-label="Marcar como hecho, bloque 2"|aria-label="Marcar como hecho, bloque 2"[^>]*checked=""/);
  assert.match(html, /<hr aria-label="Separador, bloque 3"\/>/);
  assert.match(html, /rows="2"[^>]*aria-label="Texto, bloque 4"|aria-label="Texto, bloque 4"[^>]*rows="2"/);
  assert.match(html, /aria-label="Subir bloque 1"|disabled=""[^>]*aria-label="Subir bloque 1"/);
  assert.equal(html.match(/aria-label="Eliminar bloque \d"/g)?.length, 4);
  assert.match(html, /<button class="button button--primary" type="submit" disabled=""/);
  assert.match(renderToStaticMarkup(createElement(PageEditor, { page: { id: id(9), version: 1, parent_id: null, title: 'Nueva', blocks: [] }, save: async () => ({ ok: true as const }) })), /Esta página está vacía/);
});

test('read view renders real structure and escapes content', () => {
  const html = renderToStaticMarkup(createElement(PageContent, { blocks: [
    block(1, 'heading1', 'Proceso'), block(2, 'bullet', 'uno'), block(3, 'bullet', 'dos'), block(4, 'checklist', 'hecho', { checked: true }),
    block(5, 'quote', '<script>alert(1)</script>'), block(6, 'divider'), block(7, 'heading2', 'Detalle'), block(8, 'paragraph', 'fin'),
  ] }));
  assert.match(html, /<h2>Proceso<\/h2><ul><li>uno<\/li><li>dos<\/li><\/ul>/);
  assert.match(html, /data-checked="true"[\s\S]*Hecho:[\s\S]*hecho/);
  assert.match(html, /<blockquote>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/blockquote><hr\/><h3>Detalle<\/h3><p>fin<\/p>/);
  assert.match(renderToStaticMarkup(createElement(PageContent, { blocks: [] })), /Esta página está vacía/);
});

test('subpages can be added only while the page is active', () => {
  const pages = [page(2, { title: 'Hija' })];
  assert.match(renderToStaticMarkup(createElement(Subpages, { pages, parentId: id(1), canAdd: true })), new RegExp(`href="/admin/pages/new\\?parent=${id(1)}"`));
  const archived = renderToStaticMarkup(createElement(Subpages, { pages: [], parentId: id(1), canAdd: false }));
  assert.doesNotMatch(archived, /pages\/new/);
  assert.match(archived, /Sin subpáginas/);
});

// --- Server (source assertions: these need a live session to run) ---

test('every write goes through the database function with the user session', () => {
  const actions = source('../app/admin/(app)/pages/actions.ts');
  assert.equal(actions.match(/rpc\('mutate_organization_page'/g)?.length, 3);
  assert.doesNotMatch(actions, /from\('organization_pages'\)/);
  assert.doesNotMatch(actions, /createAdminClient|SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(actions, /parseBlocks\(input\.blocks\)/);
  assert.match(actions, /conflict: error\.code === '40001'/);
  assert.equal(actions.match(/session\.status !== 'active'\) redirect\('\/admin\/login'\)/g)?.length, 3);
});

test('page routes validate ids and rely on row level security for privacy', () => {
  const detail = source('../app/admin/(app)/pages/[id]/page.tsx');
  assert.match(detail, /if \(!isUuid\(id\)\) notFound\(\)/);
  assert.match(detail, /if \(!page\) notFound\(\)/);
  const data = source('../lib/admin/pages.ts');
  assert.match(data, /import 'server-only'/);
  assert.doesNotMatch(data, /createAdminClient/);
  assert.match(source('../app/admin/(app)/pages/new/page.tsx'), /if \(!page \|\| page\.archived_at\) notFound\(\)/);
});
