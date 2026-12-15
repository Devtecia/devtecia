'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import {
  blocksToSave, changeText, ensureContent, formatSelection, hiddenBlocks, indentBlock, insertImage, insertMention, joinWithPrevious, mentionQuery, moveBlock, moveBlockTo, normalizeIndents,
  numberBlocks, pasteLines, removeBlock, setBlockType, slashOptions, slashQuery, splitBlock,
  type Edit, type Focus, type InlineFormat,
} from '../../../../../lib/admin/page-editing';
import {
  BLOCK_TYPES, MAX_BLOCK_TEXT, MAX_TITLE, mentionOptions, noteHref, staffHref, type BlockType, type MentionTarget, type MoveTarget, type PageBlock,
} from '../../../../../lib/admin/pages-input';
import { compressTaskImage } from '../../../../../lib/admin/task-image-client';
import type { SavePageResult } from '../actions';
import { InlineText } from '../inline-text';

type Props = {
  page: { id: string; version: number; parent_id: string | null; title: string; icon?: string | null; blocks: PageBlock[] };
  save: (input: { pageId: string; version: number; parentId: string | null; title: string; icon: string | null; blocks: unknown }) => Promise<SavePageResult>;
  /** Milliseconds of quiet before changes are saved. */
  autosaveDelay?: number;
  /** Notes this one can be moved into. Omit to hide the move control. */
  moveTargets?: MoveTarget[];
  /** Notes and people offered when typing "@". */
  mentionTargets?: MentionTarget[];
  /** Pictures already in the note, by id. */
  images?: Record<string, EditorImage>;
  /** Stores a picture. Omit when pictures are not available, which hides the option. */
  uploadImage?: (pageId: string, form: FormData) => Promise<{ ok: true; id: string; image: EditorImage } | { ok: false; message: string }>;
  /** Shrinks a picture before sending it (replaced in tests). */
  prepareImage?: (file: File) => Promise<File>;
};
type EditorImage = { url: string; width: number; height: number };
type Status = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

const PLACEHOLDERS: Record<BlockType, string> = {
  paragraph: 'Escribe, o pulsa / para elegir un bloque', heading1: 'Título', heading2: 'Subtítulo', heading3: 'Título pequeño', bullet: 'Lista',
  numbered: 'Lista', checklist: 'Por hacer', toggle: 'Desplegable', quote: 'Cita', callout: 'Algo que destacar', code: 'Código', image: 'Escribe un pie de foto', divider: '',
};
const ICONS = ['📌', '📝', '📄', '📚', '📁', '🗂️', '✅', '🎯', '💡', '🚀', '⭐', '🔥', '⚙️', '🛠️', '🧩', '🔒', '🔑', '💰', '🧾', '📊', '📈', '📅', '⏰', '📣',
  '💬', '👥', '🤝', '🧑‍💻', '🎨', '🖥️', '📱', '🌐', '🛒', '📦', '🚚', '🏠', '🎓', '❓', '⚠️', '❤️'];
