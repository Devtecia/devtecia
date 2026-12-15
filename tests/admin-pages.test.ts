import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AdminSidebar from '../app/admin/(app)/admin-sidebar';
import Comments from '../app/admin/(app)/notes/[id]/comments';
import { Backlinks, PageContent, Subpages } from '../app/admin/(app)/notes/[id]/page-content';
import PageEditor from '../app/admin/(app)/notes/[id]/page-editor';
import NotesNav from '../app/admin/(app)/notes/notes-nav';
import { NewPageForm, PageArchiveButton, PageDuplicateButton } from '../app/admin/(app)/notes/page-forms';
import { ArchivedPages, PageTree } from '../app/admin/(app)/notes/page-tree';
import { InlineText } from '../app/admin/(app)/notes/inline-text';
import { hasInlineFormat, isInternalHref, parseInline, safeHref } from '../lib/admin/inline-markdown';
import {
  blocksToSave, changeText, cloneBlocks, ensureContent, formatSelection, hiddenBlocks, indentBlock, joinWithPrevious, moveBlockTo, normalizeIndents, numberBlocks, parsePasted, parsePastedLine, pasteLines, matchShortcut, moveBlock, removeBlock, setBlockType, slashOptions, slashQuery, splitBlock, insertImage, insertMention, mentionQuery, convertBlock,
} from '../lib/admin/page-editing';
import {
  buildPageTree, descendantIds, isPageScope, moveTargets, pageAncestors, parseIcon, searchNotes, pageErrorMessage, parseBlocks, parseTitle, findBacklinks, formatMoment, imageIds, mentionOptions, noteHref, staffHref,
  type MentionTarget, type PageBlock, type PageSummary,
} from '../lib/admin/pages-input';

const sql = readFileSync(new URL('../supabase/migrations/0006_organization_workspace.sql', import.meta.url), 'utf8');
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const page = (n: number, overrides: Partial<PageSummary> = {}): PageSummary => ({
  id: id(n), scope: 'shared', owner_id: null, parent_id: null, title: `Nota ${n}`, icon: null, version: 1, archived_at: null, updated_at: '2026-12-15T10:00:00Z', ...overrides,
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
  assert.match(html, /aria-label="Agregar un ícono a la nota"/);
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
  assert.deepEqual(matchShortcut('### x'), { type: 'heading3', text: 'x' });
  assert.deepEqual(matchShortcut('1. uno'), { type: 'numbered', text: 'uno' });
  assert.deepEqual(matchShortcut('>> más'), { type: 'toggle', text: 'más' });
  assert.deepEqual(matchShortcut('! ojo'), { type: 'callout', text: 'ojo' });
  assert.deepEqual(matchShortcut('```'), { type: 'code', text: '' });
  for (const value of ['#Hola', '-uno', 'a # b', '--', '#### x', '2. dos', '!ojo', '``', '']) assert.equal(matchShortcut(value), null, value);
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
  assert.equal(slashOptions('').length, 13);
  assert.deepEqual(slashOptions('imag').map(option => option.type), ['image']);
  assert.deepEqual(slashOptions('titu').map(option => option.type), ['heading1', 'heading2', 'heading3']);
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
  assert.match(read, /<h2[^>]*>Plan <strong>2027<\/strong><\/h2>[\s\S]*ver <a href="https:\/\/x\.co\/"/);
});

// --- Paste, drag, move, search and the tree ---

test('reads pasted lines as markdown', () => {
  assert.deepEqual(parsePastedLine('  # Plan  '), { type: 'heading1', text: 'Plan' });
  assert.deepEqual(parsePastedLine('## Detalle'), { type: 'heading2', text: 'Detalle' });
  assert.deepEqual(parsePastedLine('#### Detalle'), { type: 'heading3', text: 'Detalle' });
  assert.deepEqual(parsePastedLine('- uno'), { type: 'bullet', text: 'uno' });
  assert.deepEqual(parsePastedLine('• uno'), { type: 'bullet', text: 'uno' });
  assert.deepEqual(parsePastedLine('- [x] hecho'), { type: 'checklist', text: 'hecho', checked: true });
  assert.deepEqual(parsePastedLine('[ ] pendiente'), { type: 'checklist', text: 'pendiente' });
  assert.deepEqual(parsePastedLine('> cita'), { type: 'quote', text: 'cita' });
  assert.deepEqual(parsePastedLine('***'), { type: 'divider', text: '' });
  assert.deepEqual(parsePastedLine('12) primero'), { type: 'numbered', text: 'primero' });
  assert.deepEqual(parsePastedLine('    - hondo'), { type: 'bullet', text: 'hondo', indent: 2 });
  assert.deepEqual(parsePastedLine('\t1. uno'), { type: 'numbered', text: 'uno', indent: 1 });
  assert.deepEqual(parsePastedLine('                    - tope'), { type: 'bullet', text: 'tope', indent: 6 });
  assert.deepEqual(parsePastedLine('  texto corrido'), { type: 'paragraph', text: 'texto corrido' });
  assert.deepEqual(parsePastedLine('-sin espacio'), { type: 'paragraph', text: '-sin espacio' });
});

