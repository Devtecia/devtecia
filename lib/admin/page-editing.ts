import { BLOCK_TYPES, MAX_BLOCK_TEXT, MAX_BLOCKS, MAX_INDENT, type BlockType, type PageBlock } from './pages-input';

// Pure editing operations for the page editor. Each returns the next blocks and where the
// caret should land, so the keyboard behavior can be tested without a browser.

/** `at: -1` means the end of the block. */
export type Focus = { id: string; at: number; end?: number };
export type Edit = { blocks: PageBlock[]; focus?: Focus };
type Parsed = { type: BlockType; text: string; checked?: boolean; indent?: number };

const level = (block: PageBlock | undefined) => block?.indent ?? 0;
const withIndent = <T extends PageBlock>(block: T, indent: number): T => {
  const { indent: _old, ...rest } = block;
  return (indent > 0 ? { ...rest, indent } : rest) as T;
};
const isList = (type: BlockType) => type === 'bullet' || type === 'numbered' || type === 'checklist';

export function createBlock(type: BlockType = 'paragraph', text = '', id: string = crypto.randomUUID(), indent = 0): PageBlock {
  return withIndent({ id, type, text: type === 'divider' ? '' : text, ...(type === 'checklist' ? { checked: false } : {}) }, indent);
}

/** A page always shows at least one line to type in. */
export const ensureContent = (blocks: PageBlock[]): PageBlock[] => blocks.length ? blocks : [createBlock()];

export function convertBlock(block: PageBlock, type: BlockType, text = block.text): PageBlock {
  const { checked, image: _image, ...rest } = block;
  return { ...rest, type, text: type === 'divider' ? '' : text, ...(type === 'checklist' ? { checked: checked ?? false } : {}) };
}

