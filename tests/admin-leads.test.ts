import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AdminSidebar from '../app/admin/(app)/admin-sidebar';
import { LeadMessage, LeadOrigin } from '../app/admin/(app)/leads/lead-detail';
import LeadDelete from '../app/admin/(app)/leads/lead-delete';
import LeadForm from '../app/admin/(app)/leads/lead-form';
import LeadList from '../app/admin/(app)/leads/lead-list';
import {
  formatLeadDate, LEAD_EMAIL_STATUSES, LEAD_STATUSES, leadSource, needsAttention, parseLeadFilter, parseLeadUpdate, type Lead,
} from '../lib/admin/leads-input';
import { LEAD_REMOVAL_MESSAGES, removeLead, type RemovalResult } from '../lib/admin/lead-removal';
import type { AdminProfile } from '../lib/admin/session-types';

const sql = readFileSync(new URL('../supabase/migrations/0010_leads.sql', import.meta.url), 'utf8').toLowerCase();
const deleteSql = readFileSync(new URL('../supabase/migrations/0012_leads_delete.sql', import.meta.url), 'utf8').toLowerCase();
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const ID = '6f1d2c3b-4a5e-4f60-8a71-9b2c3d4e5f60';
const lead = (overrides: Partial<Lead> = {}): Lead => ({
  id: ID, name: 'Ana Ruiz', email: 'ana@example.com', phone: '+57 300 123 4567', company: 'Acme', interest: 'operations',
  message: 'Necesitamos ordenar el inventario.\nHoy todo vive en Excel.', locale: 'es',
  utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'excel-oct', utm_content: 'ad-1', utm_term: '', fbclid: '', gclid: '',
  angle: 'excel', referrer: 'https://l.instagram.com/', landing: '/',
  status: 'nuevo', note: '', email_status: 'sent', created_at: '2027-01-09T19:05:00Z', updated_at: '2027-01-09T19:05:00Z', ...overrides,
});