test('pasting several lines makes blocks and keeps the text around the caret', () => {
  const start = [block(1, 'paragraph', 'antes|después')];
  const edit = pasteLines(start, id(1), 5, 6, 'uno\r\n\r\n- dos\n# tres')!;
  assert.deepEqual(texts(edit.blocks), ['paragraph:antesuno', 'bullet:dos', 'heading1:tresdespués']);
  assert.deepEqual(edit.focus, { id: edit.blocks[2].id, at: 4 });
  assert.equal(new Set(edit.blocks.map(item => item.id)).size, 3);
  const empty = pasteLines([block(1, 'paragraph', '')], id(1), 0, 0, '# Título\ntexto')!;
  assert.deepEqual(texts(empty.blocks), ['heading1:Título', 'paragraph:texto']);
  assert.equal(empty.blocks[0].id, id(1));
  const inList = pasteLines([block(1, 'bullet', 'a')], id(1), 1, 1, 'b\nc')!;
  assert.deepEqual(texts(inList.blocks), ['bullet:ab', 'paragraph:c']);
  const rule = pasteLines([block(1, 'paragraph', 'x')], id(1), 1, 1, 'a\n---')!;
  assert.deepEqual(texts(rule.blocks), ['paragraph:xa', 'divider:']);
  assert.equal(pasteLines(start, id(1), 0, 0, 'una línea'), null);
  assert.equal(pasteLines(start, id(1), 0, 0, 'una\n\n  \n'), null);
  assert.equal(pasteLines([block(1, 'divider')], id(1), 0, 0, 'a\nb'), null);
});

test('a paste never goes over the block or text limits', () => {
  const nearlyFull = Array.from({ length: 198 }, (_, n) => block(n, 'paragraph', 'x'));
  const edit = pasteLines(nearlyFull, id(5), 1, 1, 'a\nb\nc\nd\ne')!;
  assert.equal(edit.blocks.length, 200);
  assert.equal(edit.blocks[7].text, 'c\nd\ne');
  const long = pasteLines([block(1, 'paragraph', 'x'.repeat(9_990))], id(1), 9_990, 9_990, 'y'.repeat(50) + '\nfin')!;
  assert.ok(long.blocks.every(item => item.text.length <= 10_000));
});

test('dragging places a block before or after another', () => {
  const list = [block(1, 'paragraph', 'a'), block(2, 'paragraph', 'b'), block(3, 'paragraph', 'c')];
  assert.deepEqual(texts(moveBlockTo(list, id(1), id(3), true).blocks), ['paragraph:b', 'paragraph:c', 'paragraph:a']);
  assert.deepEqual(texts(moveBlockTo(list, id(3), id(1), false).blocks), ['paragraph:c', 'paragraph:a', 'paragraph:b']);
  assert.equal(moveBlockTo(list, id(1), id(2), false).blocks, list);
  assert.equal(moveBlockTo(list, id(1), id(1), true).blocks, list);
  assert.equal(moveBlockTo(list, id(9), id(1), true).blocks, list);
});

test('a copy gets new block ids and the same content', () => {
  const original = [block(1, 'checklist', 'x', { checked: true }), block(2, 'divider')];
  const copy = cloneBlocks(original);
  assert.deepEqual(copy.map(({ id: _id, ...rest }) => rest), original.map(({ id: _id, ...rest }) => rest));
  assert.ok(copy.every((item, index) => item.id !== original[index].id));
  assert.ok(parseBlocks(copy).ok);
});

test('a note can move only to notes of its kind that are not inside it', () => {
  const pages = [page(1, { title: 'Raíz' }), page(2, { title: 'Hija', parent_id: id(1) }), page(3, { title: 'Nieta', parent_id: id(2) }), page(4, { title: 'Otra' }),
    page(5, { title: 'Privada', scope: 'personal' }), page(6, { title: 'Vieja', archived_at: '2026-01-01T00:00:00Z' }), page(7, { title: 'Bajo otra', parent_id: id(4) })];
  assert.deepEqual([...descendantIds(pages, id(1))].sort(), [id(2), id(3)]);
  assert.deepEqual(moveTargets(pages, pages[0]), [{ id: id(4), title: 'Otra', depth: 0 }, { id: id(7), title: 'Bajo otra', depth: 1 }]);
  assert.deepEqual(moveTargets(pages, pages[2]).map(target => target.title), ['Otra', 'Bajo otra', 'Raíz', 'Hija']);
  assert.deepEqual(moveTargets(pages, pages[4]), []);
  const loop = [page(1, { parent_id: id(2) }), page(2, { parent_id: id(1) })];
  assert.deepEqual([...descendantIds(loop, id(1))], [id(2)]);
});