const SHORTCUTS: { pattern: RegExp; type: BlockType; checked?: boolean }[] = [
  { pattern: /^### /, type: 'heading3' },
  { pattern: /^## /, type: 'heading2' },
  { pattern: /^# /, type: 'heading1' },
  { pattern: /^[-*] /, type: 'bullet' },
  { pattern: /^1[.)] /, type: 'numbered' },
  { pattern: /^\[ ?\] /, type: 'checklist' },
  { pattern: /^\[x\] /i, type: 'checklist', checked: true },
  { pattern: /^>> /, type: 'toggle' },
  { pattern: /^> /, type: 'quote' },
  { pattern: /^! /, type: 'callout' },
];

/** Markdown-style prefixes typed at the start of a plain line, such as "# ", "- ", "1. ", "[] ", "> ", "---" or "```". */
export function matchShortcut(text: string): { type: BlockType; text: string; checked?: boolean } | null {
  if (text === '---') return { type: 'divider', text: '' };
  if (text === '```') return { type: 'code', text: '' };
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

/** Index right after the blocks nested under the one at `index` (those that follow with a deeper indent). */
export function subtreeEnd(blocks: PageBlock[], index: number): number {
  let end = index + 1;
  while (end < blocks.length && level(blocks[end]) > level(blocks[index])) end += 1;
  return end;
}

/** No block may sit more than one level deeper than the one above it. Returns the same array when nothing changes. */
export function normalizeIndents(blocks: PageBlock[]): PageBlock[] {
  let changed = false;
  let previous = -1;
  const next = blocks.map(block => {
    const wanted = Math.max(0, Math.min(level(block), previous + 1, MAX_INDENT));
    previous = wanted;
    if (wanted === level(block) && (block.indent === undefined || block.indent > 0)) return block;
    changed = true;
    return withIndent(block, wanted);
  });
  return changed ? next : blocks;
}

/** Tab and Shift+Tab: nests the block, and what hangs from it, one level deeper or shallower. */
export function indentBlock(blocks: PageBlock[], id: string, delta: 1 | -1): Edit {
  const index = indexOf(blocks, id);
  if (index < 0) return { blocks };
  const current = level(blocks[index]);
  const limit = index === 0 ? 0 : Math.min(MAX_INDENT, level(blocks[index - 1]) + 1);
  const wanted = Math.max(0, Math.min(current + delta, limit));
  if (wanted === current) return { blocks };
  const end = subtreeEnd(blocks, index);
  const shift = wanted - current;
  const next = blocks.map((block, position) => position >= index && position < end ? withIndent(block, Math.max(0, Math.min(MAX_INDENT, level(block) + shift))) : block);
  return { blocks: normalizeIndents(next) };
}

/** Ids of the blocks tucked inside a closed toggle. */
export function hiddenBlocks(blocks: PageBlock[], closed: ReadonlySet<string>): Set<string> {
  const hidden = new Set<string>();
  for (let index = 0; index < blocks.length; index += 1) {
    if (blocks[index].type !== 'toggle' || !closed.has(blocks[index].id) || hidden.has(blocks[index].id)) continue;
    for (let inner = index + 1; inner < subtreeEnd(blocks, index); inner += 1) hidden.add(blocks[inner].id);
  }
  return hidden;
}

/** The number each numbered item shows. Counting restarts when the run at that level is interrupted. */
export function numberBlocks(blocks: PageBlock[]): Map<string, number> {
  const numbers = new Map<string, number>();
  const counters: number[] = [];
  for (const block of blocks) {
    const depth = level(block);
    counters.length = Math.min(counters.length, depth + 1);
    if (block.type !== 'numbered') { counters[depth] = 0; continue; }
    counters[depth] = (counters[depth] ?? 0) + 1;
    numbers.set(block.id, counters[depth]);
  }
  return numbers;
}

/** Turns a block into another type. A divider gets a line after it so typing can continue. */
export function setBlockType(blocks: PageBlock[], id: string, type: BlockType, text?: string, checked?: boolean): Edit {
  const index = indexOf(blocks, id);
  if (index < 0) return { blocks };
  const converted = { ...convertBlock(blocks[index], type, text), ...(type === 'checklist' && checked ? { checked } : {}) };
  if (type !== 'divider') return { blocks: replaceAt(blocks, index, converted), focus: { id, at: 0 } };
  const next = blocks[index + 1];
  if (next && next.type !== 'divider') return { blocks: replaceAt(blocks, index, converted), focus: { id: next.id, at: 0 } };
  if (blocks.length >= MAX_BLOCKS) return { blocks: replaceAt(blocks, index, converted), focus: { id, at: 0 } };
  const line = createBlock('paragraph', '', undefined, level(converted));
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

/**
 * Enter. Splits the block at the caret and keeps its nesting. Lists continue; an empty list item,
 * quote, callout or toggle steps out one level and then becomes a plain line. An open toggle gets
 * its new line inside it. A code block is never split: the new line goes after it.
 */
export function splitBlock(blocks: PageBlock[], id: string, at: number, options: { toggleClosed?: boolean } = {}): Edit {
  const index = indexOf(blocks, id);
  if (index < 0) return { blocks };
  const block = blocks[index];
  const depth = level(block);
  const exits = isList(block.type) || block.type === 'quote' || block.type === 'callout' || block.type === 'toggle';
  if (exits && block.text === '') {
    const outdented = depth > 0 ? indentBlock(blocks, id, -1) : null;
    return outdented && outdented.blocks !== blocks ? { ...outdented, focus: { id, at: 0 } } : setBlockType(blocks, id, 'paragraph');
  }
  if (blocks.length >= MAX_BLOCKS) return { blocks };

  const whole = block.type === 'divider' || block.type === 'code' || block.type === 'image';
  const rest = whole ? '' : block.text.slice(at);
  const current = whole ? block : { ...block, text: block.text.slice(0, at) };
  if (block.type === 'toggle') {
    if (!options.toggleClosed) {
      const child = createBlock('paragraph', rest, undefined, Math.min(MAX_INDENT, depth + 1));
      return { blocks: replaceAt(blocks, index, current, child), focus: { id: child.id, at: 0 } };
    }
    // A closed toggle keeps its hidden content together: the new toggle goes after it.
    const sibling = createBlock('toggle', rest, undefined, depth);
    const end = subtreeEnd(blocks, index);
    return { blocks: [...blocks.slice(0, index), current, ...blocks.slice(index + 1, end), sibling, ...blocks.slice(end)], focus: { id: sibling.id, at: 0 } };
  }
  const next = createBlock(isList(block.type) ? block.type : 'paragraph', rest, undefined, depth);
  return { blocks: replaceAt(blocks, index, current, next), focus: { id: next.id, at: 0 } };
}

/** Backspace at the start: first drops the formatting, then the nesting, then joins with the block above. */
export function joinWithPrevious(blocks: PageBlock[], id: string): Edit | null {
  const index = indexOf(blocks, id);
  if (index < 0) return null;
  const block = blocks[index];
  // A picture is removed from its menu or with Delete, never by a stray Backspace in its caption.
  if (block.type === 'image') return null;
  if (block.type !== 'paragraph' && block.type !== 'divider') return setBlockType(blocks, id, 'paragraph');
  if (block.type === 'paragraph' && level(block) > 0) {
    const outdented = indentBlock(blocks, id, -1);
    if (outdented.blocks !== blocks) return { ...outdented, focus: { id, at: 0 } };
  }
  if (index === 0) return null;
  const previous = blocks[index - 1];
  if (block.type === 'divider') return { blocks: blocks.filter(item => item.id !== id), focus: { id: previous.id, at: -1 } };
  if (previous.type === 'divider') return { blocks: blocks.filter(item => item.id !== previous.id), focus: { id, at: 0 } };
  if (previous.type === 'image') return block.text === '' ? { blocks: blocks.filter(item => item.id !== id), focus: { id: previous.id, at: -1 } } : null;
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
  blocks.length === 1 && blocks[0].type === 'paragraph' && blocks[0].text === '' && !blocks[0].indent ? [] : normalizeIndents(blocks);

const MARKERS = { bold: '**', italic: '*', code: '`', strike: '~~' } as const;
export type InlineFormat = keyof typeof MARKERS | 'link';

/** Ctrl+B, Ctrl+I, Ctrl+E and Ctrl+K: wraps the selection in markdown, or removes the marks if already there. */
export function formatSelection(blocks: PageBlock[], id: string, start: number, end: number, format: InlineFormat): Edit {
  const index = indexOf(blocks, id);
  if (index < 0 || blocks[index].type === 'divider' || blocks[index].type === 'code') return { blocks };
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

/** Reads one pasted line the way markdown would: headings, lists, tasks, quotes and rules. Leading spaces nest it. */
export function parsePastedLine(line: string): Parsed {
  const lead = /^[ \t]*/.exec(line)![0];
  const indent = Math.min(MAX_INDENT, Math.floor(lead.replace(/\t/g, '  ').length / 2));
  const nested = <T extends Parsed>(parsed: T): T => indent > 0 ? { ...parsed, indent } : parsed;
  const text = line.trim();
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(text)) return { type: 'divider', text: '' };
  const task = /^(?:[-*+] )?\[( |x|X)?\] (.*)$/.exec(text);
  if (task) return nested({ type: 'checklist', text: task[2], ...(task[1]?.toLowerCase() === 'x' ? { checked: true } : {}) });
  const heading = /^(#{1,6}) (.*)$/.exec(text);
  if (heading) return { type: heading[1].length === 1 ? 'heading1' : heading[1].length === 2 ? 'heading2' : 'heading3', text: heading[2] };
  const bullet = /^[-*+•] (.*)$/.exec(text);
  if (bullet) return nested({ type: 'bullet', text: bullet[1] });
  const numbered = /^\d{1,3}[.)] (.*)$/.exec(text);
  if (numbered) return nested({ type: 'numbered', text: numbered[1] });
  const quote = /^> ?(.*)$/.exec(text);
  if (quote) return { type: 'quote', text: quote[1] };
  return { type: 'paragraph', text };
}

/** Pasted text as blocks: one per line, with ``` fences kept together as one code block. */
export function parsePasted(pasted: string): Parsed[] {
  const items: Parsed[] = [];
  let fence: string[] | null = null;
  for (const line of pasted.replace(/\r\n?/g, '\n').split('\n')) {
    if (line.trim().startsWith('```')) {
      if (fence) { items.push({ type: 'code', text: fence.join('\n') }); fence = null; } else fence = [];
      continue;
    }
    if (fence) fence.push(line);
    else if (line.trim() !== '') items.push(parsePastedLine(line));
  }
  if (fence?.length) items.push({ type: 'code', text: fence.join('\n') });
  return items;
}

const fromParsed = (parsed: Parsed, depth: number): PageBlock =>
  ({ ...createBlock(parsed.type, parsed.text, undefined, Math.min(MAX_INDENT, depth + (parsed.indent ?? 0))), ...(parsed.checked ? { checked: true } : {}) });

/**
 * Pasting several lines makes one block per line instead of one long block. The first line joins
 * the text before the caret and whatever followed the caret ends up after the last pasted line.
 * Returns null when there is a single plain line, or inside a code block, so the browser pastes as usual.
 */
export function pasteLines(blocks: PageBlock[], id: string, start: number, end: number, pasted: string): Edit | null {
  const index = indexOf(blocks, id);
  if (index < 0 || blocks[index].type === 'divider' || blocks[index].type === 'code' || blocks[index].type === 'image') return null;
  const parsed = parsePasted(pasted);
  if (parsed.length < 2 && parsed[0]?.type !== 'code') return null;
  const block = blocks[index];
  const before = block.text.slice(0, start);
  const after = block.text.slice(end);
  const room = MAX_BLOCKS - blocks.length;
  // Lines that do not fit as blocks stay together in the last one.
  const kept = parsed.length - 1 > room
    ? [...parsed.slice(0, room), { ...parsed[room], text: parsed.slice(room).map(item => item.text).join('\n') }]
    : parsed;

  const depth = level(block);
  const emptyLine = block.type === 'paragraph' && before === '';
  const first: PageBlock = emptyLine
    ? { ...convertBlock(block, kept[0].type, kept[0].text), ...(kept[0].checked ? { checked: true } : {}) }
    : { ...block, text: before + kept[0].text };
  const items = [first, ...kept.slice(1).map(item => fromParsed(item, depth))]
    .map(item => item.text.length > MAX_BLOCK_TEXT ? { ...item, text: item.text.slice(0, MAX_BLOCK_TEXT) } : item);

  let lastText = items.length - 1;
  while (lastText > 0 && items[lastText].type === 'divider') lastText -= 1;
  const tail = items[lastText];
  const caret = tail.type === 'divider' ? 0 : tail.text.length;
  if (tail.type !== 'divider') items[lastText] = { ...tail, text: (tail.text + after).slice(0, MAX_BLOCK_TEXT) };
  return { blocks: normalizeIndents(replaceAt(blocks, index, ...items)), focus: { id: tail.id, at: caret } };
}

/** Fresh ids for a copy of a note. */
export const cloneBlocks = (blocks: PageBlock[]): PageBlock[] => blocks.map(block => ({ ...block, id: crypto.randomUUID() }));

/** The "@text" being typed right before the caret, or null. `from` is where the "@" sits. */
export function mentionQuery(text: string, caret: number): { from: number; query: string } | null {
  const match = /(^|[\s(])@([^\s@()[\]]{0,40})$/.exec(text.slice(0, caret));
  return match ? { from: caret - match[2].length - 1, query: match[2] } : null;
}

/** Replaces the typed "@text" with a markdown link to a note or a person. */
export function insertMention(blocks: PageBlock[], id: string, from: number, to: number, label: string, href: string): Edit {
  const index = indexOf(blocks, id);
  if (index < 0 || blocks[index].type === 'divider' || blocks[index].type === 'code') return { blocks };
  const block = blocks[index];
  // Brackets and line breaks in a name would break the link, so they are dropped from its label.
  const link = `[${label.replace(/[[\]\n]/g, ' ').replace(/\s+/g, ' ').trim() || 'enlace'}](${href}) `;
  const text = block.text.slice(0, from) + link + block.text.slice(to);
  if (text.length > MAX_BLOCK_TEXT) return { blocks };
  return { blocks: replaceAt(blocks, index, { ...block, text }), focus: { id, at: from + link.length } };
}

/** Puts a stored picture into the note: in place of an empty line, otherwise right after the block. */
export function insertImage(blocks: PageBlock[], id: string, image: string): Edit {
  const index = indexOf(blocks, id);
  if (index < 0) return { blocks };
  const block = blocks[index];
  const picture: PageBlock = { ...createBlock('image', '', undefined, level(block)), image };
  // An empty line, or one still holding the "/imagen" that asked for the picture, becomes the picture.
  if (block.type === 'paragraph' && (block.text === '' || slashQuery(block.text) !== null)) return { blocks: replaceAt(blocks, index, { ...picture, id: block.id }), focus: { id: block.id, at: 0 } };
  if (blocks.length >= MAX_BLOCKS) return { blocks };
  return { blocks: [...blocks.slice(0, index + 1), picture, ...blocks.slice(index + 1)], focus: { id: picture.id, at: 0 } };
}
