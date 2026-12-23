import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AdminSidebar from '../app/admin/(app)/admin-sidebar';
import { LeadMessage, LeadOrigin } from '../app/admin/(app)/leads/lead-detail';
import LeadForm from '../app/admin/(app)/leads/lead-form';
import LeadList from '../app/admin/(app)/leads/lead-list';
import {
  formatLeadDate, LEAD_EMAIL_STATUSES, LEAD_STATUSES, leadSource, needsAttention, parseLeadFilter, parseLeadUpdate, type Lead,
} from '../lib/admin/leads-input';
import type { AdminProfile } from '../lib/admin/session-types';

const sql = readFileSync(new URL('../supabase/migrations/0010_leads.sql', import.meta.url), 'utf8').toLowerCase();
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const ID = '6f1d2c3b-4a5e-4f60-8a71-9b2c3d4e5f60';
const lead = (overrides: Partial<Lead> = {}): Lead => ({
  id: ID, name: 'Ana Ruiz', email: 'ana@example.com', phone: '+57 300 123 4567', company: 'Acme', interest: 'operations',
  message: 'Necesitamos ordenar el inventario.\nHoy todo vive en Excel.', locale: 'es',
  utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'excel-oct', utm_content: 'ad-1', utm_term: '', fbclid: '', gclid: '',
  angle: 'excel', referrer: 'https://l.instagram.com/', landing: '/',
  status: 'nuevo', note: '', email_status: 'sent', created_at: '2027-01-09T19:05:00Z', updated_at: '2027-01-09T19:05:00Z', ...overrides,
});

// --- Migration (source assertions; it has not been applied to any database) ---

test('leads enable row level security and only active members read and update them', () => {
  assert.match(sql, /alter table public\.leads enable row level security/);
  assert.match(sql, /on public\.leads\s+for select to authenticated using \(public\.is_active_member\(\)\)/);
  assert.match(sql, /on public\.leads\s+for update to authenticated using \(public\.is_active_member\(\)\) with check \(public\.is_active_member\(\)\)/);
  assert.doesNotMatch(sql, /create policy[^;]*on public\.leads\s+for (insert|delete|all)/);
  assert.doesNotMatch(sql, /create policy[^;]*to (anon|public)/);
});

test('visitors get no access, the team edits only status and note, and the server inserts', () => {
  assert.match(sql, /revoke all on public\.leads from public, anon, authenticated/);
  assert.match(sql, /grant select on public\.leads to authenticated/);
  assert.match(sql, /grant update \(status, note\) on public\.leads to authenticated/);
  assert.doesNotMatch(sql, /grant[^;]*(insert|delete)[^;]*on public\.leads to authenticated/);
  assert.doesNotMatch(sql, /grant[^;]*to anon/);
  assert.match(sql, /grant all on public\.leads to service_role/);
});

test('the table holds the form, the attribution and the follow up, and never an ip or user agent', () => {
  for (const column of ['name', 'email', 'phone', 'company', 'interest', 'message', 'locale', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid', 'angle', 'referrer', 'landing', 'status', 'note', 'email_status', 'created_at', 'updated_at']) {
    assert.match(sql, new RegExp(`\\n  ${column} (text|timestamptz)`), column);
  }
  assert.match(sql, /status in \('nuevo', 'contactado', 'propuesta', 'ganado', 'descartado'\)/);
  assert.match(sql, /email_status in \('pending', 'sent', 'failed', 'not_configured'\)/);
  assert.match(sql, /before update on public\.leads\s+for each row execute function public\.touch_updated_at\(\)/);
  assert.doesNotMatch(sql, /\n\s+(ip|ip_address|user_agent|client_ip)\b/);
});

test('the panel and the database agree on the statuses', () => {
  for (const status of Object.keys(LEAD_STATUSES)) assert.ok(sql.includes(`'${status}'`), status);
  for (const status of Object.keys(LEAD_EMAIL_STATUSES)) assert.ok(sql.includes(`'${status}'`), status);
  // The server module that inserts uses the same email statuses.
  for (const status of Object.keys(LEAD_EMAIL_STATUSES)) assert.ok(source('../lib/lead-store.mjs').includes(`'${status}'`), status);
});

// --- Input ---

test('accepts a status change and a trimmed note that keeps its line breaks', () => {
  const parsed = parseLeadUpdate({ id: ID, status: 'contactado', note: '  Le escribí por WhatsApp.\r\nQuedamos el martes.\x00  ' });
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value, { id: ID, status: 'contactado', note: 'Le escribí por WhatsApp.\nQuedamos el martes.' });
  const empty = parseLeadUpdate({ id: ID, status: 'ganado' });
  assert.ok(empty.ok);
  assert.equal(empty.value.note, '');
});

