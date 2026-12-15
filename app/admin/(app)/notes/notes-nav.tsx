'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildPageTree, pageAncestors, PAGE_SCOPES, type PageNode, type PageScope, type PageSummary, type SearchHit } from '../../../../lib/admin/pages-input';

export type NavPage = Pick<PageSummary, 'id' | 'title' | 'icon' | 'scope' | 'parent_id'>;
type Props = {
  pages: NavPage[];
  failed?: boolean;
  search: (query: string) => Promise<SearchHit[]>;
  /** Overrides the current path (tests). */
  pathname?: string;
};

const STORAGE_KEY = 'devtecia.notes.open';
const SECTIONS: { scope: PageScope; label: string; empty: string }[] = [
  { scope: 'shared', label: 'Compartidas', empty: 'Aún no hay notas del equipo.' },
  { scope: 'personal', label: 'Personales', empty: 'Aquí van tus notas privadas.' },
];
const asSummary = (page: NavPage): PageSummary => ({ ...page, owner_id: null, version: 1, archived_at: null, updated_at: '' });

export default function NotesNav({ pages, failed = false, search, pathname: pathnameOverride }: Props) {
  const pathname = usePathname() ?? pathnameOverride ?? '';
  const currentId = /^\/admin\/notes\/([0-9a-f-]{36})/i.exec(pathname)?.[1] ?? null;
  const summaries = useMemo(() => pages.map(asSummary), [pages]);
  const trail = useMemo(() => new Set(currentId ? pageAncestors(summaries, currentId).map(page => page.id) : []), [summaries, currentId]);

  const [open, setOpen] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(false);
  const [searching, setSearching] = useState(false);

  // Remember which branches were left open on this device.
  useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]');
      if (Array.isArray(stored)) setOpen(new Set(stored.filter(item => typeof item === 'string')));
    } catch { /* Storage can be unavailable; the tree still works. */ }
  }, []);
  const toggle = (id: string, expanded: boolean) => {
    const next = new Set(open);
    // A branch on the way to the current note is open by default, so closing it needs its own mark.
    if (expanded) { next.delete(id); next.add(`-${id}`); } else { next.add(id); next.delete(`-${id}`); }
    setOpen(next);
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next].slice(-500))); } catch { /* Not saved; fine. */ }
  };

  useEffect(() => setShown(false), [pathname]);

  // Ctrl+K opens the search unless something (the editor, with text selected) already used it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k' && !event.defaultPrevented) {
        event.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const branch = (nodes: PageNode[], depth: number) => (
    <ul className="notes-tree" role={depth === 0 ? undefined : 'group'}>
      {nodes.map(node => {
        const hasChildren = node.children.length > 0;
        const expanded = hasChildren && depth < 32 && !open.has(`-${node.id}`) && (open.has(node.id) || trail.has(node.id));
        return (
          <li key={node.id}>
            <div className="notes-row" data-current={node.id === currentId || undefined}>
              {hasChildren
                ? <button className="notes-toggle" type="button" aria-expanded={expanded} aria-label={`${expanded ? 'Contraer' : 'Desplegar'} ${node.title}`} onClick={() => toggle(node.id, expanded)}><span aria-hidden="true">{expanded ? '▾' : '▸'}</span></button>
                : <span className="notes-toggle notes-toggle--leaf" aria-hidden="true">·</span>}
              <a href={`/admin/notes/${node.id}`} aria-current={node.id === currentId ? 'page' : undefined}>{node.icon ? <span className="notes-icon" aria-hidden="true">{node.icon}</span> : null}{node.title}</a>
              <a className="notes-add" href={`/admin/notes/new?parent=${node.id}`} aria-label={`Nueva nota dentro de ${node.title}`} title="Nueva nota aquí dentro">+</a>
            </div>
            {expanded ? branch(node.children, depth + 1) : null}
          </li>
        );
      })}
    </ul>
  );

  return (
    <nav className="notes-nav" aria-label="Notas" data-shown={shown || undefined} data-searching={searching || undefined}>
      <div className="notes-nav-head">
        <button className="notes-nav-toggle" type="button" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Ocultar notas' : 'Ver todas las notas'}</button>
        <button className="notes-search-button" type="button" onClick={() => setSearching(true)}>
          <span>Buscar</span><kbd>Ctrl K</kbd>
        </button>
      </div>
      <div className="notes-nav-body">
        {failed ? <p className="notes-empty" role="alert">No pudimos cargar las notas.</p> : SECTIONS.map(section => {
          const nodes = buildPageTree(summaries.filter(page => page.scope === section.scope));
          return (
            <section key={section.scope} aria-label={`Notas ${section.label.toLocaleLowerCase('es')}`}>
              <div className="notes-section-head">
                <h2>{section.label}</h2>
                <a className="notes-add" href={`/admin/notes/new?scope=${section.scope}`} aria-label={`Nueva nota ${PAGE_SCOPES[section.scope].toLocaleLowerCase('es')}`} title="Nueva nota">+</a>
              </div>
              {nodes.length ? branch(nodes, 0) : <p className="notes-empty">{section.empty}</p>}
            </section>
          );
        })}
        <a className="notes-archived" href="/admin/notes?vista=archivadas">Archivadas</a>
      </div>
      {searching ? <NoteSearch search={search} onClose={() => setSearching(false)} /> : null}
    </nav>
  );
}

function NoteSearch({ search, onClose }: { search: Props['search']; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [active, setActive] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    const text = query.trim();
    if (!text) { setHits(null); return; }
    const id = ++request.current;
    const timer = setTimeout(async () => {
      const found = await search(text).catch(() => []);
      // Ignore answers to a query that is no longer on screen.
      if (id === request.current) { setHits(found); setActive(0); }
    }, 180);
    return () => clearTimeout(timer);
  }, [query, search]);

  return (
    <div className="notes-search-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="notes-search" role="dialog" aria-modal="true" aria-label="Buscar en las notas">
        <label className="visually-hidden" htmlFor="notes-search-input">Buscar en las notas</label>
        <input id="notes-search-input" type="search" value={query} maxLength={100} placeholder="Buscar por título o contenido" autoComplete="off" autoFocus
          role="combobox" aria-expanded={Boolean(hits?.length)} aria-controls="notes-search-results" aria-activedescendant={hits?.length ? `notes-hit-${hits[active].id}` : undefined}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); onClose(); }
            else if (hits?.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
            }
            else if (event.key === 'Enter' && hits?.length && !event.nativeEvent.isComposing) { event.preventDefault(); window.location.assign(`/admin/notes/${hits[active].id}`); }
          }} />
        <ul id="notes-search-results" role="listbox" aria-label="Resultados">
          {hits?.map((hit, index) => (
            <li key={hit.id} id={`notes-hit-${hit.id}`} role="option" aria-selected={index === active} onMouseEnter={() => setActive(index)}>
              <a href={`/admin/notes/${hit.id}`} tabIndex={-1}>
                <strong>{hit.icon ? `${hit.icon} ` : ''}{hit.title}</strong>
                <small>{PAGE_SCOPES[hit.scope]}</small>
                {hit.snippet ? <span>{hit.snippet}</span> : null}
              </a>
            </li>
          ))}
        </ul>
        <p className="notes-search-foot" role="status">
          {!query.trim() ? 'Escribe para buscar. Flechas para moverte, Enter para abrir.' : hits === null ? 'Buscando…' : hits.length === 0 ? 'Sin resultados.' : `${hits.length} ${hits.length === 1 ? 'resultado' : 'resultados'}`}
        </p>
      </div>
    </div>
  );
}