const TOGGLES_KEY = 'devtecia.notes.toggles';
const FORMAT_KEYS: Record<string, InlineFormat> = { b: 'bold', i: 'italic', e: 'code', k: 'link' };
const TOOLBAR: { format: InlineFormat; label: string; mark: string }[] = [
  { format: 'bold', label: 'Negrita', mark: 'B' }, { format: 'italic', label: 'Cursiva', mark: 'I' }, { format: 'strike', label: 'Tachado', mark: 'S' },
  { format: 'code', label: 'Código', mark: '<>' }, { format: 'link', label: 'Enlace', mark: '🔗' },
];
const HISTORY_LIMIT = 200;
const TYPING_PAUSE = 700;
const fit = (area: HTMLTextAreaElement) => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight}px`; };
const STATUS_TEXT: Record<Status, string> = { saved: 'Guardado', dirty: 'Sin guardar', saving: 'Guardando…', error: 'No se guardó', conflict: 'No se guardó' };

export default function PageEditor({ page, save, autosaveDelay = 1200, moveTargets, mentionTargets = [], images = {}, uploadImage, prepareImage = compressTaskImage }: Props) {
  const [title, setTitle] = useState(page.title);
  const [blocks, setBlocks] = useState<PageBlock[]>(() => ensureContent(page.blocks));
  const [status, setStatus] = useState<Status>('saved');
  const [error, setError] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);
  const [slash, setSlash] = useState<{ id: string; index: number; closed?: boolean } | null>(null);
  const [mention, setMention] = useState<{ id: string; from: number; query: string; index: number } | null>(null);
  const [pictures, setPictures] = useState(images);
  const [upload, setUpload] = useState<{ busy: boolean; message?: string }>({ busy: false });
  const fileRef = useRef<HTMLInputElement>(null);
  const pictureFor = useRef<string | null>(null);
  const [parentId, setParentId] = useState(page.parent_id);
  const [icon, setIcon] = useState<string | null>(page.icon ?? null);
  const [picking, setPicking] = useState(false);
  // Which toggles are closed is a personal view of the note, so it stays on this device.
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const [selection, setSelection] = useState<{ id: string; start: number; end: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);

  const listRef = useRef<HTMLOListElement>(null);
  const focusRef = useRef<Focus | null>(null);
  const latest = useRef({ title, blocks, parentId, icon });
  latest.current = { title, blocks, parentId, icon };
  // Undo history of the blocks. A burst of typing in one block counts as a single step.
  const history = useRef<{ past: PageBlock[][]; future: PageBlock[][]; key: string; at: number }>({ past: [], future: [], key: '', at: 0 });
  // The stored version only advances with this editor's own saves. Taking it from refreshed props
  // would let a save overwrite someone else's edit without the conflict being noticed.
  const version = useRef(page.version);
  const saving = useRef(false);
  const again = useRef(false);

  const persist = useCallback(async () => {
    if (saving.current) { again.current = true; return; }
    const snapshot = latest.current;
    if (!snapshot.title.trim()) { setStatus('error'); setError('Escribe un título para guardar la nota.'); return; }
    saving.current = true;
    setStatus('saving');
    let outcome: SavePageResult;
    try {
      outcome = await save({ pageId: page.id, version: version.current, parentId: snapshot.parentId, title: snapshot.title, icon: snapshot.icon, blocks: blocksToSave(snapshot.blocks) });
    } catch {
      outcome = { ok: false, message: 'No pudimos guardar. Revisa tu conexión.' };
    }
    saving.current = false;
    if (!outcome.ok) {
      again.current = false;
      setStatus(outcome.conflict ? 'conflict' : 'error');
      setError(outcome.message);
      return;
    }
    version.current += 1;
    setError('');
    const changedMeanwhile = again.current || latest.current.title !== snapshot.title || latest.current.blocks !== snapshot.blocks || latest.current.parentId !== snapshot.parentId || latest.current.icon !== snapshot.icon;
    again.current = false;
    if (changedMeanwhile) void persist(); else setStatus('saved');
  }, [page.id, save]);

  // Save after a short pause in typing.
  useEffect(() => {
    if (status !== 'dirty') return;
    const timer = setTimeout(() => { void persist(); }, autosaveDelay);
    return () => clearTimeout(timer);
  }, [status, title, blocks, parentId, icon, autosaveDelay, persist]);

  // Warn before leaving while something is not stored yet.
  useEffect(() => {
    if (status === 'saved') return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [status]);

  // Grow each text area to fit its content, then place the caret where the last edit asked.
  useEffect(() => {
    for (const area of listRef.current?.querySelectorAll('textarea') ?? []) fit(area);
    const target = focusRef.current;
    if (!target) return;
    focusRef.current = null;
    const element = document.getElementById(`block-${target.id}`);
    element?.focus();
    if (element instanceof HTMLTextAreaElement) {
      const at = target.at < 0 ? element.value.length : Math.min(target.at, element.value.length);
      element.setSelectionRange(at, Math.min(target.end ?? at, element.value.length));
      fit(element);
    }
  }, [blocks]);

  useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(TOGGLES_KEY) ?? '[]');
      if (Array.isArray(stored)) setClosed(new Set(stored.filter(item => typeof item === 'string')));
    } catch { /* Storage can be unavailable; toggles simply start open. */ }
  }, []);
  const flip = (id: string) => {
    const next = new Set(closed);
    if (next.has(id)) next.delete(id); else next.add(id);
    setClosed(next);
    try { window.localStorage.setItem(TOGGLES_KEY, JSON.stringify([...next].slice(-500))); } catch { /* Not saved; fine. */ }
  };
  const hidden = useMemo(() => hiddenBlocks(blocks, closed), [blocks, closed]);
  const numbers = useMemo(() => numberBlocks(blocks), [blocks]);
  const shown = useMemo(() => blocks.filter(block => !hidden.has(block.id)), [blocks, hidden]);

  // Close the block menu when clicking elsewhere.
  useEffect(() => {
    if (!menuId) return;
    const close = (event: MouseEvent) => { if (!(event.target as Element).closest?.('.page-block-menu, .page-block-handle')) setMenuId(null); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuId]);

  const touch = () => { if (status !== 'conflict') setStatus('dirty'); };
  /** `typingKey` groups consecutive keystrokes in one block into a single undo step. */
  const apply = (edit: Edit | null, typingKey = '') => {
    if (!edit) return;
    if (edit.focus) focusRef.current = edit.focus;
    const next = edit.blocks === blocks ? blocks : normalizeIndents(edit.blocks);
    if (next !== blocks) {
      const log = history.current;
      const now = Date.now();
      if (!typingKey || typingKey !== log.key || now - log.at > TYPING_PAUSE) log.past = [...log.past.slice(-HISTORY_LIMIT + 1), blocks];
      log.future = [];
      log.key = typingKey;
      log.at = now;
      setBlocks(next);
      touch();
    }
    else if (edit.focus) setBlocks([...blocks]);
  };
  const travel = (direction: 'undo' | 'redo', currentId: string) => {
    const log = history.current;
    const [from, to] = direction === 'undo' ? [log.past, log.future] : [log.future, log.past];
    const target = from.pop();
    if (!target) return;
    to.push(blocks);
    log.key = '';
    const keep = target.find(block => block.id === currentId) ?? target[Math.min(blocks.findIndex(block => block.id === currentId), target.length - 1)] ?? target[target.length - 1];
    focusRef.current = { id: keep.id, at: -1 };
    setSelection(null);
    setSlash(null);
    setBlocks(target);
    touch();
  };
  const focusBlock = (id: string | undefined, at: number) => { if (id) { focusRef.current = { id, at }; setBlocks([...blocks]); } };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement | HTMLDivElement>, block: PageBlock, index: number) => {
    if (event.nativeEvent.isComposing) return;
    const area = event.currentTarget instanceof HTMLTextAreaElement ? event.currentTarget : null;
    const start = area?.selectionStart ?? 0;
    const end = area?.selectionEnd ?? 0;

    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (command && key === 's') { event.preventDefault(); void persist(); return; }
    if (command && !event.altKey && (key === 'z' || key === 'y')) {
      event.preventDefault();
      travel(key === 'y' || event.shiftKey ? 'redo' : 'undo', block.id);
      return;
    }
    const format = command && !event.altKey && !event.shiftKey ? FORMAT_KEYS[key] : undefined;
    // Ctrl+K only makes a link when text is selected; otherwise it is left for the quick search.
    if (format && area && (format !== 'link' || start !== end)) { event.preventDefault(); apply(formatSelection(blocks, block.id, start, end, format)); return; }
    if (event.altKey && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      apply(moveBlock(blocks, block.id, event.key === 'ArrowUp' ? -1 : 1));
      return;
    }

    const found = mention?.id === block.id ? people(mention.query) : [];
    if (found.length) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setMention({ ...mention!, index: (Math.min(mention!.index, found.length - 1) + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length });
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); pickMention(block, found[Math.min(mention!.index, found.length - 1)]); return; }
      if (event.key === 'Escape') { event.preventDefault(); setMention(null); return; }
    }

    const options = slash?.id === block.id && !slash.closed ? typesFor(block.text) : [];
    if (options.length) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setSlash({ id: block.id, index: (Math.min(slash!.index, options.length - 1) + step + options.length) % options.length });
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        pickType(block, options[Math.min(slash!.index, options.length - 1)].type);
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); setSlash({ ...slash!, closed: true }); return; }
    }

    if (event.key === 'Tab' && !command && !event.altKey) {
      event.preventDefault();
      if (block.type === 'code' && area) {
        // Inside code Tab types two spaces; nesting a code block is done from its menu.
        if (!event.shiftKey) apply({ blocks: blocks.map(item => item.id === block.id ? { ...item, text: `${item.text.slice(0, start)}  ${item.text.slice(end)}` } : item), focus: { id: block.id, at: start + 2 } }, `text:${block.id}`);
        return;
      }
      apply({ ...indentBlock(blocks, block.id, event.shiftKey ? -1 : 1), focus: { id: block.id, at: start, end } });
      return;
    }
    if (event.key === 'Enter' && block.type === 'code' && !command) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (block.type === 'toggle' && closed.has(block.id) && block.text === '') flip(block.id);
      apply(splitBlock(blocks, block.id, start, { toggleClosed: closed.has(block.id) }));
      return;
    }
    if (event.key === 'Backspace' && start === 0 && end === 0) {
      const edit = joinWithPrevious(blocks, block.id);
      if (edit) { event.preventDefault(); apply(edit); }
      return;
    }
    if (event.key === 'Delete' && (block.type === 'divider' || (block.type === 'image' && block.text === ''))) { event.preventDefault(); apply(removeBlock(blocks, block.id)); return; }
    // Arrows walk through what is on screen, skipping blocks folded inside a closed toggle.
    const place = shown.findIndex(item => item.id === block.id);
    if (event.key === 'ArrowUp' && start === 0 && end === 0 && place > 0) { event.preventDefault(); focusBlock(shown[place - 1].id, -1); return; }
    if (event.key === 'ArrowDown' && (!area || (start === area.value.length && end === start))) {
      if (place < shown.length - 1) { event.preventDefault(); focusBlock(shown[place + 1].id, 0); }
      // Code keeps Enter for itself, so the down arrow is the way out of a code block at the end of the note.
      else if (block.type === 'code') { event.preventDefault(); apply(splitBlock(blocks, block.id, 0)); }
    }
  };

  // "Imagen" is offered only when pictures can be stored.
  const typesFor = (text: string) => slashOptions(slashQuery(text) ?? '').filter(option => option.type !== 'image' || uploadImage);
  const people = (query: string) => mentionOptions(mentionTargets, query);

  const onText = (block: PageBlock, text: string, caret: number) => {
    setSlash(slashQuery(text) !== null ? { id: block.id, index: 0 } : null);
    const typed = block.type === 'code' || mentionTargets.length === 0 ? null : mentionQuery(text, caret);
    setMention(typed ? { id: block.id, from: typed.from, query: typed.query, index: 0 } : null);
    apply(changeText(blocks, block.id, text), `text:${block.id}`);
  };
  const pickMention = (block: PageBlock, target: MentionTarget) => {
    if (!mention) return;
    const label = target.kind === 'person' ? `@${target.label}` : `${target.icon ? `${target.icon} ` : ''}${target.label}`;
    setMention(null);
    apply(insertMention(blocks, block.id, mention.from, mention.from + 1 + mention.query.length, label, target.kind === 'person' ? staffHref(target.id) : noteHref(target.id)));
  };
  const pickType = (block: PageBlock, type: BlockType) => {
    setSlash(null);
    if (type !== 'image') { apply(setBlockType(blocks, block.id, type, '')); return; }
    // A picture needs a file first: the block is added once the file is stored.
    pictureFor.current = block.id;
    fileRef.current?.click();
  };
  const addPicture = async (file: File | null | undefined, blockId: string | null) => {
    if (!file || !uploadImage || upload.busy) return;
    setUpload({ busy: true });
    try {
      const form = new FormData();
      form.set('image', await prepareImage(file));
      const result = await uploadImage(page.id, form);
      if (!result.ok) { setUpload({ busy: false, message: result.message }); return; }
      setPictures(current => ({ ...current, [result.id]: result.image }));
      // Typing may have gone on while the picture travelled, so it lands in the blocks as they are now.
      const current = latest.current.blocks;
      const anchor = current.some(item => item.id === blockId) ? blockId! : current[current.length - 1].id;
      const edit = insertImage(current, anchor, result.id);
      if (edit.blocks === current) { setUpload({ busy: false, message: 'La nota ya tiene el máximo de bloques.' }); return; }
      history.current.past = [...history.current.past.slice(-HISTORY_LIMIT + 1), current];
      history.current.future = [];
      history.current.key = '';
      if (edit.focus) focusRef.current = edit.focus;
      setBlocks(normalizeIndents(edit.blocks));
      touch();
      setUpload({ busy: false });
    } catch (problem) {
      setUpload({ busy: false, message: problem instanceof Error && problem.message ? problem.message : 'No pudimos subir la imagen. Intenta de nuevo.' });
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    if (drag?.over) apply(moveBlockTo(blocks, drag.id, drag.over, drag.after === true));
    setDrag(null);
  };
  const move = (target: string | null) => {
    setMoving(false);
    if (target === parentId) return;
    setParentId(target);
    touch();
  };

  const last = blocks[blocks.length - 1];
  return (
    <div className="panel page-editor">
      <div className="page-editor-head">
        <button className="page-icon" type="button" data-empty={icon ? undefined : true} aria-haspopup="dialog" aria-expanded={picking}
          aria-label={icon ? `Ícono de la nota: ${icon}. Cambiar` : 'Agregar un ícono a la nota'} title={icon ? 'Cambiar ícono' : 'Agregar ícono'} onClick={() => setPicking(!picking)}>
          <span aria-hidden="true">{icon ?? '☺'}</span>
        </button>
        <label htmlFor="page-editor-title" className="visually-hidden">Título de la nota</label>
        <input id="page-editor-title" className="page-editor-title" value={title} maxLength={MAX_TITLE} autoComplete="off" placeholder="Sin título"
          onChange={event => { setTitle(event.target.value); touch(); }}
          onKeyDown={event => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void persist(); }
            else if ((event.key === 'Enter' || event.key === 'ArrowDown') && !event.nativeEvent.isComposing) { event.preventDefault(); focusBlock(blocks[0]?.id, 0); }
          }} />
        <p role="status" className={`page-editor-status page-editor-status--${status}`}>{STATUS_TEXT[status]}</p>
        {moveTargets ? (
          <button className="button button--small page-editor-move" type="button" aria-haspopup="dialog" aria-expanded={moving} onClick={() => setMoving(!moving)}>Mover</button>
        ) : null}
      </div>

      {picking ? (
        <div className="page-icons" role="dialog" aria-label="Elegir ícono" onKeyDown={event => { if (event.key === 'Escape') setPicking(false); }}>
          <div className="page-icons-grid">
            {ICONS.map((item, index) => (
              <button key={item} type="button" aria-label={`Usar ${item}`} aria-pressed={icon === item} autoFocus={index === 0}
                onClick={() => { setPicking(false); if (icon !== item) { setIcon(item); touch(); } }}>{item}</button>
            ))}
          </div>
          <div className="page-icons-foot">
            {icon ? <button className="button button--small" type="button" onClick={() => { setPicking(false); setIcon(null); touch(); }}>Quitar ícono</button> : null}
            <button className="button button--small" type="button" onClick={() => setPicking(false)}>Cerrar</button>
          </div>
        </div>
      ) : null}

      {moving && moveTargets ? (
        <div className="page-move" role="dialog" aria-label="Mover esta nota" onKeyDown={event => { if (event.key === 'Escape') setMoving(false); }}>
          <p>Mover dentro de</p>
          <ul>
            <li><button type="button" aria-current={parentId === null ? 'true' : undefined} onClick={() => move(null)} autoFocus>Nivel superior</button></li>
            {moveTargets.map(target => (
              <li key={target.id}>
                <button type="button" aria-current={parentId === target.id ? 'true' : undefined} style={{ paddingLeft: 10 + Math.min(target.depth, 8) * 14 }} onClick={() => move(target.id)}>{target.title}</button>
              </li>
            ))}
          </ul>
          <button className="button button--small" type="button" onClick={() => setMoving(false)}>Cancelar</button>
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="form-message form-message--error page-editor-error">
          <span>{error}</span>
          {status === 'conflict'
            ? <button className="button button--small" type="button" onClick={() => window.location.reload()}>Recargar</button>
            : <button className="button button--small" type="button" onClick={() => { void persist(); }}>Reintentar</button>}
        </div>
      ) : null}

      <ol className="page-blocks" ref={listRef}>
        {blocks.map((block, index) => {
          if (hidden.has(block.id)) return null;
          const position = `bloque ${index + 1}`;
          const folded = block.type === 'toggle' && closed.has(block.id);
          const options = slash?.id === block.id && !slash.closed ? typesFor(block.text) : [];
          const active = options.length ? Math.min(slash!.index, options.length - 1) : -1;
          const found = mention?.id === block.id ? people(mention.query) : [];
          const chosen = found.length ? Math.min(mention!.index, found.length - 1) : -1;
          const picture = block.type === 'image' && block.image ? pictures[block.image] : undefined;
          return (
            <li key={block.id} className={`page-block page-block--${block.type}`} data-checked={block.type === 'checklist' ? block.checked === true : undefined}
              style={block.indent ? { '--indent': block.indent } as CSSProperties : undefined}
              data-dragging={drag?.id === block.id || undefined} data-drop={drag?.over === block.id && drag.id !== block.id ? (drag.after ? 'after' : 'before') : undefined}
              onDragOver={event => {
                if (!drag) return;
                event.preventDefault();
                const box = event.currentTarget.getBoundingClientRect();
                const after = event.clientY > box.top + box.height / 2;
                if (drag.over !== block.id || drag.after !== after) setDrag({ id: drag.id, over: block.id, after });
              }}
              onDrop={onDrop}>
              <button className="page-block-handle" type="button" aria-label={`Opciones del ${position}`} aria-haspopup="menu" aria-expanded={menuId === block.id}
                title="Arrastra para mover, o haz clic para ver opciones" draggable
                onDragStart={event => {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', block.id);
                  const row = event.currentTarget.parentElement;
                  if (row) event.dataTransfer.setDragImage(row, 12, 16);
                  setMenuId(null);
                  setDrag({ id: block.id });
                }}
                onDragEnd={() => setDrag(null)}
                onClick={() => setMenuId(menuId === block.id ? null : block.id)}>
                <span aria-hidden="true">⋮⋮</span>
              </button>
              <div className="page-block-body">
                {block.type === 'checklist' ? (
                  <input type="checkbox" checked={block.checked === true} aria-label={`Marcar como hecho, ${position}`}
                    onChange={event => apply({ blocks: blocks.map(item => item.id === block.id ? { ...item, checked: event.target.checked } : item) })} />
                ) : null}
                {block.type === 'numbered' ? <span className="page-block-mark" aria-hidden="true">{numbers.get(block.id)}.</span> : null}
                {block.type === 'callout' ? <span className="page-block-mark" aria-hidden="true">💡</span> : null}
                {block.type === 'toggle' ? (
                  <button className="page-block-toggle" type="button" aria-expanded={!folded} aria-label={`${folded ? 'Desplegar' : 'Plegar'} ${position}`} onClick={() => flip(block.id)}>
                    <span aria-hidden="true">{folded ? '▸' : '▾'}</span>
                  </button>
                ) : null}
                {block.type === 'image' ? (
                  picture
                    ? <img className="page-block-image" src={picture.url} width={picture.width} height={picture.height} alt={block.text || 'Imagen de la nota'} loading="lazy" decoding="async" draggable={false} />
                    : <p className="page-block-image page-block-image--missing">Esta imagen no está disponible.</p>
                ) : null}
                {block.type === 'divider' ? (
                  <div id={`block-${block.id}`} className="page-block-divider" role="separator" tabIndex={0} aria-label={`Separador, ${position}. Suprimir para quitarlo.`}
                    onKeyDown={event => onKeyDown(event, block, index)}><hr /></div>
                ) : (
                  <div className="page-block-text">
                  <textarea id={`block-${block.id}`} value={block.text} rows={1} maxLength={MAX_BLOCK_TEXT} placeholder={PLACEHOLDERS[block.type]}
                    spellCheck={block.type === 'code' ? false : undefined}
                    aria-label={`${BLOCK_TYPES[block.type]}, ${position}`} aria-autocomplete={options.length ? 'list' : undefined}
                    aria-controls={options.length ? `slash-${block.id}` : undefined} aria-activedescendant={options.length ? `slash-${block.id}-${options[active].type}` : undefined}
                    onChange={event => onText(block, event.target.value, event.target.selectionStart)}
                    onKeyDown={event => onKeyDown(event, block, index)}
                    onFocus={event => fit(event.currentTarget)}
                    onSelect={event => {
                      const { selectionStart: from, selectionEnd: to } = event.currentTarget;
                      setSelection(from !== to ? { id: block.id, start: from, end: to } : null);
                    }}
                    onPaste={event => {
                      const pasted = [...event.clipboardData.files].find(file => file.type.startsWith('image/'));
                      if (pasted && uploadImage) { event.preventDefault(); void addPicture(pasted, block.id); return; }
                      const edit = pasteLines(blocks, block.id, event.currentTarget.selectionStart, event.currentTarget.selectionEnd, event.clipboardData.getData('text/plain'));
                      if (edit) { event.preventDefault(); apply(edit); }
                    }}
                    onBlur={() => { setSelection(null); setMention(null); if (slash?.id === block.id) setSlash({ ...slash, closed: true }); }} />
                    {/* Formatted view shown while the block is not being edited; the text area holds the markdown. */}
                    {block.type === 'code' ? null : <div className="page-block-preview" aria-hidden="true"><InlineText text={block.text} focusable={false} /></div>}
                  </div>
                )}
              </div>

              {selection?.id === block.id && block.type !== 'code' ? (
                <div className="page-format" role="toolbar" aria-label="Formato del texto seleccionado">
                  {TOOLBAR.map(item => (
                    // Mouse down is cancelled so the text keeps its selection while the button is used.
                    <button key={item.format} type="button" className={`page-format--${item.format}`} aria-label={item.label} title={item.label}
                      onMouseDown={event => { event.preventDefault(); apply(formatSelection(blocks, block.id, selection.start, selection.end, item.format)); }}>
                      <span aria-hidden="true">{item.mark}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              {options.length ? (
                <ul className="page-slash" id={`slash-${block.id}`} role="listbox" aria-label="Tipo de bloque">
                  {options.map((option, optionIndex) => (
                    <li key={option.type} id={`slash-${block.id}-${option.type}`} role="option" aria-selected={optionIndex === active}
                      onMouseDown={event => { event.preventDefault(); pickType(block, option.type); }}>
                      {option.label}
                    </li>
                  ))}
                </ul>
              ) : null}

              {found.length ? (
                <ul className="page-slash page-mentions" role="listbox" aria-label="Mencionar una nota o una persona">
                  {found.map((target, targetIndex) => (
                    <li key={`${target.kind}-${target.id}`} role="option" aria-selected={targetIndex === chosen}
                      onMouseDown={event => { event.preventDefault(); pickMention(block, target); }}>
                      <span aria-hidden="true">{target.kind === 'person' ? '@' : target.icon ?? '📄'}</span>
                      <span>{target.label}</span>
                      {target.detail ? <small>{target.detail}</small> : null}
                    </li>
                  ))}
                </ul>
              ) : null}

              {menuId === block.id ? (
                <div className="page-block-menu" role="menu" aria-label={`Opciones del ${position}`}
                  onKeyDown={event => { if (event.key === 'Escape') { setMenuId(null); focusBlock(block.id, -1); } }}>
                  {/* A picture cannot become text, nor text a picture, so neither is offered. */}
                  {block.type === 'image' ? null : (
                    <>
                      <p>Convertir en</p>
                      {(Object.keys(BLOCK_TYPES) as BlockType[]).filter(type => type !== 'image').map(type => (
                        <button key={type} type="button" role="menuitemradio" aria-checked={block.type === type}
                          onClick={() => { setMenuId(null); apply(setBlockType(blocks, block.id, type)); }}>{BLOCK_TYPES[type]}</button>
                      ))}
                      <hr />
                    </>
                  )}
                  <button type="button" role="menuitem" disabled={indentBlock(blocks, block.id, 1).blocks === blocks} onClick={() => { setMenuId(null); apply(indentBlock(blocks, block.id, 1)); }}>Meter un nivel</button>
                  <button type="button" role="menuitem" disabled={!block.indent} onClick={() => { setMenuId(null); apply(indentBlock(blocks, block.id, -1)); }}>Sacar un nivel</button>
                  <button type="button" role="menuitem" disabled={index === 0} onClick={() => { setMenuId(null); apply(moveBlock(blocks, block.id, -1)); }}>Subir</button>
                  <button type="button" role="menuitem" disabled={index === blocks.length - 1} onClick={() => { setMenuId(null); apply(moveBlock(blocks, block.id, 1)); }}>Bajar</button>
                  <button type="button" role="menuitem" className="page-block-menu-danger" onClick={() => { setMenuId(null); apply(removeBlock(blocks, block.id)); }}>Eliminar</button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      {uploadImage ? (
        <input ref={fileRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" tabIndex={-1} aria-label="Elegir una imagen para la nota"
          onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void addPicture(file, pictureFor.current); }} />
      ) : null}
      {upload.busy ? <p role="status" className="form-message page-editor-upload">Subiendo imagen…</p> : null}
      {upload.message ? (
        <div role="alert" className="form-message form-message--error page-editor-error">
          <span>{upload.message}</span>
          <button className="button button--small" type="button" onClick={() => setUpload({ busy: false })}>Cerrar</button>
        </div>
      ) : null}

      {/* Clicking the empty space under the content continues writing at the end. */}
      <div className="page-editor-tail" aria-hidden="true" onClick={() => {
        if (last.type === 'paragraph' && last.text === '') focusBlock(last.id, 0);
        else apply(splitBlock(blocks, last.id, last.text.length));
      }} />

      <p className="field-hint page-editor-help">
        Enter crea una línea nueva, <kbd>/</kbd> abre los tipos de bloque y <kbd>Tab</kbd> mete la línea un nivel. Atajos al empezar una línea: <kbd>#</kbd> título, <kbd>-</kbd> lista, <kbd>1.</kbd> numerada, <kbd>[]</kbd> tarea, <kbd>&gt;&gt;</kbd> desplegable, <kbd>&gt;</kbd> cita, <kbd>!</kbd> destacado, <kbd>```</kbd> código, <kbd>---</kbd> separador. <kbd>@</kbd> enlaza otra nota o menciona a alguien{uploadImage ? ', y puedes pegar una imagen o elegir Imagen en el menú' : ''}. Dentro del texto: <kbd>**negrita**</kbd>, <kbd>*cursiva*</kbd>, <kbd>`código`</kbd>, <kbd>~~tachado~~</kbd> y <kbd>[texto](enlace)</kbd>, o selecciona el texto para ver la barra de formato. Ctrl+Z deshace.
      </p>
    </div>
  );
}
