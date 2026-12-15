import { BLOCK_TYPES, MAX_BLOCK_TEXT, MAX_BLOCKS, type BlockType, type PageBlock } from './pages-input';

// Pure editing operations for the page editor. Each returns the next blocks and where the
// caret should land, so the keyboard behavior can be tested without a browser.

/** `at: -1` means the end of the block. */
export type Focus = { id: string; at: number; end?: number };
export type Edit = { blocks: PageBlock[]; focus?: Focus };

export function createBlock(type: BlockType = 'paragraph', text = '', id: string = crypto.randomUUID()): PageBlock {
  return { id, type, text: type === 'divider' ? '' : text, ...(type === 'checklist' ? { checked: false } : {}) };
}

/** A page always shows at least one line to type in. */
export const ensureContent = (blocks: PageBlock[]): PageBlock[] => blocks.length ? blocks : [createBlock()];

export function convertBlock(block: PageBlock, type: BlockType, text = block.text): PageBlock {
  const { checked, ...rest } = block;
  return { ...rest, type, text: type === 'divider' ? '' : text, ...(type === 'checklist' ? { checked: checked ?? false } : {}) };
}

const SHORTCUTS: { pattern: RegExp; type: BlockType; checked?: boolean }[] = [
  { pattern: /^## /, type: 'heading2' },
  { pattern: /^# /, type: 'heading1' },
  { pattern: /^[-*] /, type: 'bullet' },
  { pattern: /^\[ ?\] /, type: 'checklist' },
  { pattern: /^\[x\] /i, type: 'checklist', checked: true },
  { pattern: /^> /, type: 'quote' },
];

/** Markdown-style prefixes typed at the start of a plain line: "# ", "## ", "- ", "[] ", "> ", "---". */
export function matchShortcut(text: string): { type: BlockType; text: string; checked?: boolean } | null {
  if (text === '---') return { type: 'divider', text: '' };
  for (const { pattern, type, checked } of SHORTCUTS) {
    const match = pattern.exec(text);
    if (match) return { type, text: text.slice(match[0].length), ...(checked ? { checked } : {}) };
  }
  return null;
}

const plain = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase();
/** The query typed after "/" when the block is being used to pick a type, or null. */
export const slashQuery = (text: string): string | null => /^\/[^\s/]*$/.test(text) ? text.slice(1) : null;
export function slashOptions(query: string): { type: BlockType; label: string }[] {
  const needle = plain(query);
  return (Object.entries(BLOCK_TYPES) as [BlockType, string][])
    .map(([type, label]) => ({ type, label }))
    .filter(option => plain(option.label).includes(needle) || option.type.startsWith(needle));
}

const indexOf = (blocks: PageBlock[], id: string) => blocks.findIndex(block => block.id === id);
const replaceAt = (blocks: PageBlock[], index: number, ...items: PageBlock[]) => [...blocks.slice(0, index), ...items, ...blocks.slice(index + 1)];

/** Turns a block into another type. A divider gets a line after it so typing can continue. */
export function setBlockType(blocks: PageBlock[], id: string, type: BlockType, text?: string, checked?: boolean): Edit {
  const index = indexOf(blocks, id);
  if (index < 0) return { blocks };
  const converted = { ...convertBlock(blocks[index], type, text), ...(type === 'checklist' && checked ? { checked } : {}) };
  if (type !== 'divider') return { blocks: replaceAt(blocks, index, converted), focus: { id, at: 0 } };
  const next = blocks[index + 1];
  if (next && next.type !== 'divider') return { blocks: replaceAt(blocks, index, converted), focus: { id: next.id, at: 0 } };
  if (blocks.length >= MAX_BLOCKS) return { blocks: replaceAt(blocks, index, converted), focus: { id, at: 0 } };
  const line = createBlock();
  return { blocks: replaceAt(blocks, index, converted, line), focus: { id: line.id, at: 0 } };
}

/** Applies typed text, converting a plain line when it starts with a shortcut. */
export function changeText(blocks: PageBlock[], id: string, text: string): Edit {
  const index = indexOf(blocks, id);
  if (index < 0) return { blocks };
  const block = blocks[index];
  const shortcut = block.type === 'paragraph' ? matchShortcut(text) : null;
  if (shortcut) return setBlockType(blocks, id, shortcut.type, shortcut.text, shortcut.checked);
  return { blocks: replaceAt(blocks, index, { ...block, text }) };
}

/** Enter: splits the block at the caret. An empty list item or quote becomes a plain line instead. */
export function splitBlock(blocks: PageBlock[], id: string, at: number): Edit {
  const index = indexOf(blocks, id);
  if (index < 0) return { blocks };
  const block = blocks[index];
  const list = block.type === 'bullet' || block.type === 'checklist';
  if ((list || block.type === 'quote') && block.text === '') return setBlockType(blocks, id, 'paragraph');
  if (blocks.length >= MAX_BLOCKS) return { blocks };
  const next = createBlock(list ? block.type : 'paragraph', block.type === 'divider' ? '' : block.text.slice(at));
  const current = block.type === 'divider' ? block : { ...block, text: block.text.slice(0, at) };
  return { blocks: replaceAt(blocks, index, current, next), focus: { id: next.id, at: 0 } };
}

/** Backspace at the start: first drops the formatting, then joins with the block above. */
export function joinWithPrevious(blocks: PageBlock[], id: string): Edit | null {
  const index = indexOf(blocks, id);
  if (index < 0) return null;
  const block = blocks[index];
  if (block.type !== 'paragraph' && block.type !== 'divider') return setBlockType(blocks, id, 'paragraph');
  if (index === 0) return null;
  const previous = blocks[index - 1];
  if (block.type === 'divider') return { blocks: blocks.filter(item => item.id !== id), focus: { id: previous.id, at: -1 } };
  if (previous.type === 'divider') return { blocks: blocks.filter(item => item.id !== previous.id), focus: { id, at: 0 } };
  if (previous.text.length + block.text.length > MAX_BLOCK_TEXT) return null;
  const merged = { ...previous, text: previous.text + block.text };
  return { blocks: [...blocks.slice(0, index - 1), merged, ...blocks.slice(index + 1)], focus: { id: previous.id, at: previous.text.length } };
}

export function removeBlock(blocks: PageBlock[], id: string): Edit {
  const index = indexOf(blocks, id);
  if (index < 0) return { blocks };
  const rest = ensureContent(blocks.filter(block => block.id !== id));
  const neighbor = rest[Math.max(index - 1, 0)];
  return { blocks: rest, focus: { id: neighbor.id, at: -1 } };
}

export function moveBlock(blocks: PageBlock[], id: string, offset: -1 | 1): Edit {
  const index = indexOf(blocks, id);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= blocks.length) return { blocks };
  const next = [...blocks];
  [next[index], next[target]] = [next[target], next[index]];
  return { blocks: next, focus: { id, at: -1 } };
}

/** A lone empty line is what an untouched new page looks like: it is not worth storing. */
export const blocksToSave = (blocks: PageBlock[]): PageBlock[] =>
  blocks.length === 1 && blocks[0].type === 'paragraph' && blocks[0].text === '' ? [] : blocks;

const MARKERS = { bold: '**', italic: '*', code: '`' } as const;
export type InlineFormat = keyof typeof MARKERS | 'link';

/** Ctrl+B, Ctrl+I, Ctrl+E and Ctrl+K: wraps the selection in markdown, or removes the marks if already there. */
export function formatSelection(blocks: PageBlock[], id: string, start: number, end: number, format: InlineFormat): Edit {
  const index = indexOf(blocks, id);
  if (index < 0 || blocks[index].type === 'divider') return { blocks };
  const block = blocks[index];
  const { text } = block;
  const selected = text.slice(start, end);
  const done = (next: string, at: number, to: number): Edit =>
    next.length > MAX_BLOCK_TEXT ? { blocks } : { blocks: replaceAt(blocks, index, { ...block, text: next }), focus: { id, at, end: to } };

  if (format === 'link') {
    const label = selected || 'texto';
    const at = start + label.length + 3;
    return done(`${text.slice(0, start)}[${label}](https://)${text.slice(end)}`, at, at + 8);
  }
  const mark = MARKERS[format];
  const size = mark.length;
  const outside = text.slice(start - size, start) === mark && text.slice(end, end + size) === mark
    // A single asterisk next to the selection may be half of a bold mark: leave those alone.
    && (format !== 'italic' || (text[start - 2] !== '*' && text[end + 1] !== '*'));
  if (outside) return done(text.slice(0, start - size) + selected + text.slice(end + size), start - size, end - size);
  return done(text.slice(0, start) + mark + selected + mark + text.slice(end), start + size, end + size);
}