test('rejects unknown statuses, long notes and ids that are not leads', () => {
  for (const status of ['', 'won', 'NUEVO', 'toString', 42, null]) {
    const parsed = parseLeadUpdate({ id: ID, status, note: '' });
    assert.ok(!parsed.ok, String(status));
    assert.match(parsed.errors.status ?? '', /Elige un estado/);
  }
  const long = parseLeadUpdate({ id: ID, status: 'nuevo', note: 'x'.repeat(4001) });
  assert.ok(!long.ok);
  assert.match(long.errors.note ?? '', /4000/);
  assert.ok(parseLeadUpdate({ id: ID, status: 'nuevo', note: 'x'.repeat(4000) }).ok);
  for (const raw of [null, 'texto', {}, { id: 'abc', status: 'nuevo' }, { id: `${ID}' or 1=1`, status: 'nuevo' }, { id: [ID], status: 'nuevo' }]) {
    const parsed = parseLeadUpdate(raw);
    assert.ok(!parsed.ok);
    assert.equal(parsed.missing, true);
  }
});

test('the filter accepts only known statuses', () => {
  assert.deepEqual(parseLeadFilter({ estado: 'propuesta' }), { status: 'propuesta' });
  for (const estado of [undefined, '', 'todos', 'won', ['nuevo'], 'constructor']) assert.deepEqual(parseLeadFilter({ estado }), { status: 'todos' });
});

test('describes the origin from the campaign, then the referrer, then direct', () => {
  assert.equal(leadSource(lead()), 'meta · excel-oct · ángulo excel');
  assert.equal(leadSource(lead({ utm_campaign: '', angle: '' })), 'meta');
  assert.equal(leadSource(lead({ utm_source: '', utm_campaign: '', angle: '' })), 'l.instagram.com');
  assert.equal(leadSource(lead({ utm_source: '', utm_campaign: '', angle: '', referrer: 'no es una url' })), 'Directo');
  assert.equal(leadSource(lead({ utm_source: '', utm_campaign: '', angle: '', referrer: '' })), 'Directo');
});

test('formats the arrival time in the team time zone', () => {
  assert.equal(formatLeadDate('2027-01-09T19:05:00Z'), '9 ene 2027, 14:05');
  assert.equal(formatLeadDate('2027-01-10T03:30:00Z'), '9 ene 2027, 22:30');
  assert.equal(formatLeadDate('nada'), '');
  assert.equal(formatLeadDate(null), '');
});

test('only an email that did not go out needs attention', () => {
  assert.deepEqual((['sent', 'pending', 'failed', 'not_configured'] as const).map(email_status => needsAttention({ email_status })), [false, false, true, true]);
});

// --- Interface ---

const profile = (role: AdminProfile['role']): AdminProfile => ({ id: 'u1', name: 'Luis Grajales', email: 'luis@devtecia.com', initials: 'LG', color: '#B8F23D', role, active: true });
const list = (leads: Lead[], status: Parameters<typeof LeadList>[0]['filter']['status'] = 'todos', limit = 200) =>
  renderToStaticMarkup(createElement(LeadList, { leads, filter: { status }, limit }));

test('everyone sees the contacts entry in the sidebar', () => {
  for (const role of ['admin', 'member'] as const) {
    const html = renderToStaticMarkup(createElement(AdminSidebar, { profile: profile(role), pathname: `/admin/leads/${ID}`, signOut: async () => {} }));
    assert.match(html, /href="\/admin\/leads"[^>]*aria-current="page"[^>]*>[\s\S]*?Contactos/);
  }
});

test('the list shows name, company, interest, origin, status and email status, and links to the detail', () => {
  const html = list([lead(), lead({ id: '7f1d2c3b-4a5e-4f60-8a71-9b2c3d4e5f61', name: 'Luz', company: '', interest: null, status: 'ganado', email_status: 'failed', utm_source: '', utm_campaign: '', angle: '', referrer: '' })]);
  assert.match(html, new RegExp(`<a href="/admin/leads/${ID}">Ana Ruiz</a>`));
  for (const text of ['ana@example.com', 'Acme', 'Ordenar mi operación', 'meta · excel-oct · ángulo excel', '9 ene 2027, 14:05', '>Nuevo<', '>Enviado<', 'Sin empresa', 'No indicado', 'Directo', '>Ganado<', '>Falló<', '2 contactos']) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /1 contacto no llegó por correo/);
  assert.match(html, /<label for="lead-status-filter">Estado<\/label>/);
  assert.match(html, /<form[^>]*action="\/admin\/leads" method="get"/);
  for (const status of ['todos', ...Object.keys(LEAD_STATUSES)]) assert.match(html, new RegExp(`<option value="${status}"`));
  assert.doesNotMatch(list([lead()]), /no llegó por correo/);
});

