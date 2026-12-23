// Pure helpers for the leads follow up at /admin/leads: labels, filter and input validation.
import { isUuid } from './task-input';

export const LEAD_STATUSES = { nuevo: 'Nuevo', contactado: 'Contactado', propuesta: 'Propuesta', ganado: 'Ganado', descartado: 'Descartado' } as const;
export type LeadStatus = keyof typeof LEAD_STATUSES;

export const LEAD_EMAIL_STATUSES = { pending: 'Sin confirmar', sent: 'Enviado', failed: 'Falló', not_configured: 'No configurado' } as const;
export type LeadEmailStatus = keyof typeof LEAD_EMAIL_STATUSES;

// Same keys and Spanish labels as the contact form email (lib/contact.mjs).
export const LEAD_INTERESTS: Record<string, string> = {
  operations: 'Salir de Excel', automation: 'Automatizar tareas repetidas', integrations: 'Conectar mis herramientas', other: 'Un software a mi medida u otra cosa',
};

export type Lead = {
  id: string; name: string; email: string; phone: string; company: string; interest: string | null; message: string; locale: string;
  utm_source: string; utm_medium: string; utm_campaign: string; utm_content: string; utm_term: string; fbclid: string; gclid: string;
  angle: string; referrer: string; landing: string;
  status: LeadStatus; note: string; email_status: LeadEmailStatus; created_at: string; updated_at: string;
};
export type LeadSummary = Pick<Lead, 'id' | 'name' | 'email' | 'company' | 'interest' | 'utm_source' | 'utm_campaign' | 'angle' | 'referrer' | 'status' | 'email_status' | 'created_at'>;

export const NOTE_MAX = 4000;
export type LeadUpdate = { id: string; status: LeadStatus; note: string };
export type LeadErrors = Partial<Record<'status' | 'note', string>>;

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

export const isLeadStatus = (value: unknown): value is LeadStatus => typeof value === 'string' && Object.hasOwn(LEAD_STATUSES, value);

/** Only the status and the note can change; what the visitor sent is never edited. */
export function parseLeadUpdate(raw: unknown): { ok: true; value: LeadUpdate } | { ok: false; errors: LeadErrors; missing?: true } {
  const source = object(raw);
  if (!isUuid(source.id)) return { ok: false, errors: {}, missing: true };
  const status = text(source.status);
  // Line breaks are kept as typed; other control characters are dropped.
  const note = typeof source.note === 'string' ? source.note.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim() : '';
  const errors: LeadErrors = {};
  if (!isLeadStatus(status)) errors.status = 'Elige un estado.';
  if (note.length > NOTE_MAX) errors.note = `La nota admite hasta ${NOTE_MAX} caracteres.`;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { id: source.id, status: status as LeadStatus, note } };
}

export type LeadFilter = { status: LeadStatus | 'todos' };

/** `?estado=` in the list URL. Anything unknown shows every lead. */
export function parseLeadFilter(raw: Record<string, string | string[] | undefined>): LeadFilter {
  return { status: isLeadStatus(raw.estado) ? raw.estado : 'todos' };
}

/** Where the lead came from, in one line: source, campaign and angle; otherwise the referring site; otherwise direct. */
export function leadSource(lead: Pick<Lead, 'utm_source' | 'utm_campaign' | 'angle' | 'referrer'>): string {
  const parts = [lead.utm_source, lead.utm_campaign, lead.angle ? `ángulo ${lead.angle}` : ''].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  try {
    if (lead.referrer) return new URL(lead.referrer).hostname;
  } catch { /* an unparseable referrer is shown as direct */ }
  return 'Directo';
}

/** The email never reached the team, so the panel is the only place this contact exists. */
export const needsAttention = (lead: Pick<Lead, 'email_status'>) => lead.email_status === 'failed' || lead.email_status === 'not_configured';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** "9 ene 2027, 14:05" in the team's time zone. Built from parts so the server and every browser print the same text. */
export function formatLeadDate(iso: string | null | undefined, timeZone = 'America/Bogota'): string {
  const time = Date.parse(iso ?? '');
  if (!Number.isFinite(time)) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(time)).map(part => [part.type, part.value]));
  return `${Number(parts.day)} ${MONTHS[Number(parts.month) - 1]} ${parts.year}, ${parts.hour}:${parts.minute}`;
}