test('search matches every word in title or content, without accents, titles first', () => {
  const notes = [
    { id: id(1), title: 'Cobro a clientes', icon: '🧾', scope: 'shared' as const, blocks: [block(1, 'paragraph', 'Anticipo del **50 %** al iniciar')] },
    { id: id(2), title: 'Onboarding', icon: null, scope: 'shared' as const, blocks: [block(2, 'paragraph', 'El cobro del primer mes va en la [guía](https://x.co) de facturación')] },
    { id: id(3), title: 'Ideas', icon: null, scope: 'personal' as const, blocks: [] },
  ];
  assert.deepEqual(searchNotes(notes, 'cobro').map(hit => hit.id), [id(1), id(2)]);
  assert.deepEqual(searchNotes(notes, 'FACTURACION guia').map(hit => hit.id), [id(2)]);
  assert.equal(searchNotes(notes, 'facturación')[0].snippet, 'El cobro del primer mes va en la guía de facturación');
  assert.equal(searchNotes(notes, 'anticipo')[0].snippet, 'Anticipo del 50 % al iniciar');
  assert.deepEqual(searchNotes(notes, 'ideas')[0], { id: id(3), title: 'Ideas', icon: null, scope: 'personal', snippet: '' });
  assert.equal(searchNotes(notes, 'anticipo')[0].icon, '🧾');
  assert.deepEqual(searchNotes(notes, 'cobro inexistente'), []);
  assert.deepEqual(searchNotes(notes, '   '), []);
  assert.equal(searchNotes([{ id: id(4), title: 'Rara', icon: null, scope: 'shared', blocks: null as never }], 'rara').length, 1);
});

test('the tree shows both kinds of notes and opens the path to the current one', () => {
  const pages = [page(1, { title: 'Procesos' }), page(2, { title: 'Cobros', parent_id: id(1) }), page(3, { title: 'Detalle', parent_id: id(2) }),
    page(4, { title: 'Onboarding' }), page(5, { title: 'Primer día', parent_id: id(4) }), page(6, { title: 'Mías', scope: 'personal' })];
  const html = renderToStaticMarkup(createElement(NotesNav, { pages, search: async () => [], pathname: `/admin/notes/${id(3)}` }));
  assert.match(html, /<nav class="notes-nav" aria-label="Notas"/);
  assert.match(html, /aria-expanded="true" aria-label="Contraer Procesos"/);
  assert.match(html, /aria-expanded="false" aria-label="Desplegar Onboarding"/);
  assert.match(html, new RegExp(`<a href="/admin/notes/${id(3)}" aria-current="page">Detalle</a>`));
  assert.doesNotMatch(html, /Primer día/);
  assert.match(html, /Mías/);
  assert.match(html, new RegExp(`href="/admin/notes/new\\?parent=${id(1)}" aria-label="Nueva nota dentro de Procesos"`));
  assert.match(html, /href="\/admin\/notes\/new\?scope=personal" aria-label="Nueva nota personal"/);
  assert.match(html, /<kbd>Ctrl K<\/kbd>/);
  const empty = renderToStaticMarkup(createElement(NotesNav, { pages: [], search: async () => [], pathname: '/admin/notes' }));
  assert.match(empty, /Aún no hay notas del equipo/);
  assert.match(renderToStaticMarkup(createElement(NotesNav, { pages: [], failed: true, search: async () => [], pathname: '/admin/notes' })), /role="alert">No pudimos cargar las notas/);
});

test('the editor offers move, a draggable handle and strike in the format bar', () => {
  const html = renderToStaticMarkup(createElement(PageEditor, { page: { id: id(9), version: 1, parent_id: null, title: 'N', blocks: [block(1, 'paragraph', 'x')] }, save: async () => ({ ok: true as const }), moveTargets: [] }));
  assert.match(html, /aria-haspopup="dialog" aria-expanded="false">Mover<\/button>/);
  assert.match(html, /class="page-block-handle"[^>]*draggable="true"/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(PageEditor, { page: { id: id(9), version: 1, parent_id: null, title: 'N', blocks: [] }, save: async () => ({ ok: true as const }) })), />Mover</);
  assert.equal(formatSelection([block(1, 'paragraph', 'hola')], id(1), 0, 4, 'strike').blocks[0].text, '~~hola~~');
  assert.match(renderToStaticMarkup(createElement(PageDuplicateButton, { action: noop, id: id(1), title: 'Guías' })), /aria-label="Duplicar Guías"/);
});

test('search and duplicate run with the user session and respect row level security', () => {
  const actions = source('../app/admin/(app)/notes/actions.ts');
  assert.match(actions, /export async function findNotes[\s\S]*query\.length > 100\) return \[\]/);
  assert.match(actions, /export async function duplicatePage[\s\S]*if \(!page \|\| page\.archived_at\) return/);
  assert.match(source('../lib/admin/pages.ts'), /listPagesForSearch[\s\S]*\.is\('archived_at', null\)/);
  const editor = source('../app/admin/(app)/notes/[id]/page-editor.tsx');
  assert.match(editor, /format !== 'link' \|\| start !== end/);
  assert.match(editor, /parentId: snapshot\.parentId/);
});

// --- Nesting, numbering, toggles, code and icons ---

const shape = (blocks: PageBlock[]) => blocks.map(item => `${item.type}:${item.text}:${item.indent ?? 0}`);

test('accepts the new block types and a nesting level, and refuses bad ones', () => {
  const parsed = parseBlocks([{ id: id(1), type: 'numbered', text: 'a', indent: 2 }, { id: id(2), type: 'code', text: 'x', indent: 0 }, { id: id(3), type: 'checklist', text: 't', checked: true, indent: 6 }]);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value, [{ id: id(1), type: 'numbered', text: 'a', indent: 2 }, { id: id(2), type: 'code', text: 'x' }, { id: id(3), type: 'checklist', text: 't', checked: true, indent: 6 }]);
  for (const indent of [7, -1, 1.5, '2', null]) assert.equal(parseBlocks([{ id: id(1), type: 'paragraph', text: '', indent }]).ok, false, String(indent));
  for (const type of ['heading3', 'toggle', 'callout']) assert.equal(parseBlocks([{ id: id(1), type, text: '' }]).ok, true, type);
});