test('the list explains an empty result and a truncated one', () => {
  const empty = list([]);
  assert.match(empty, /Todavía no hay contactos/);
  assert.match(empty, /aunque falle el correo/);
  assert.doesNotMatch(empty, /<table/);
  const filtered = list([], 'propuesta');
  assert.match(filtered, /No hay contactos en estado “Propuesta”/);
  assert.match(filtered, /<option value="propuesta" selected=""/);
  assert.match(filtered, /href="\/admin\/leads">Limpiar/);
  assert.match(list([lead()], 'todos', 1), /Se muestran los 1 más recientes/);
});

test('the detail shows the whole message escaped, the contact data and a warning when the email did not go out', () => {
  const html = renderToStaticMarkup(createElement(LeadMessage, { lead: lead({ message: 'Hola <script>alert(1)</script>\nSegunda línea', email_status: 'failed' }) }));
  assert.match(html, /Hola &lt;script&gt;alert\(1\)&lt;\/script&gt;\nSegunda línea/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /href="mailto:ana@example\.com"/);
  for (const text of ['+57 300 123 4567', 'Acme', 'Ordenar mi operación', 'Español', '9 ene 2027, 14:05', 'Falló', 'Este contacto solo está aquí']) assert.ok(html.includes(text), text);
  const calm = renderToStaticMarkup(createElement(LeadMessage, { lead: lead({ message: '', phone: '', locale: 'en' }) }));
  assert.doesNotMatch(calm, /role="status"/);
  for (const text of ['No escribió un mensaje.', 'No indicado', 'Inglés']) assert.ok(calm.includes(text), text);
  assert.match(renderToStaticMarkup(createElement(LeadMessage, { lead: lead({ email_status: 'not_configured' }) })), /no estaba configurado/);
});

test('the origin lists only what arrived', () => {
  const html = renderToStaticMarkup(createElement(LeadOrigin, { lead: lead() }));
  for (const text of ['excel-oct', 'paid_social', 'ad-1', 'https://l.instagram.com/', 'Ángulo']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /fbclid|utm_term/);
  const direct = renderToStaticMarkup(createElement(LeadOrigin, { lead: lead({ utm_source: '', utm_medium: '', utm_campaign: '', utm_content: '', angle: '', referrer: '', landing: '' }) }));
  assert.match(direct, /visita directa/);
});

test('the follow up form labels its fields and starts from the stored values', () => {
  const html = renderToStaticMarkup(createElement(LeadForm, { action: async () => ({}), lead: lead({ status: 'propuesta', note: 'Enviada el lunes.' }) }));
  assert.match(html, /<label for="lead-status">Estado<\/label>/);
  assert.match(html, /<option value="propuesta" selected="">Propuesta<\/option>/);
  assert.match(html, /<label for="lead-note">Nota interna<\/label>/);
  assert.match(html, /<textarea[^>]*name="note"[^>]*maxLength="4000"[^>]*>Enviada el lunes\.<\/textarea>/);
  assert.match(html, new RegExp(`<input type="hidden" name="id" value="${ID}"`));
  assert.match(html, /Guardar seguimiento/);
});

// --- Access (source assertions) ---

test('pages and the action require an active session and use the signed in client, never the service role', () => {
  for (const path of ['../app/admin/(app)/leads/page.tsx', '../app/admin/(app)/leads/[id]/page.tsx', '../app/admin/(app)/leads/actions.ts']) {
    const code = source(path);
    assert.match(code, /getAdminSession\(\)/, path);
    assert.match(code, /session\.status !== 'active'\) redirect\('\/admin\/login'\)/, path);
    assert.doesNotMatch(code, /supabase\/admin|createAdminClient|SERVICE_ROLE/, path);
  }
  assert.doesNotMatch(source('../lib/admin/leads.ts'), /supabase\/admin|createAdminClient|SERVICE_ROLE/);
  const actions = source('../app/admin/(app)/leads/actions.ts');
  assert.match(actions, /^'use server';/);
  assert.match(actions, /parseLeadUpdate\(raw\)/);
  assert.match(actions, /\.update\(\{ status: parsed\.value\.status, note: parsed\.value\.note \}\)/);
  assert.ok(actions.indexOf('getAdminSession()') < actions.indexOf(".from('leads')"));
  assert.match(source('../app/admin/(app)/leads/[id]/page.tsx'), /if \(!isUuid\(id\)\) notFound\(\)/);
});

test('the contact endpoint passes the storage settings to the handler and the service key stays server only', () => {
  const route = source('../app/api/contact/route.ts');
  assert.match(route, /NEXT_PUBLIC_SUPABASE_URL: process\.env\.NEXT_PUBLIC_SUPABASE_URL/);
  assert.match(route, /SUPABASE_SERVICE_ROLE_KEY: process\.env\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(route + source('../lib/lead-store.mjs'), /NEXT_PUBLIC_[A-Z_]*SERVICE/);
});
