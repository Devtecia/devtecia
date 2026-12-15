'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { BLOCK_TYPES, MAX_BLOCK_TEXT, MAX_BLOCKS, MAX_TITLE, type BlockType, type PageBlock } from '../../../../../lib/admin/pages-input';
import type { SavePageResult } from '../actions';

type Props = {
  page: { id: string; version: number; parent_id: string | null; title: string; blocks: PageBlock[] };
  save: (input: { pageId: string; version: number; parentId: string | null; title: string; blocks: unknown }) => Promise<SavePageResult>;
};

const PLACEHOLDERS: Record<BlockType, string> = {
  paragraph: 'Escribe aquí', heading1: 'Título de sección', heading2: 'Subtítulo', bullet: 'Elemento de la lista',
  checklist: 'Por hacer', quote: 'Cita o nota destacada', divider: '',
};
const newBlock = (type: BlockType): PageBlock => ({ id: crypto.randomUUID(), type, text: '', ...(type === 'checklist' ? { checked: false } : {}) });
const rowsFor = (text: string) => Math.min(Math.max(text.split('\n').length, 1), 24);

export default function PageEditor({ page, save }: Props) {
  const [title, setTitle] = useState(page.title);
  const [blocks, setBlocks] = useState<PageBlock[]>(page.blocks);
  const [dirty, setDirty] = useState(false);
  const [result, setResult] = useState<SavePageResult | null>(null);
  const [pending, startTransition] = useTransition();
  const focusId = useRef<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Grow each text area to fit its content (browsers without field-sizing need this).
  useEffect(() => {
    for (const area of listRef.current?.querySelectorAll('textarea') ?? []) {
      area.style.height = 'auto';
      area.style.height = `${area.scrollHeight + 2}px`;
    }
  }, [blocks]);

  // Move focus to a block that was just added.
  useEffect(() => {
    if (!focusId.current) return;
    document.getElementById(`block-${focusId.current}`)?.focus();
    focusId.current = null;
  }, [blocks]);

  const change = (next: PageBlock[]) => { setBlocks(next); setDirty(true); setResult(null); };
  const update = (id: string, patch: Partial<PageBlock>) => change(blocks.map(block => block.id === id ? { ...block, ...patch } : block));
  const setType = (id: string, type: BlockType) => change(blocks.map(block => {
    if (block.id !== id) return block;
    const { checked: _checked, ...rest } = block;
    return { ...rest, type, text: type === 'divider' ? '' : block.text, ...(type === 'checklist' ? { checked: block.checked ?? false } : {}) };
  }));
  const move = (index: number, offset: -1 | 1) => {
    const next = [...blocks];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    change(next);
  };
  const add = (type: BlockType, after?: number) => {
    if (blocks.length >= MAX_BLOCKS) return;
    const block = newBlock(type);
    focusId.current = block.id;
    const at = after === undefined ? blocks.length : after + 1;
    change([...blocks.slice(0, at), block, ...blocks.slice(at)]);
  };

  const submit = () => startTransition(async () => {
    const outcome = await save({ pageId: page.id, version: page.version, parentId: page.parent_id, title, blocks });
    setResult(outcome);
    // The action revalidates the route, so the next render already carries the new version.
    if (outcome.ok) setDirty(false);
  });

  const full = blocks.length >= MAX_BLOCKS;
  return (
    <form className="panel page-editor" onSubmit={event => { event.preventDefault(); submit(); }}>
      <div className="field">
        <label htmlFor="page-editor-title" className="visually-hidden">Título de la página</label>
        <input id="page-editor-title" className="page-editor-title" value={title} maxLength={MAX_TITLE} required autoComplete="off"
          onChange={event => { setTitle(event.target.value); setDirty(true); setResult(null); }} />
      </div>

      {blocks.length === 0 ? <p className="users-empty">Esta página está vacía. Agrega el primer bloque.</p> : (
        <ol className="page-blocks" ref={listRef}>
          {blocks.map((block, index) => {
            const position = `bloque ${index + 1}`;
            return (
              <li key={block.id} className={`page-block page-block--${block.type}`}>
                <div className="page-block-body">
                  {block.type === 'checklist' ? (
                    <input type="checkbox" checked={block.checked === true} aria-label={`Marcar como hecho, ${position}`}
                      onChange={event => update(block.id, { checked: event.target.checked })} />
                  ) : null}
                  {block.type === 'divider' ? <hr aria-label={`Separador, ${position}`} /> : (
                    <textarea id={`block-${block.id}`} value={block.text} rows={rowsFor(block.text)} maxLength={MAX_BLOCK_TEXT}
                      placeholder={PLACEHOLDERS[block.type]} aria-label={`${BLOCK_TYPES[block.type]}, ${position}`}
                      onChange={event => update(block.id, { text: event.target.value })}
                      onKeyDown={event => {
                        // Enter continues a list; Shift+Enter keeps a line break inside the block.
                        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && (block.type === 'bullet' || block.type === 'checklist')) {
                          event.preventDefault();
                          add(block.type, index);
                        }
                      }} />
                  )}
                </div>
                <div className="page-block-tools">
                  <select value={block.type} aria-label={`Tipo del ${position}`} onChange={event => setType(block.id, event.target.value as BlockType)}>
                    {Object.entries(BLOCK_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                  <button className="button button--small" type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Subir ${position}`}>↑</button>
                  <button className="button button--small" type="button" disabled={index === blocks.length - 1} onClick={() => move(index, 1)} aria-label={`Bajar ${position}`}>↓</button>
                  <button className="button button--small button--danger" type="button" onClick={() => change(blocks.filter(item => item.id !== block.id))} aria-label={`Eliminar ${position}`}>Quitar</button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="page-add" role="group" aria-label="Agregar bloque">
        <span>Agregar</span>
        {(Object.keys(BLOCK_TYPES) as BlockType[]).map(type => (
          <button key={type} className="button button--small" type="button" disabled={full} onClick={() => add(type)}>{BLOCK_TYPES[type]}</button>
        ))}
      </div>
      {full ? <p className="field-hint">Llegaste al máximo de {MAX_BLOCKS} bloques. Divide el contenido en subpáginas.</p> : null}

      {result && !result.ok ? <p role="alert" className="form-message form-message--error">{result.message}</p> : null}
      <div className="form-actions page-editor-foot">
        <p role="status" className="field-hint">{pending ? 'Guardando…' : dirty ? 'Tienes cambios sin guardar.' : result?.ok ? 'Cambios guardados.' : ''}</p>
        <button className="button button--primary" type="submit" disabled={pending || !dirty || !title.trim()} aria-busy={pending}>Guardar</button>
      </div>
    </form>
  );
}