// --- Migration (source assertions) ---
// 0010 gave the team no way to remove a lead, and the assertions on 0010 below still hold for that file.
// 0012 opens the delete to admins only; its own tests are under "Deleting a lead".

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
  for (const text of ['ana@example.com', 'Acme', 'Salir de Excel', 'meta · excel-oct · ángulo excel', '9 ene 2027, 14:05', '>Nuevo<', '>Enviado<', 'Sin empresa', 'No indicado', 'Directo', '>Ganado<', '>Falló<', '2 contactos']) {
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
  for (const text of ['+57 300 123 4567', 'Acme', 'Salir de Excel', 'Español', '9 ene 2027, 14:05', 'Falló', 'Este contacto solo está aquí']) assert.ok(html.includes(text), text);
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

// --- Deleting a lead ---

test('migration 0012 lets only admins delete leads and opens nothing else', () => {
  const statements = deleteSql.replace(/--.*$/gm, '').split(';').map(statement => statement.replace(/\s+/g, ' ').trim()).filter(Boolean);
  assert.deepEqual(statements, [
    'create policy "admins delete leads" on public.leads for delete to authenticated using (public.is_admin())',
    'grant delete on public.leads to authenticated',
  ]);
  assert.doesNotMatch(deleteSql, /\b(anon|public\.is_active_member|security definer|drop|truncate|insert)\b/);
});

const session = (role: 'admin' | 'member') => ({ status: 'active', profile: { role } });
const recorder = (result: RemovalResult | Error = { data: { id: ID }, error: null }) => {
  const calls: string[] = [];
  return { calls, run: async (id: string) => { calls.push(id); if (result instanceof Error) throw result; return result; } };
};

test('an admin deletes the lead by id', async () => {
  const database = recorder();
  assert.deepEqual(await removeLead(session('admin'), ID, database.run), { ok: true });
  assert.deepEqual(database.calls, [ID]);
});

test('members, inactive and signed out sessions never reach the database', async () => {
  const database = recorder();
  const member = await removeLead(session('member'), ID, database.run);
  assert.deepEqual(member, { ok: false, reason: 'forbidden', message: 'Solo un administrador puede eliminar contactos.' });
  for (const who of [{ status: 'signed-out' }, { status: 'inactive' }, { status: 'inactive', profile: { role: 'admin' } }]) {
    const result = await removeLead(who, ID, database.run);
    assert.ok(!result.ok && result.reason === 'signed-out', who.status);
  }
  for (const who of [{ status: 'active' }, { status: 'active', profile: {} }, { status: 'active', profile: { role: 'Admin' } }]) {
    const result = await removeLead(who, ID, database.run);
    assert.ok(!result.ok && result.reason === 'forbidden');
  }
  assert.deepEqual(database.calls, []);
});

test('an invalid id is refused before the database and a lead that is gone says so', async () => {
  const database = recorder();
  for (const id of [null, undefined, '', 'abc', `${ID}' or 1=1`, [ID], 42, new Blob(['x'])]) {
    const result = await removeLead(session('admin'), id, database.run);
    assert.ok(!result.ok && result.reason === 'invalid', String(id));
  }
  assert.deepEqual(database.calls, []);
  const gone = await removeLead(session('admin'), ID, recorder({ data: null, error: null }).run);
  assert.deepEqual(gone, { ok: false, reason: 'missing', message: LEAD_REMOVAL_MESSAGES.missing });
  assert.match(LEAD_REMOVAL_MESSAGES.missing, /ya no existe/);
});

test('a database refusal, a database error and a network failure keep the lead and explain it', async () => {
  const refused = await removeLead(session('admin'), ID, recorder({ data: null, error: { code: '42501' } }).run);
  assert.ok(!refused.ok && refused.reason === 'refused');
  for (const failure of [{ data: null, error: { code: '57014' } }, { data: null, error: {} }, new Error('fetch failed')]) {
    const result = await removeLead(session('admin'), ID, recorder(failure).run);
    assert.ok(!result.ok && result.reason === 'failed');
    assert.match(result.message, /Sigue guardado/);
  }
});

test('the delete action checks the session and the role on the server, deletes as the signed in user and redirects with a notice', () => {
  const actions = source('../app/admin/(app)/leads/actions.ts');
  const body = actions.slice(actions.indexOf('export async function deleteLead('));
  assert.ok(body.length > 0 && actions.indexOf('export async function deleteLead(') > 0);
  assert.match(body, /const session = await getAdminSession\(\);\s+if \(session\.status !== 'active'\) redirect\('\/admin\/login'\);/);
  assert.match(body, /await removeLead\(session, formData\.get\('id'\), async id => \{/);
  assert.match(body, /\.from\('leads'\)\.delete\(\)\.eq\('id', id\)\.select\('id'\)/);
  assert.ok(body.indexOf('getAdminSession()') < body.indexOf('removeLead(') && body.indexOf('removeLead(') < body.indexOf('createClient()'));
  assert.match(body, /if \(!result\.ok\) \{[\s\S]*?return \{ message: result\.message[\s\S]*?\}\s+revalidatePath\('\/admin\/leads'\);\s+redirect\('\/admin\/leads\?aviso=eliminado'\);/);
  // The role comes from the session read on the server, never from the form.
  assert.doesNotMatch(body, /formData\.get\('(role|canDelete|admin)'\)/);
  // Nothing about the contact is logged, and the row is not soft deleted or copied.
  assert.doesNotMatch(body, /console\.|\.insert\(|\.update\(|archived|deleted_at/);
  const removal = source('../lib/admin/lead-removal.ts');
  assert.ok(removal.indexOf("session.profile?.role !== 'admin'") < removal.indexOf('deleteRow(rawId)'));
  assert.doesNotMatch(removal, /console\./);
});

test('the list confirms a deletion only when it is told to', () => {
  const page = source('../app/admin/(app)/leads/page.tsx');
  assert.match(page, /const deleted = query\.aviso === 'eliminado';/);
  assert.match(page, /\{deleted \? <p role="status" className="form-message lead-deleted">Contacto eliminado de forma definitiva\.<\/p> : null\}/);
});

test('the delete zone explains itself, asks before deleting and shows no button to members', () => {
  const zone = (canDelete: boolean) => renderToStaticMarkup(createElement(LeadDelete, { action: async () => ({}), leadId: ID, canDelete }));
  const admin = zone(true);
  assert.match(admin, /<section class="panel lead-delete" aria-labelledby="lead-delete-title"><h2 id="lead-delete-title">Eliminar contacto<\/h2>/);
  assert.ok(admin.includes('Se borra de forma definitiva. Úsalo cuando la persona pida eliminar sus datos o sea una prueba.'));
  assert.match(admin, new RegExp(`<input type="hidden" name="id" value="${ID}"`));
  // The first button only opens the confirmation: it cannot submit the form.
  assert.match(admin, /<button class="button button--danger" type="button">Eliminar contacto<\/button>/);
  assert.doesNotMatch(admin, /type="submit"|Sí, eliminar/);
  const member = zone(false);
  assert.match(member, /Solo un administrador puede eliminar contactos/);
  assert.doesNotMatch(member, /<button|<form|<input/);

  const code = source('../app/admin/(app)/leads/lead-delete.tsx');
  assert.doesNotMatch(code, /window\.confirm|\bconfirm\(/);
  assert.match(code, /role="group" aria-labelledby="lead-delete-question"/);
  assert.match(code, /¿Eliminar este contacto\? No se puede deshacer\./);
  assert.match(code, /type="submit" disabled=\{pending\}[^>]*>\{pending \? 'Eliminando…' : 'Sí, eliminar'\}/);
  assert.match(code, /unstable_rethrow\(error\);\s+return \{ message: NETWORK_ERROR \}/);
  assert.match(source('../app/admin/(app)/leads/[id]/page.tsx'), /<LeadDelete action=\{deleteLead\} leadId=\{lead\.id\} canDelete=\{session\.profile\.role === 'admin'\} \/>/);
  assert.match(source('../app/admin/admin.css'), /\.admin \.lead-delete \.button \{ min-height: 44px; \}/);
});