test('an icon is one short emoji or nothing', () => {
  assert.deepEqual(parseIcon('🚀'), { ok: true, value: '🚀' });
  assert.deepEqual(parseIcon('🧑‍💻'), { ok: true, value: '🧑‍💻' });
  for (const empty of [null, undefined, '']) assert.deepEqual(parseIcon(empty), { ok: true, value: null });
  for (const bad of ['123456789', ' 🚀', '<b>', 'a b', '"', 5, {}, '\u0000']) assert.equal(parseIcon(bad).ok, false, String(bad));
});

test('Tab nests a block with what hangs from it, never more than one level past the block above', () => {
  const list = [block(1, 'bullet', 'a'), block(2, 'bullet', 'b'), block(3, 'bullet', 'c', { indent: 1 }), block(4, 'paragraph', 'd')];
  assert.deepEqual(shape(indentBlock(list, id(2), 1).blocks), ['bullet:a:0', 'bullet:b:1', 'bullet:c:2', 'paragraph:d:0']);
  assert.equal(indentBlock(list, id(1), 1).blocks, list);
  assert.equal(indentBlock(list, id(3), 1).blocks, list);
  assert.deepEqual(shape(indentBlock(list, id(3), -1).blocks), ['bullet:a:0', 'bullet:b:0', 'bullet:c:0', 'paragraph:d:0']);
  assert.equal(indentBlock(list, id(4), -1).blocks, list);
  assert.equal('indent' in indentBlock(list, id(3), -1).blocks[2], false);
  let deep = [block(0, 'paragraph', 'x'), ...Array.from({ length: 8 }, (_, n) => block(n + 1, 'paragraph', 'x'))];
  for (let n = 1; n <= 8; n += 1) for (let times = 0; times < 8; times += 1) deep = indentBlock(deep, id(n), 1).blocks;
  assert.deepEqual(deep.map(item => item.indent ?? 0), [0, 1, 2, 3, 4, 5, 6, 6, 6]);
});

test('indents are repaired after moving blocks around', () => {
  const broken = [block(1, 'paragraph', 'a', { indent: 3 }), block(2, 'paragraph', 'b', { indent: 5 }), block(3, 'paragraph', 'c', { indent: 0 }), block(4, 'paragraph', 'd', { indent: 9 })];
  assert.deepEqual(normalizeIndents(broken).map(item => item.indent ?? 0), [0, 1, 0, 1]);
  const fine = [block(1, 'paragraph', 'a'), block(2, 'paragraph', 'b', { indent: 1 })];
  assert.equal(normalizeIndents(fine), fine);
  assert.deepEqual(blocksToSave([block(1, 'paragraph', 'x', { indent: 2 })]), [{ id: id(1), type: 'paragraph', text: 'x' }]);
});

test('numbered items count per level and restart when the run is interrupted', () => {
  const numbers = numberBlocks([
    block(1, 'numbered', 'a'), block(2, 'numbered', 'b'), block(3, 'numbered', 'b1', { indent: 1 }), block(4, 'bullet', 'x', { indent: 1 }), block(5, 'numbered', 'b2', { indent: 1 }),
    block(6, 'numbered', 'c'), block(7, 'paragraph', 'corte'), block(8, 'numbered', 'd'),
  ]);
  assert.deepEqual([1, 2, 3, 5, 6, 8].map(n => numbers.get(id(n))), [1, 2, 1, 1, 3, 1]);
  assert.equal(numbers.has(id(4)), false);
});

test('a closed toggle hides everything nested under it', () => {
  const blocks = [block(1, 'toggle', 't'), block(2, 'paragraph', 'a', { indent: 1 }), block(3, 'toggle', 'u', { indent: 1 }), block(4, 'paragraph', 'b', { indent: 2 }), block(5, 'paragraph', 'c')];
  assert.deepEqual([...hiddenBlocks(blocks, new Set([id(1)]))], [id(2), id(3), id(4)]);
  assert.deepEqual([...hiddenBlocks(blocks, new Set([id(3)]))], [id(4)]);
  assert.deepEqual([...hiddenBlocks(blocks, new Set([id(5), id(2)]))], []);
});

test('Enter keeps the nesting, writes inside an open toggle and never splits code', () => {
  assert.deepEqual(shape(splitBlock([block(1, 'numbered', 'ab', { indent: 2 })], id(1), 1).blocks), ['numbered:a:2', 'numbered:b:2']);
  assert.deepEqual(shape(splitBlock([block(1, 'bullet', '', { indent: 1 })], id(1), 0).blocks), ['bullet::0']);
  assert.deepEqual(shape(splitBlock([block(1, 'bullet', '')], id(1), 0).blocks), ['paragraph::0']);
  assert.deepEqual(shape(splitBlock([block(1, 'toggle', 'Más', { indent: 1 })], id(1), 3).blocks), ['toggle:Más:1', 'paragraph::2']);
  const closed = splitBlock([block(1, 'toggle', 'Más'), block(2, 'paragraph', 'oculto', { indent: 1 }), block(3, 'paragraph', 'fuera')], id(1), 3, { toggleClosed: true });
  assert.deepEqual(shape(closed.blocks), ['toggle:Más:0', 'paragraph:oculto:1', 'toggle::0', 'paragraph:fuera:0']);
  assert.deepEqual(shape(splitBlock([block(1, 'code', 'a\nb')], id(1), 1).blocks), ['code:a\nb:0', 'paragraph::0']);
  assert.deepEqual(shape(splitBlock([block(1, 'callout', 'x')], id(1), 1).blocks), ['callout:x:0', 'paragraph::0']);
});

