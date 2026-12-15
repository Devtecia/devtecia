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

const MARKERS = { bold: '**', italic: '*', code: '`', strike: '~~' } as const;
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

/** Drag and drop: places a block right before or after another one. */
export function moveBlockTo(blocks: PageBlock[], id: string, targetId: string, after: boolean): Edit {
  const moving = blocks.find(block => block.id === id);
  if (!moving || id === targetId || indexOf(blocks, targetId) < 0) return { blocks };
  const rest = blocks.filter(block => block.id !== id);
  const at = indexOf(rest, targetId) + (after ? 1 : 0);
  const next = [...rest.slice(0, at), moving, ...rest.slice(at)];
  return next.every((block, index) => block === blocks[index]) ? { blocks } : { blocks: next, focus: { id, at: -1 } };
}

/** Reads one pasted line the way markdown would: headings, lists, tasks, quotes and rules. */
export function parsePastedLine(line: string): { type: BlockType; text: string; checked?: boolean } {
  const text = line.trim();
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(text)) return { type: 'divider', text: '' };
  const task = /^(?:[-*+] )?\[( |x|X)?\] (.*)$/.exec(text);
  if (task) return { type: 'checklist', text: task[2], ...(task[1]?.toLowerCase() === 'x' ? { checked: true } : {}) };
  const heading = /^(#{1,6}) (.*)$/.exec(text);
  if (heading) return { type: heading[1].length === 1 ? 'heading1' : 'heading2', text: heading[2] };
  const bullet = /^[-*+•] (.*)$/.exec(text);
  if (bullet) return { type: 'bullet', text: bullet[1] };
  const quote = /^> ?(.*)$/.exec(text);
  if (quote) return { type: 'quote', text: quote[1] };
  return { type: 'paragraph', text };
}

/**
 * Pasting several lines makes one block per line instead of one long block. The first line joins
 * the text before the caret and whatever followed the caret ends up after the last pasted line.
 * Returns null for a single line, so the browser pastes it as usual.
 */
export function pasteLines(blocks: PageBlock[], id: string, start: number, end: number, pasted: string): Edit | null {
  const index = indexOf(blocks, id);
  const lines = pasted.replace(/\r\n?/g, '\n').split('\n').filter(line => line.trim() !== '');
  if (index < 0 || lines.length < 2 || blocks[index].type === 'divider') return null;
  const block = blocks[index];
  const before = block.text.slice(0, start);
  const after = block.text.slice(end);
  const room = MAX_BLOCKS - blocks.length;
  // Lines that do not fit as blocks stay together in the last one.
  const kept = lines.length - 1 > room ? [...lines.slice(0, room), lines.slice(room).join('\n')] : lines;

  const parsed = kept.map(parsePastedLine);
  const emptyLine = block.type === 'paragraph' && before === '';
  const first: PageBlock = emptyLine
    ? { ...convertBlock(block, parsed[0].type, parsed[0].text), ...(parsed[0].checked ? { checked: true } : {}) }
    : { ...block, text: before + kept[0].trim() };
  const added = parsed.slice(1).map(line => ({ ...createBlock(line.type, line.text), ...(line.checked ? { checked: true } : {}) }));
  const items = [first, ...added].map(item => item.text.length > MAX_BLOCK_TEXT ? { ...item, text: item.text.slice(0, MAX_BLOCK_TEXT) } : item);

  let lastText = items.length - 1;
  while (lastText > 0 && items[lastText].type === 'divider') lastText -= 1;
  const tail = items[lastText];
  const caret = tail.type === 'divider' ? 0 : tail.text.length;
  if (tail.type !== 'divider') items[lastText] = { ...tail, text: (tail.text + after).slice(0, MAX_BLOCK_TEXT) };
  return { blocks: replaceAt(blocks, index, ...items), focus: { id: tail.id, at: caret } };
}

/** Fresh ids for a copy of a note. */
export const cloneBlocks = (blocks: PageBlock[]): PageBlock[] => blocks.map(block => ({ ...block, id: crypto.randomUUID() }));
