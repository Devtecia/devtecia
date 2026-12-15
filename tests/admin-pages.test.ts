import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AdminSidebar from '../app/admin/(app)/admin-sidebar';
import { PageContent, Subpages } from '../app/admin/(app)/notes/[id]/page-content';
import PageEditor from '../app/admin/(app)/notes/[id]/page-editor';
import { NewPageForm, PageArchiveButton } from '../app/admin/(app)/notes/page-forms';
import { ArchivedPages, PageTree } from '../app/admin/(app)/notes/page-tree';
import { InlineText } from '../app/admin/(app)/notes/inline-text';
import { hasInlineFormat, parseInline, safeHref } from '../lib/admin/inline-markdown';
import {
  blocksToSave, changeText, ensureContent, formatSelection, joinWithPrevious, matchShortcut, moveBlock, removeBlock, setBlockType, slashOptions, slashQuery, splitBlock,
} from '../lib/admin/page-editing';
import {
  buildPageTree, groupBlocks, isPageScope, pageAncestors, pageErrorMessage, parseBlocks, parseTitle,
  type PageBlock, type PageSummary,
} from '../lib/admin/pages-input';

const sql = readFileSync(new URL('../supabase/migrations/0006_organization_workspace.sql', import.meta.url), 'utf8');
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const page = (n: number, overrides: Partial<PageSummary> = {}): PageSummary => ({
  id: id(n), scope: 'shared', owner_id: null, parent_id: null, title: `Nota ${n}`, version: 1, archived_at: null, updated_at: '2026-12-15T10:00:00Z', ...overrides,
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
  assert.match(pageErrorMessage('40001'), /Alguien más cambió esta nota/);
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

test('everyone sees the notes entry in the sidebar', () => {
  const profile = { id: id(1), name: 'Ana', email: 'ana@devtecia.com', initials: 'A', color: '#B8F23D', role: 'member' as const, active: true };
  const html = renderToStaticMarkup(createElement(AdminSidebar, { profile, pathname: `/admin/notes/${id(3)}`, signOut: async () => {} }));
  assert.match(html, /href="\/admin\/notes"[^>]*aria-current="page"[\s\S]*Notas/);
});

test('tree links to each page and explains when it is empty', () => {
  const html = renderToStaticMarkup(createElement(PageTree, { nodes: buildPageTree([page(1, { title: 'Guías' }), page(2, { title: 'Onboarding <b>', parent_id: id(1) })]), empty: 'Nada aún.' }));
  assert.match(html, new RegExp(`<a href="/admin/notes/${id(1)}">Guías</a><ul class="page-tree"><li><a href="/admin/notes/${id(2)}">Onboarding &lt;b&gt;</a>`));
  assert.match(renderToStaticMarkup(createElement(PageTree, { nodes: [], empty: 'Nada aún.' })), /Nada aún\./);
});

test('archived list offers restore with the stored version', () => {
  const html = renderToStaticMarkup(createElement(ArchivedPages, { pages: [page(1, { title: 'Vieja', version: 7, archived_at: '2026-12-01T12:00:00Z', scope: 'personal' })], action: noop }));
  assert.match(html, /Personal · archivada el 1 dic 2026/);
  assert.match(html, /name="version" value="7"/);
  assert.match(html, /name="kind" value="restore"/);
  assert.match(html, /aria-label="Restaurar Vieja"/);
  assert.match(renderToStaticMarkup(createElement(ArchivedPages, { pages: [], action: noop })), /No hay notas archivadas/);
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

test('editor shows the content inline with no type pickers in the way', () => {
  const blocks = [block(1, 'heading1', 'Proceso'), block(2, 'checklist', 'Enviar factura', { checked: true }), block(3, 'divider'), block(4, 'paragraph', 'línea 1\nlínea 2')];
  const html = renderToStaticMarkup(createElement(PageEditor, { page: { id: id(9), version: 2, parent_id: null, title: 'Cobros', blocks }, save: async () => ({ ok: true as const }) }));
  assert.match(html, /<label for="page-editor-title" class="visually-hidden">Título de la nota<\/label>/);
  assert.match(html, /value="Cobros"/);
  assert.match(html, /aria-label="Título, bloque 1"/);
  assert.match(html, /aria-label="Marcar como hecho, bloque 2"/);
  assert.match(html, /role="separator"[^>]*aria-label="Separador, bloque 3/);
  assert.match(html, /aria-label="Texto, bloque 4"/);
  assert.equal(html.match(/aria-label="Opciones del bloque \d" aria-haspopup="menu" aria-expanded="false"/g)?.length, 4);
  assert.doesNotMatch(html, /<select|role="menu"|role="listbox"/);
  assert.match(html, /role="status"[^>]*>Guardado</);
  assert.match(html, /<kbd>\/<\/kbd> abre los tipos de bloque/);
});

test('an empty page opens with one line ready to type', () => {
  const html = renderToStaticMarkup(createElement(PageEditor, { page: { id: id(9), version: 1, parent_id: null, title: 'Nueva', blocks: [] }, save: async () => ({ ok: true as const }) }));
  assert.equal(html.match(/<textarea/g)?.length, 1);
  assert.match(html, /placeholder="Escribe, o pulsa \/ para elegir un bloque"/);
});

// --- Editing operations (the keyboard behavior itself was also run in a real browser) ---

const texts = (blocks: PageBlock[]) => blocks.map(item => `${item.type}:${item.text}`);

test('shortcuts at the start of a plain line pick the block type', () => {
  assert.deepEqual(matchShortcut('# Hola'), { type: 'heading1', text: 'Hola' });
  assert.deepEqual(matchShortcut('## '), { type: 'heading2', text: '' });
  assert.deepEqual(matchShortcut('- uno'), { type: 'bullet', text: 'uno' });
  assert.deepEqual(matchShortcut('* uno'), { type: 'bullet', text: 'uno' });
  assert.deepEqual(matchShortcut('[] x'), { type: 'checklist', text: 'x' });
  assert.deepEqual(matchShortcut('[ ] x'), { type: 'checklist', text: 'x' });
  assert.deepEqual(matchShortcut('[X] x'), { type: 'checklist', text: 'x', checked: true });
  assert.deepEqual(matchShortcut('> cita'), { type: 'quote', text: 'cita' });
  assert.deepEqual(matchShortcut('---'), { type: 'divider', text: '' });
  for (const value of ['#Hola', '-uno', 'a # b', '--', '### x', '']) assert.equal(matchShortcut(value), null, value);
});

test('typing a shortcut converts only plain lines', () => {
  const plainLine = changeText([block(1, 'paragraph')], id(1), '# Hola');
  assert.deepEqual(texts(plainLine.blocks), ['heading1:Hola']);
  assert.deepEqual(plainLine.focus, { id: id(1), at: 0 });
  assert.deepEqual(texts(changeText([block(1, 'heading1', 'x')], id(1), '- x').blocks), ['heading1:- x']);
  const checked = changeText([block(1, 'paragraph')], id(1), '[x] listo');
  assert.equal(checked.blocks[0].checked, true);
  const divider = changeText([block(1, 'paragraph')], id(1), '---');
  assert.deepEqual(divider.blocks.map(item => item.type), ['divider', 'paragraph']);
  assert.equal(divider.focus?.id, divider.blocks[1].id);
  assert.equal(changeText([block(1, 'paragraph')], id(2), 'x').blocks.length, 1);
});

test('slash lists block types and filters without accents', () => {
  assert.equal(slashQuery('/'), '');
  assert.equal(slashQuery('/sub'), 'sub');
  for (const value of ['', 'a/', '/a b', '//', ' /']) assert.equal(slashQuery(value), null, value);
  assert.equal(slashOptions('').length, 7);
  assert.deepEqual(slashOptions('titu').map(option => option.type), ['heading1', 'heading2']);
  assert.deepEqual(slashOptions('VIÑ').map(option => option.type), ['bullet']);
  assert.deepEqual(slashOptions('quote').map(option => option.type), ['quote']);
  assert.deepEqual(slashOptions('zzz'), []);
});

test('Enter splits at the caret, continues lists and leaves an empty list item', () => {
  const split = splitBlock([block(1, 'paragraph', 'holamundo')], id(1), 4);
  assert.deepEqual(texts(split.blocks), ['paragraph:hola', 'paragraph:mundo']);
  assert.deepEqual(split.focus, { id: split.blocks[1].id, at: 0 });
  assert.deepEqual(texts(splitBlock([block(1, 'heading1', 'Título')], id(1), 6).blocks), ['heading1:Título', 'paragraph:']);
  const list = splitBlock([block(1, 'checklist', 'uno', { checked: true })], id(1), 3);
  assert.deepEqual(texts(list.blocks), ['checklist:uno', 'checklist:']);
  assert.equal(list.blocks[1].checked, false);
  assert.deepEqual(texts(splitBlock([block(1, 'bullet', '')], id(1), 0).blocks), ['paragraph:']);
  assert.deepEqual(texts(splitBlock([block(1, 'divider')], id(1), 0).blocks), ['divider:', 'paragraph:']);
  const full = Array.from({ length: 200 }, (_, n) => block(n, 'paragraph', 'x'));
  assert.equal(splitBlock(full, id(5), 1).blocks, full);
});

test('Backspace at the start drops the format, then joins with the block above', () => {
  assert.deepEqual(texts(joinWithPrevious([block(1, 'paragraph', 'a'), block(2, 'heading1', 'b')], id(2))!.blocks), ['paragraph:a', 'paragraph:b']);
  const joined = joinWithPrevious([block(1, 'quote', 'hola'), block(2, 'paragraph', 'mundo')], id(2))!;
  assert.deepEqual(texts(joined.blocks), ['quote:holamundo']);
  assert.deepEqual(joined.focus, { id: id(1), at: 4 });
  assert.deepEqual(texts(joinWithPrevious([block(1, 'divider'), block(2, 'paragraph', 'x')], id(2))!.blocks), ['paragraph:x']);
  assert.deepEqual(texts(joinWithPrevious([block(1, 'paragraph', 'x'), block(2, 'divider')], id(2))!.blocks), ['paragraph:x']);
  assert.equal(joinWithPrevious([block(1, 'paragraph', 'x')], id(1)), null);
  assert.equal(joinWithPrevious([block(1, 'paragraph', 'x'.repeat(6000)), block(2, 'paragraph', 'y'.repeat(6000))], id(2)), null);
});

test('blocks can be converted, moved and removed, and a page never ends up empty', () => {
  const converted = setBlockType([block(1, 'checklist', 'x', { checked: true })], id(1), 'paragraph').blocks[0];
  assert.deepEqual(converted, { id: id(1), type: 'paragraph', text: 'x' });
  assert.equal(setBlockType([block(1, 'paragraph', 'x')], id(1), 'checklist').blocks[0].checked, false);
  const list = [block(1, 'paragraph', 'a'), block(2, 'paragraph', 'b'), block(3, 'paragraph', 'c')];
  assert.deepEqual(texts(moveBlock(list, id(3), -1).blocks), ['paragraph:a', 'paragraph:c', 'paragraph:b']);
  assert.equal(moveBlock(list, id(1), -1).blocks, list);
  assert.equal(moveBlock(list, id(3), 1).blocks, list);
  const removed = removeBlock(list, id(2));
  assert.deepEqual(texts(removed.blocks), ['paragraph:a', 'paragraph:c']);
  assert.deepEqual(removed.focus, { id: id(1), at: -1 });
  assert.deepEqual(texts(removeBlock([block(1, 'heading1', 'x')], id(1)).blocks), ['paragraph:']);
  assert.equal(ensureContent([]).length, 1);
});

test('an untouched empty page stores no blocks', () => {
  assert.deepEqual(blocksToSave([block(1, 'paragraph', '')]), []);
  const kept = [block(1, 'paragraph', ''), block(2, 'paragraph', '')];
  assert.equal(blocksToSave(kept), kept);
  assert.equal(blocksToSave([block(1, 'divider')]).length, 1);
});

// --- Inline markdown ---

const inline = (text: string, focusable = true) => renderToStaticMarkup(createElement(InlineText, { text, focusable }));

test('renders bold, italic, strike, code and nesting', () => {
  assert.equal(inline('Pago en **dos cuotas** y *sin* _interés_ ~~viejo~~ `x*y*`'), 'Pago en <strong>dos cuotas</strong> y <em>sin</em> <em>interés</em> <s>viejo</s> <code>x*y*</code>');
  assert.equal(inline('**muy *importante***'), '<strong>muy <em>importante</em></strong>');
  assert.equal(inline('línea 1\n**línea 2**'), 'línea 1\n<strong>línea 2</strong>');
});

test('leaves ordinary punctuation alone', () => {
  for (const text of ['2 * 3 * 4', 'archivo_de_prueba_final', 'a ** b', '**', '5 > 3 y 2*', 'precio: $10 * 2', '[sin enlace]', 'snake_case y otra_cosa']) {
    assert.equal(hasInlineFormat(text), false, text);
    assert.equal(inline(text), text.replace('>', '&gt;'));
  }
});

test('escapes html and never builds unsafe links', () => {
  assert.equal(inline('<img src=x onerror=alert(1)> **<b>**'), '&lt;img src=x onerror=alert(1)&gt; <strong>&lt;b&gt;</strong>');
  assert.equal(inline('[x](javascript:alert(1))'), '[x](javascript:alert(1))');
  assert.equal(inline('[x](data:text/html,hi)'), '[x](data:text/html,hi)');
  assert.equal(safeHref('JAVASCRIPT:alert(1)'), null);
  assert.equal(safeHref('/admin/users'), null);
  assert.equal(safeHref('https://devtecia.com/a?b=1'), 'https://devtecia.com/a?b=1');
  assert.equal(safeHref('mailto:hola@devtecia.com'), 'mailto:hola@devtecia.com');
});

test('links open in a new tab, and stay out of the tab order inside the editor', () => {
  assert.equal(inline('ver [el **contrato**](https://devtecia.com/c)'), 'ver <a href="https://devtecia.com/c" target="_blank" rel="noopener noreferrer">el <strong>contrato</strong></a>');
  assert.match(inline('[m](mailto:a@b.co)', false), /<a href="mailto:a@b.co"[^>]*tabindex="-1">m<\/a>/);
  assert.deepEqual(parseInline('hola'), [{ kind: 'text', text: 'hola' }]);
});

test('format shortcuts wrap, unwrap and build links', () => {
  const start = [block(1, 'paragraph', 'hola mundo')];
  const bold = formatSelection(start, id(1), 5, 10, 'bold');
  assert.equal(bold.blocks[0].text, 'hola **mundo**');
  assert.deepEqual(bold.focus, { id: id(1), at: 7, end: 12 });
  const undone = formatSelection(bold.blocks, id(1), 7, 12, 'bold');
  assert.equal(undone.blocks[0].text, 'hola mundo');
  assert.deepEqual(undone.focus, { id: id(1), at: 5, end: 10 });
  assert.equal(formatSelection(start, id(1), 5, 10, 'italic').blocks[0].text, 'hola *mundo*');
  assert.equal(formatSelection(bold.blocks, id(1), 7, 12, 'italic').blocks[0].text, 'hola ***mundo***');
  assert.equal(formatSelection(start, id(1), 0, 4, 'code').blocks[0].text, '`hola` mundo');
  const empty = formatSelection(start, id(1), 4, 4, 'bold');
  assert.equal(empty.blocks[0].text, 'hola**** mundo');
  assert.deepEqual(empty.focus, { id: id(1), at: 6, end: 6 });
  const link = formatSelection(start, id(1), 5, 10, 'link');
  assert.equal(link.blocks[0].text, 'hola [mundo](https://)');
  assert.equal(link.blocks[0].text.slice(link.focus!.at, link.focus!.end), 'https://');
  assert.equal(formatSelection(start, id(1), 4, 4, 'link').blocks[0].text, 'hola[texto](https://) mundo');
  const long = [block(1, 'paragraph', 'x'.repeat(9_999))];
  assert.equal(formatSelection(long, id(1), 0, 5, 'bold').blocks, long);
  const divider = [block(1, 'divider')];
  assert.equal(formatSelection(divider, id(1), 0, 0, 'bold').blocks, divider);
});

test('the editor shows formatted text and the archived view renders it too', () => {
  const editor = renderToStaticMarkup(createElement(PageEditor, { page: { id: id(9), version: 1, parent_id: null, title: 'N', blocks: [block(1, 'paragraph', 'Pago **doble**')] }, save: async () => ({ ok: true as const }) }));
  assert.match(editor, /<textarea[^>]*>Pago \*\*doble\*\*<\/textarea>/);
  assert.match(editor, /<div class="page-block-preview" aria-hidden="true">Pago <strong>doble<\/strong><\/div>/);
  const read = renderToStaticMarkup(createElement(PageContent, { blocks: [block(1, 'heading1', 'Plan **2027**'), block(2, 'bullet', 'ver [doc](https://x.co)')] }));
  assert.match(read, /<h2>Plan <strong>2027<\/strong><\/h2><ul><li>ver <a href="https:\/\/x\.co\/"/);
});

test('the editor never takes the stored version from refreshed props', () => {
  const editor = source('../app/admin/(app)/notes/[id]/page-editor.tsx');
  assert.match(editor, /const version = useRef\(page\.version\)/);
  assert.match(editor, /version\.current \+= 1/);
  assert.equal(editor.match(/page\.version/g)?.length, 1);
});

test('read view renders real structure and escapes content', () => {
  const html = renderToStaticMarkup(createElement(PageContent, { blocks: [
    block(1, 'heading1', 'Proceso'), block(2, 'bullet', 'uno'), block(3, 'bullet', 'dos'), block(4, 'checklist', 'hecho', { checked: true }),
    block(5, 'quote', '<script>alert(1)</script>'), block(6, 'divider'), block(7, 'heading2', 'Detalle'), block(8, 'paragraph', 'fin'),
  ] }));
  assert.match(html, /<h2>Proceso<\/h2><ul><li>uno<\/li><li>dos<\/li><\/ul>/);
  assert.match(html, /data-checked="true"[\s\S]*Hecho:[\s\S]*hecho/);
  assert.match(html, /<blockquote>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/blockquote><hr\/><h3>Detalle<\/h3><p>fin<\/p>/);
  assert.match(renderToStaticMarkup(createElement(PageContent, { blocks: [] })), /Esta nota está vacía/);
});

test('subpages can be added only while the page is active', () => {
  const pages = [page(2, { title: 'Hija' })];
  assert.match(renderToStaticMarkup(createElement(Subpages, { pages, parentId: id(1), canAdd: true })), new RegExp(`href="/admin/notes/new\\?parent=${id(1)}"`));
  const archived = renderToStaticMarkup(createElement(Subpages, { pages: [], parentId: id(1), canAdd: false }));
  assert.doesNotMatch(archived, /pages\/new/);
  assert.match(archived, /Sin subnotas/);
});

// --- Server (source assertions: these need a live session to run) ---

test('every write goes through the database function with the user session', () => {
  const actions = source('../app/admin/(app)/notes/actions.ts');
  assert.equal(actions.match(/rpc\('mutate_organization_page'/g)?.length, 3);
  assert.doesNotMatch(actions, /from\('organization_pages'\)/);
  assert.doesNotMatch(actions, /createAdminClient|SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(actions, /parseBlocks\(input\.blocks\)/);
  assert.match(actions, /conflict: error\.code === '40001'/);
  assert.equal(actions.match(/session\.status !== 'active'\) redirect\('\/admin\/login'\)/g)?.length, 3);
});

test('page routes validate ids and rely on row level security for privacy', () => {
  const detail = source('../app/admin/(app)/notes/[id]/page.tsx');
  assert.match(detail, /if \(!isUuid\(id\)\) notFound\(\)/);
  assert.match(detail, /if \(!page\) notFound\(\)/);
  const data = source('../lib/admin/pages.ts');
  assert.match(data, /import 'server-only'/);
  assert.doesNotMatch(data, /createAdminClient/);
  assert.match(source('../app/admin/(app)/notes/new/page.tsx'), /if \(!page \|\| page\.archived_at\) notFound\(\)/);
});