test('Backspace un-nests a plain line before joining it', () => {
  const edit = joinWithPrevious([block(1, 'paragraph', 'a'), block(2, 'paragraph', 'b', { indent: 1 })], id(2))!;
  assert.deepEqual(shape(edit.blocks), ['paragraph:a:0', 'paragraph:b:0']);
  assert.deepEqual(edit.focus, { id: id(2), at: 0 });
  assert.deepEqual(shape(joinWithPrevious([block(1, 'paragraph', 'a'), block(2, 'numbered', 'b', { indent: 1 })], id(2))!.blocks), ['paragraph:a:0', 'paragraph:b:1']);
});

test('pasted text keeps nesting and code fences, and code blocks take pastes as plain text', () => {
  assert.deepEqual(parsePasted('a\n```js\nlet x;\n\n  y\n```\nb\n```\nsin cerrar'), [
    { type: 'paragraph', text: 'a' }, { type: 'code', text: 'let x;\n\n  y' }, { type: 'paragraph', text: 'b' }, { type: 'code', text: 'sin cerrar' },
  ]);
  const edit = pasteLines([block(9, 'toggle', 'Lista'), block(1, 'paragraph', '', { indent: 1 })], id(1), 0, 0, '1. uno\n  - dentro\n2. dos')!;
  assert.deepEqual(shape(edit.blocks), ['toggle:Lista:0', 'numbered:uno:1', 'bullet:dentro:2', 'numbered:dos:1']);
  const fence = pasteLines([block(1, 'paragraph', '')], id(1), 0, 0, '```\nsolo código\n```')!;
  assert.deepEqual(shape(fence.blocks), ['code:solo código:0']);
  assert.equal(pasteLines([block(1, 'code', 'x')], id(1), 1, 1, 'a\nb'), null);
  assert.equal(formatSelection([block(1, 'code', 'abc')], id(1), 0, 3, 'bold').blocks[0].text, 'abc');
});

test('the tree, the read view and the editor show the note icon', () => {
  const pages = [page(1, { title: 'Procesos', icon: '📌' })];
  assert.match(renderToStaticMarkup(createElement(NotesNav, { pages, search: async () => [], pathname: '/admin/notes' })), /<span class="notes-icon" aria-hidden="true">📌<\/span>Procesos/);
  assert.match(renderToStaticMarkup(createElement(Subpages, { pages, parentId: id(9), canAdd: true })), />📌 Procesos<\/a>/);
  const editor = renderToStaticMarkup(createElement(PageEditor, { page: { id: id(9), version: 1, parent_id: null, title: 'N', icon: '🚀', blocks: [block(1, 'numbered', 'a'), block(2, 'toggle', 't', { indent: 1 }), block(3, 'code', 'x')] }, save: async () => ({ ok: true as const }) }));
  assert.match(editor, /aria-label="Ícono de la nota: 🚀\. Cambiar"/);
  assert.match(editor, /<span class="page-block-mark" aria-hidden="true">1\.<\/span>/);
  assert.match(editor, /class="page-block page-block--toggle" style="--indent:1"/);
  assert.match(editor, /class="page-block-toggle" type="button" aria-expanded="true" aria-label="Plegar bloque 2"/);
  assert.equal(editor.match(/class="page-block-preview"/g)?.length, 2);
});

test('the icon and nesting are validated on the server before saving', () => {
  const actions = source('../app/admin/(app)/notes/actions.ts');
  assert.match(actions, /const icon = parseIcon\(input\.icon\);\n  if \(!icon\.ok\) return/);
  assert.match(actions, /icon: icon\.value, blocks: blocks\.value/);
  const migration = source('../supabase/migrations/0008_notes_blocks.sql');
  assert.match(migration, /add column icon text check \(icon is null or char_length\(icon\) between 1 and 8\)/);
  assert.match(migration, /\(b->>'indent'\) !~ '\^\[0-6\]\$'/);
  assert.match(migration, /not \(k = 'icon' and operation in \('create', 'update'\)\)/);
  assert.match(migration, /icon = case when p_input \? 'icon' then p_input->>'icon' else icon end/);
  assert.equal(migration.match(/create or replace function/g)?.length, 2);
});

test('the editor never takes the stored version from refreshed props', () => {
  const editor = source('../app/admin/(app)/notes/[id]/page-editor.tsx');
  assert.match(editor, /const version = useRef\(page\.version\)/);
  assert.match(editor, /version\.current \+= 1/);
  assert.equal(editor.match(/page\.version/g)?.length, 1);
  assert.equal(editor.match(/page\.parent_id/g)?.length, 1);
});

test('read view renders every block type, nesting and numbers, and escapes content', () => {
  const html = renderToStaticMarkup(createElement(PageContent, { blocks: [
    block(1, 'heading1', 'Proceso'), block(2, 'numbered', 'uno'), block(3, 'bullet', 'dentro', { indent: 1 }), block(4, 'numbered', 'dos'),
    block(5, 'checklist', 'hecho', { checked: true }), block(6, 'quote', '<script>alert(1)</script>'), block(7, 'divider'), block(8, 'heading3', 'Detalle'),
    block(9, 'callout', 'ojo'), block(10, 'code', 'a **b**\n  <c>'), block(11, 'toggle', 'más'), block(12, 'paragraph', 'fin', { indent: 1 }),
  ] }));
  assert.match(html, /<h2 class="page-read page-read--heading1">Proceso<\/h2>/);
  assert.match(html, /page-read--numbered"><span class="page-read-mark">1\.<\/span> <span>uno<\/span>/);
  assert.match(html, /page-read--bullet" style="--indent:1"><span class="page-read-mark" aria-hidden="true">•<\/span>/);
  assert.match(html, /<span class="page-read-mark">2\.<\/span> <span>dos<\/span>/);
  assert.match(html, /data-checked="true"[\s\S]*Hecho:[\s\S]*hecho/);
  assert.match(html, /<blockquote class="page-read page-read--quote">&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/blockquote><hr class="page-read page-read--divider"\/><h4 class="page-read page-read--heading3">Detalle<\/h4>/);
  assert.match(html, /page-read--callout">[\s\S]*💡[\s\S]*ojo/);
  assert.match(html, /<pre class="page-read page-read--code"><code>a \*\*b\*\*\n  &lt;c&gt;<\/code><\/pre>/);
  assert.match(html, /page-read--toggle">[\s\S]*más[\s\S]*page-read--paragraph" style="--indent:1"><span>fin<\/span>/);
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
  assert.equal(actions.match(/rpc\('mutate_organization_page'/g)?.length, 5);
  assert.doesNotMatch(actions, /from\('organization_pages'\)\s*\.(insert|update|delete|upsert)/);
  // The service key is used once, for pictures, and only after the user's own session proved access.
  assert.equal(actions.match(/createAdminClient\(\)/g)?.length, 1);
  assert.ok(actions.indexOf("from('organization_pages').select('id, archived_at')") < actions.indexOf('createAdminClient()'));
  assert.ok(actions.indexOf("from('organization_pages').select('id, archived_at')") > actions.indexOf('export async function addNoteImage'));
  assert.match(actions, /parseBlocks\(input\.blocks\)/);
  assert.match(actions, /conflict: error\.code === '40001'/);
  assert.equal(actions.match(/session\.status !== 'active'\) redirect\('\/admin\/login'\)/g)?.length, 7);
  assert.match(actions, /if \(session\.status !== 'active'\) return \[\];/);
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

// --- Mentions, pictures, comments and history ---

const sql9 = readFileSync(new URL('../supabase/migrations/0009_notes_history_comments_images.sql', import.meta.url), 'utf8');

test('"@" is recognised only at the start of a word and before the caret', () => {
  assert.deepEqual(mentionQuery('@', 1), { from: 0, query: '' });
  assert.deepEqual(mentionQuery('hola @an', 8), { from: 5, query: 'an' });
  assert.deepEqual(mentionQuery('hola @an y más', 8), { from: 5, query: 'an' });
  assert.deepEqual(mentionQuery('(@x', 3), { from: 1, query: 'x' });
  for (const [text, caret] of [['a@b', 3], ['hola @an y', 10], ['@a b', 4], ['[@Ana](x)', 9], ['sin nada', 8]] as const) assert.equal(mentionQuery(text, caret), null, text);
});

test('mention options match without accents and put names that start with the text first', () => {
  const targets: MentionTarget[] = [
    { kind: 'note', id: id(1), label: 'Plan de Ana' }, { kind: 'person', id: id(2), label: 'Ana Ruiz' }, { kind: 'person', id: id(3), label: 'Andrés' }, { kind: 'note', id: id(4), label: 'Cobros' },
  ];
  assert.deepEqual(mentionOptions(targets, 'ANA').map(target => target.label), ['Ana Ruiz', 'Plan de Ana']);
  assert.deepEqual(mentionOptions(targets, 'andre').map(target => target.label), ['Andrés']);
  assert.equal(mentionOptions(targets, '').length, 4);
  assert.equal(mentionOptions(targets, '', 2).length, 2);
  assert.deepEqual(mentionOptions(targets, 'zzz'), []);
});

test('a mention becomes an internal link and nothing in a name can break it', () => {
  const edit = insertMention([block(1, 'paragraph', 'ver @an luego')], id(1), 4, 7, '@Ana [QA] (Ruiz)\nX', staffHref(id(9)));
  assert.equal(edit.blocks[0].text, `ver [@Ana QA (Ruiz) X](/admin/staff/${id(9)})  luego`);
  assert.equal(edit.focus?.at, edit.blocks[0].text.indexOf('  luego') + 1);
  const nodes = parseInline(edit.blocks[0].text);
  assert.equal(nodes.filter(node => node.kind === 'link').length, 1);
  const empty = insertMention([block(1, 'paragraph', '@')], id(1), 0, 1, '  ', noteHref(id(2)));
  assert.match(empty.blocks[0].text, /^\[enlace\]/);
  assert.equal(insertMention([block(1, 'code', '@')], id(1), 0, 1, '@x', noteHref(id(2))).blocks[0].text, '@');
});

test('only links to notes and people inside the panel count as internal', () => {
  assert.equal(safeHref(noteHref(id(1))), noteHref(id(1)));
  assert.equal(safeHref(staffHref(id(1))), staffHref(id(1)));
  assert.equal(isInternalHref(noteHref(id(1))), true);
  for (const href of ['/admin/notes/abc', '/admin/tasks/' + id(1), '/admin/notes/' + id(1) + '/../x', '//evil.com/admin/notes/' + id(1), '/admin', 'javascript:alert(1)']) {
    assert.equal(safeHref(href), null, href);
    assert.equal(isInternalHref(href), false, href);
  }
  const inside = renderToStaticMarkup(createElement(InlineText, { text: `[@Ana](${staffHref(id(1))}) y [web](https://a.co)` }));
  assert.match(inside, new RegExp(`<a class="page-mention" href="/admin/staff/${id(1)}">@Ana</a>`));
  assert.match(inside, /<a href="https:\/\/a\.co\/" target="_blank" rel="noopener noreferrer">web<\/a>/);
});

test('backlinks list the other notes that link here, not code samples or the note itself', () => {
  const note = (n: number, title: string, text: string, type: PageBlock['type'] = 'paragraph') => ({ id: id(n), title, icon: null, scope: 'shared' as const, blocks: [block(n, type, text)] });
  const link = `[@X](${noteHref(id(1))})`;
  const pages = [note(1, 'Destino', link), note(2, 'Zeta', `ver ${link}`), note(3, 'Alfa', link.toUpperCase()), note(4, 'Código', link, 'code'), note(5, 'Otra', `[@Y](${noteHref(id(7))})`)];
  assert.deepEqual(findBacklinks(pages, id(1)).map(page => page.title), ['Alfa', 'Zeta']);
  assert.deepEqual(findBacklinks(pages, id(8)), []);
  const html = renderToStaticMarkup(createElement(Backlinks, { pages: findBacklinks(pages, id(1)) }));
  assert.match(html, /Enlazada desde/);
  assert.match(html, new RegExp(`href="/admin/notes/${id(2)}"`));
  assert.equal(renderToStaticMarkup(createElement(Backlinks, { pages: [] })), '');
});

test('picture blocks need a valid picture id and other blocks may not carry one', () => {
  const good = parseBlocks([{ id: id(1), type: 'image', text: 'Pie', image: id(5) }]);
  assert.deepEqual(good, { ok: true, value: [{ id: id(1), type: 'image', text: 'Pie', image: id(5) }] });
  assert.equal(parseBlocks([{ id: id(1), type: 'image', text: '' }]).ok, false);
  assert.equal(parseBlocks([{ id: id(1), type: 'image', text: '', image: 'x' }]).ok, false);
  assert.deepEqual(parseBlocks([{ id: id(1), type: 'paragraph', text: 'a', image: id(5) }]), { ok: true, value: [{ id: id(1), type: 'paragraph', text: 'a' }] });
  assert.deepEqual(imageIds([block(1, 'image', '', { image: id(5) }), block(2, 'paragraph', 'a'), block(3, 'image', '', { image: id(5) }), block(4, 'image', '', { image: id(6) })]), [id(5), id(6)]);
});

test('a picture replaces an empty line or a slash query, and otherwise goes below', () => {
  const empty = insertImage([block(1, 'paragraph', '', { indent: 1 })], id(1), id(5));
  assert.deepEqual(empty.blocks, [{ id: id(1), type: 'image', text: '', image: id(5), indent: 1 }]);
  const slash = insertImage([block(1, 'paragraph', '/imag')], id(1), id(5));
  assert.deepEqual(texts(slash.blocks), ['image:']);
  const below = insertImage([block(1, 'paragraph', 'texto'), block(2, 'paragraph', 'fin')], id(1), id(5));
  assert.deepEqual(texts(below.blocks), ['paragraph:texto', 'image:', 'paragraph:fin']);
  assert.equal(below.blocks[1].image, id(5));
  assert.equal(below.focus?.id, below.blocks[1].id);
  assert.equal(insertImage([block(1, 'paragraph', 'a')], id(9), id(5)).blocks.length, 1);
});

test('editing around a picture never loses it or leaks its id into text blocks', () => {
  const picture = block(2, 'image', 'pie', { image: id(5) });
  assert.equal(convertBlock(picture, 'paragraph').image, undefined);
  assert.equal(joinWithPrevious([block(1, 'paragraph', 'a'), picture], id(2)), null);
  const split = splitBlock([picture], id(2), 1);
  assert.deepEqual(texts(split.blocks), ['image:pie', 'paragraph:']);
  assert.equal(split.blocks[0].image, id(5));
  assert.equal(pasteLines([picture], id(2), 0, 0, 'uno\ndos'), null);
  const after = joinWithPrevious([picture, block(3, 'paragraph', 'texto')], id(3));
  assert.ok(after === null || after.blocks.some(item => item.type === 'image' && item.image === id(5)));
});

test('reading view shows pictures with their caption and says when one is missing', () => {
  const blocks = [block(1, 'image', 'Pantalla **nueva**', { image: id(5) }), block(2, 'image', '', { image: id(6) })];
  const html = renderToStaticMarkup(createElement(PageContent, { blocks, images: { [id(5)]: { url: 'https://x.test/a.webp?token=1', width: 800, height: 400 } } }));
  assert.match(html, /<img[^>]*src="https:\/\/x\.test\/a\.webp\?token=1"[^>]*width="800"[^>]*height="400"/);
  assert.match(html, /alt="Pantalla \*\*nueva\*\*"/);
  assert.match(html, /<figcaption>Pantalla <strong>nueva<\/strong><\/figcaption>/);
  assert.match(html, /Esta imagen no está disponible\./);
  assert.equal(html.match(/<img/g)?.length, 1);
});

test('the editor offers pictures and mentions only when it was given them', () => {
  const base = { page: { id: id(9), version: 1, parent_id: null, title: 'Nota', blocks: [block(1, 'image', 'pie', { image: id(5) })] }, save: async () => ({ ok: true as const }) };
  const without = renderToStaticMarkup(createElement(PageEditor, base));
  assert.doesNotMatch(without, /type="file"/);
  assert.match(without, /Esta imagen no está disponible\./);
  const withPictures = renderToStaticMarkup(createElement(PageEditor, {
    ...base, images: { [id(5)]: { url: 'https://x.test/a.webp', width: 10, height: 10 } }, uploadImage: async () => ({ ok: false as const, message: 'x' }),
  }));
  assert.match(withPictures, /<input[^>]*type="file"[^>]*accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(withPictures, /<img[^>]*class="page-block-image"[^>]*alt="pie"/);
});

test('comments show who wrote them, hide deletion from others and announce an empty thread', () => {
  const noop = async () => ({});
  const comments = [
    { id: id(1), author: 'Ana <b>', mine: false, body: 'Falta el precio\nde la fase 2', resolved: false, created_at: '2026-12-15T20:07:00Z' },
    { id: id(2), author: 'Tú', mine: true, body: 'Listo', resolved: true, created_at: '2026-12-15T21:00:00Z' },
  ];
  const html = renderToStaticMarkup(createElement(Comments, { pageId: id(9), comments, isAdmin: false, add: noop, change: noop }));
  assert.match(html, /Ana &lt;b&gt;/);
  assert.match(html, /15 dic 2026, 3:07 p\. m\./);
  assert.equal(html.match(/value="delete"/g)?.length, 1);
  assert.match(html, /aria-label="Resolver el comentario de Ana &lt;b&gt;"/);
  assert.match(html, /aria-label="Reabrir el comentario de Tú"/);
  assert.match(html, /maxLength="2000"/);
  const admin = renderToStaticMarkup(createElement(Comments, { pageId: id(9), comments, isAdmin: true, add: noop, change: noop }));
  assert.equal(admin.match(/value="delete"/g)?.length, 2);
  assert.match(renderToStaticMarkup(createElement(Comments, { pageId: id(9), comments: [], isAdmin: false, add: noop, change: noop })), /Nadie ha comentado esta nota\./);
});

test('moments are shown in Bogotá time and bad values do not crash', () => {
  assert.equal(formatMoment('2026-12-15T20:07:00Z'), '15 dic 2026, 3:07 p. m.');
  assert.equal(formatMoment('2026-01-01T03:30:00Z'), '31 dic 2025, 10:30 p. m.');
  for (const value of [null, undefined, '', 'nope']) assert.equal(formatMoment(value), '');
});

test('history, comments and pictures are read-only tables written by guarded functions', () => {
  for (const table of ['organization_page_versions', 'organization_page_comments', 'organization_page_images']) {
    assert.match(sql9, new RegExp(`alter table public\\.${table} enable row level security`));
    assert.match(sql9, new RegExp(`revoke all on (table )?public\\.${table} from (public, )?anon`));
    assert.doesNotMatch(sql9, new RegExp(`grant[^;]*(insert|update|delete)[^;]*on (table )?public\\.${table} to authenticated`));
  }
  assert.match(sql9, /can_read_organization_page/);
  for (const fn of ['add_organization_page_comment', 'resolve_organization_page_comment', 'delete_organization_page_comment']) {
    assert.match(sql9, new RegExp(`function public\\.${fn}\\([^)]*\\)[\\s\\S]*?security definer set search_path = pg_catalog, public`));
    assert.match(sql9, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public`));
  }
  assert.match(sql9, /'note-images'/);
  assert.match(sql9, /image\/webp/);
  assert.match(sql9, /interval '10 minutes'/);
});

test('history and comments stay hidden until the database has them, and restore keeps a copy', () => {
  const detail = source('../app/admin/(app)/notes/[id]/page.tsx');
  assert.match(detail, /uploadImage=\{images === null \? undefined : addNoteImage\}/);
  assert.match(detail, /comments === null \? null/);
  const extras = source('../lib/admin/note-extras.ts');
  assert.match(extras, /import 'server-only'/);
  assert.doesNotMatch(extras, /createAdminClient/);
  const actions = source('../app/admin/(app)/notes/actions.ts');
  assert.match(actions, /snapshot: true/);
  assert.match(actions, /processTaskImage/);
  assert.match(actions, /MAX_NOTE_IMAGES/);
  const history = source('../app/admin/(app)/notes/[id]/history/page.tsx');
  assert.match(history, /if \(!isUuid\(id\) \|\| \(selected !== undefined && !isUuid\(selected\)\)\) notFound\(\)/);
});
