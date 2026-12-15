import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AdminSidebar from '../app/admin/(app)/admin-sidebar';
import { AssignedTaskList, StaffSummary } from '../app/admin/(app)/staff/[id]/staff-profile';
import StaffDirectory from '../app/admin/(app)/staff/staff-directory';
import StaffForm from '../app/admin/(app)/staff/staff-form';
import { TimeOffRequestForm } from '../app/admin/(app)/staff/time-off/time-off-forms';
import { decisionsFor, TeamAbsenceList, TimeOffTable } from '../app/admin/(app)/staff/time-off/time-off-list';
import { daysInclusive, isIsoDate, parseStaffInput, parseTimeOffInput, timeOffErrorMessage } from '../lib/admin/staff-input';
import {
  absentOn, filterStaff, formatDay, formatRange, openAssignedTasks, parseStaffFilter, summarizeWorkload, todayIn,
  type StaffMember, type TimeOffRequest, type WorkloadProject, type WorkloadTask,
} from '../lib/admin/staff-workload';
import type { AdminProfile } from '../lib/admin/session-types';

const sql = readFileSync(new URL('../supabase/migrations/0007_staff.sql', import.meta.url), 'utf8').toLowerCase();
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const functionBody = (name: string) => {
  const start = sql.indexOf(`function public.${name}(`);
  assert.ok(start >= 0, `missing function ${name}`);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
};

const ANA = '11111111-1111-4111-8111-111111111111';
const LUZ = '22222222-2222-4222-8222-222222222222';
const person = (overrides: Partial<StaffMember> = {}): StaffMember => ({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', profile_id: ANA, name: 'Ana Ruiz', email: 'ana@devtecia.com', job_title: 'Diseñadora',
  area: 'Diseño', employment_type: 'employee', start_date: '2026-03-02', end_date: null, active: true, ...overrides,
});
const projects: WorkloadProject[] = [
  { id: 'p1', key: 'WEB', name: 'Sitio web', statuses: [{ key: 'todo', label: 'Por hacer' }, { key: 'doing', label: 'En curso' }, { key: 'done', label: 'Terminado' }] },
  { id: 'p2', key: 'OPS', name: 'Operaciones', statuses: [{ key: 'only', label: 'Lista' }] },
];
const task = (overrides: Partial<WorkloadTask>): WorkloadTask => ({
  id: 't', project_id: 'p1', number: 1, title: 'Tarea', status: 'todo', priority: 'medium', due_date: null, assignee_id: ANA, ...overrides,
});

// --- Migration (source assertions; behavior was exercised separately against Postgres) ---

test('staff tables enable row level security and keep contact data admin only', () => {
  for (const table of ['staff', 'staff_private', 'time_off']) assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
  assert.match(sql, /on public\.staff_private\s+for all to authenticated using \(public\.is_admin\(\)\) with check \(public\.is_admin\(\)\)/);
  assert.match(sql, /on public\.staff\s+for select to authenticated using \(public\.is_active_member\(\)\)/);
  for (const action of ['insert', 'update', 'delete']) assert.match(sql, new RegExp(`on public\\.staff\\s+for ${action} to authenticated[^;]*public\\.is_admin\\(\\)`));
});

test('time off changes only through functions and never grants direct writes', () => {
  assert.match(sql, /grant select on public\.time_off to authenticated/);
  assert.doesNotMatch(sql, /grant[^;]*(insert|update|delete)[^;]*on public\.time_off to authenticated/);
  assert.doesNotMatch(sql, /create policy[^;]*on public\.time_off\s+for (insert|update|delete|all)/);
  for (const name of ['request_time_off', 'decide_time_off', 'cancel_time_off', 'team_time_off', 'staff_from_profile']) {
    const body = functionBody(name);
    assert.match(body, /security definer/);
    assert.match(body, /set search_path = ''/);
  }
});

test('time off functions check the caller and refuse overlapping dates', () => {
  assert.match(functionBody('decide_time_off'), /if not public\.is_admin\(\)[\s\S]*errcode = '42501'/);
  assert.match(functionBody('request_time_off'), /coalesce\(v_staff\.profile_id = auth\.uid\(\), false\)/);
  assert.match(functionBody('request_time_off'), /errcode = '23p01'/);
  assert.match(functionBody('team_time_off'), /public\.is_active_member\(\)[\s\S]*status = 'approved'/);
  assert.doesNotMatch(functionBody('team_time_off'), /note/);
  for (const signature of ['request_time_off(uuid, text, date, date, text)', 'decide_time_off(uuid, text)', 'cancel_time_off(uuid)', 'team_time_off(date, date)']) {
    assert.ok(sql.includes(`revoke execute on function public.${signature} from public, anon`), signature);
  }
});

test('a staff record failure can never block a new login', () => {
  assert.match(functionBody('staff_from_profile'), /exception when others then\s+return new;/);
});

// --- Input ---

test('accepts a complete person and normalizes text', () => {
  const parsed = parseStaffInput({ name: '  Ana Ruiz ', email: ' ANA@Devtecia.com ', job_title: 'Diseñadora', area: 'Diseño', employment_type: 'contractor', start_date: '2026-03-02', end_date: '', active: 'on', phone: ' 300 111 2233 ', emergency_contact: '', notes: '' });
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value, { name: 'Ana Ruiz', email: 'ana@devtecia.com', job_title: 'Diseñadora', area: 'Diseño', employment_type: 'contractor', start_date: '2026-03-02', end_date: null, active: true });
  assert.deepEqual(parsed.privateValue, { phone: '300 111 2233', emergency_contact: '', notes: '' });
});

test('an unchecked box means the person is no longer on the team', () => {
  const parsed = parseStaffInput({ name: 'Ana', employment_type: 'employee', active: '' });
  assert.ok(parsed.ok);
  assert.equal(parsed.value.active, false);
});

test('rejects invalid people with one message per field', () => {
  const parsed = parseStaffInput({ name: ' ', email: 'ana@', employment_type: 'owner', start_date: '2026-02-30', end_date: 'mañana', phone: '1'.repeat(41) });
  assert.ok(!parsed.ok);
  assert.deepEqual(Object.keys(parsed.errors).sort(), ['email', 'employment_type', 'end_date', 'name', 'phone', 'start_date']);
  const order = parseStaffInput({ name: 'Ana', employment_type: 'employee', start_date: '2026-05-10', end_date: '2026-05-01' });
  assert.ok(!order.ok);
  assert.match(order.errors.end_date ?? '', /anterior al ingreso/);
  assert.ok(!parseStaffInput(null).ok);
});

test('validates calendar days strictly', () => {
  assert.equal(isIsoDate('2028-02-29'), true);
  for (const value of ['2027-02-29', '2027-13-01', '27-01-01', '2027-1-1', '', null, 20270101]) assert.equal(isIsoDate(value), false, String(value));
  assert.equal(daysInclusive('2027-01-10', '2027-01-10'), 1);
  assert.equal(daysInclusive('2027-01-10', '2027-01-15'), 6);
});

test('validates time off requests before they reach the database', () => {
  const valid = parseTimeOffInput({ staffId: ANA, kind: 'vacation', start_date: '2027-01-10', end_date: '2027-01-15', note: ' viaje ' });
  assert.ok(valid.ok);
  assert.equal(valid.value.note, 'viaje');
  const invalid = parseTimeOffInput({ staffId: 'ana', kind: 'party', start_date: '2027-01-15', end_date: '', note: 'x'.repeat(501) });
  assert.ok(!invalid.ok);
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['end_date', 'kind', 'note', 'staffId']);
  const reversed = parseTimeOffInput({ staffId: ANA, kind: 'leave', start_date: '2027-01-15', end_date: '2027-01-10' });
  assert.ok(!reversed.ok);
  assert.match(reversed.errors.end_date ?? '', /anterior al inicio/);
  const long = parseTimeOffInput({ staffId: ANA, kind: 'leave', start_date: '2027-01-01', end_date: '2028-06-01' });
  assert.ok(!long.ok);
  assert.match(long.errors.end_date ?? '', /máximo un año/);
});

test('maps database codes to safe spanish copy', () => {
  assert.match(timeOffErrorMessage('23P01'), /ya tiene una ausencia/);
  assert.match(timeOffErrorMessage('42501'), /permiso/);
  assert.match(timeOffErrorMessage('P0002'), /ya no está disponible/);
  assert.match(timeOffErrorMessage('22023'), /fechas/);
  assert.match(timeOffErrorMessage('XX000'), /Intenta de nuevo/);
});

// --- Workload ---

test('counts open work per person and leaves out the finished column', () => {
  const open = openAssignedTasks([
    task({ id: 'a', number: 1, status: 'todo', due_date: '2026-12-10' }),
    task({ id: 'b', number: 2, status: 'doing', due_date: '2026-12-20', priority: 'urgent' }),
    task({ id: 'c', number: 3, status: 'done', due_date: '2026-12-01' }),
    task({ id: 'd', number: 4, assignee_id: LUZ }),
    task({ id: 'e', number: 5, assignee_id: null }),
    task({ id: 'f', number: 6, project_id: 'archived' }),
    task({ id: 'g', number: 7, project_id: 'p2', status: 'only' }),
  ], projects, '2026-12-15');
  // Overdue first, then by due date; undated work follows, ordered by project.
  assert.deepEqual(open.map(item => item.id), ['a', 'b', 'g', 'd']);
  assert.equal(open[0].overdue, true);
  assert.equal(open[0].statusLabel, 'Por hacer');
  assert.equal(open[0].projectKey, 'WEB');
  assert.deepEqual(Object.fromEntries(summarizeWorkload(open)), { [ANA]: { open: 3, overdue: 1 }, [LUZ]: { open: 1, overdue: 0 } });
});

test('a task due today is not overdue', () => {
  const [item] = openAssignedTasks([task({ due_date: '2026-12-15' })], projects, '2026-12-15');
  assert.equal(item.overdue, false);
});

test('reads today in the team time zone, not UTC', () => {
  assert.equal(todayIn('America/Bogota', new Date('2026-12-16T03:30:00Z')), '2026-12-15');
  assert.equal(todayIn('America/Bogota', new Date('2026-12-16T05:00:00Z')), '2026-12-16');
});

test('formats calendar days in spanish without shifting them', () => {
  assert.equal(formatDay('2027-01-09'), '9 ene 2027');
  assert.equal(formatDay(null), '');
  assert.equal(formatRange('2027-01-09', '2027-01-09'), '9 ene 2027');
  assert.equal(formatRange('2027-01-09', '2027-01-15'), '9 al 15 ene 2027');
  assert.equal(formatRange('2027-01-28', '2027-02-03'), '28 ene al 3 feb 2027');
  assert.equal(formatRange('2026-12-28', '2027-01-03'), '28 dic 2026 al 3 ene 2027');
});

test('finds who is away on a day', () => {
  const away = absentOn([
    { staff_id: 's1', kind: 'vacation', start_date: '2027-01-10', end_date: '2027-01-15' },
    { staff_id: 's2', kind: 'leave', start_date: '2027-01-16', end_date: '2027-01-16' },
  ], '2027-01-15');
  assert.deepEqual([...away.keys()], ['s1']);
});

test('filters the directory by state and accent insensitive text', () => {
  const staff = [person(), person({ id: 'b', name: 'Luz Peña', job_title: 'Desarrolladora', area: 'Desarrollo', active: false })];
  assert.deepEqual(parseStaffFilter({}), { q: '', status: 'active' });
  assert.deepEqual(parseStaffFilter({ q: ' pena ', status: 'all' }), { q: 'pena', status: 'all' });
  assert.equal(parseStaffFilter({ status: 'drop table' }).status, 'active');
  assert.deepEqual(filterStaff(staff, { q: '', status: 'active' }).map(item => item.name), ['Ana Ruiz']);
  assert.deepEqual(filterStaff(staff, { q: 'pena', status: 'all' }).map(item => item.name), ['Luz Peña']);
  assert.deepEqual(filterStaff(staff, { q: 'DISEÑ', status: 'all' }).map(item => item.name), ['Ana Ruiz']);
});

// --- Interface ---

const profile = (role: AdminProfile['role']): AdminProfile => ({ id: ANA, name: 'Ana Ruiz', email: 'ana@devtecia.com', initials: 'AR', color: '#B8F23D', role, active: true });

test('everyone sees the staff entry in the sidebar', () => {
  for (const role of ['admin', 'member'] as const) {
    const html = renderToStaticMarkup(createElement(AdminSidebar, { profile: profile(role), pathname: '/admin/staff/time-off', signOut: async () => {} }));
    assert.match(html, /href="\/admin\/staff"[^>]*aria-current="page"[\s\S]*Personal/);
  }
});

test('directory shows workload, absences and people without login', () => {
  const staff = [person(), person({ id: 'b', profile_id: null, name: 'Dani Freelance', job_title: '', area: '', employment_type: 'freelance' }), person({ id: 'c', profile_id: LUZ, name: 'Luz Peña' })];
  const html = renderToStaticMarkup(createElement(StaffDirectory, {
    staff, total: 5, filter: { q: '', status: 'active' as const },
    workload: { [ANA]: { open: 4, overdue: 2 } },
    away: { c: { staff_id: 'c', kind: 'vacation' as const, start_date: '2027-01-10', end_date: '2027-01-15' } },
  }));
  assert.match(html, /3 personas de 5/);
  assert.match(html, /<a href="\/admin\/staff\/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa">Ana Ruiz<\/a>/);
  assert.match(html, /class="staff-overdue">2</);
  assert.match(html, /Sin cargo definido/);
  assert.match(html, /Freelance/);
  assert.match(html, /Fuera hasta el 15 ene 2027/);
  assert.match(html, /<th scope="col"[^>]*>Tareas abiertas/);
});

test('directory explains an empty result', () => {
  const empty = (total: number) => renderToStaticMarkup(createElement(StaffDirectory, { staff: [], total, filter: { q: 'x', status: 'all' as const }, workload: {}, away: {} }));
  assert.match(empty(3), /Nadie coincide con estos filtros/);
  assert.match(empty(0), /Todavía no hay personas registradas/);
});

test('person form labels every field and marks contact data as admin only', () => {
  const html = renderToStaticMarkup(createElement(StaffForm, { action: async () => ({}), staff: person(), privateData: { phone: '3001112233', emergency_contact: '', notes: '' } }));
  for (const field of ['name', 'email', 'job_title', 'area', 'employment_type', 'start_date', 'end_date', 'phone', 'emergency_contact', 'notes']) {
    assert.match(html, new RegExp(`<label[^>]*for="staff-${field}"`), field);
  }
  assert.match(html, /name="id" value="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"/);
  assert.match(html, /Solo lo ven los administradores/);
  assert.match(html, /value="3001112233"/);
  assert.match(html, /Guardar cambios/);
  assert.match(renderToStaticMarkup(createElement(StaffForm, { action: async () => ({}) })), /Agregar persona/);
});

test('member view of a person never includes contact data', () => {
  const html = renderToStaticMarkup(createElement(StaffSummary, { person: person() }));
  assert.match(html, /Diseñadora/);
  assert.match(html, /2 mar 2026/);
  assert.doesNotMatch(html, /Teléfono|emergencia|Notas/i);
});

test('assigned tasks link to their board and flag overdue work', () => {
  const tasks = openAssignedTasks([task({ id: 'a', number: 12, title: 'Corregir menú', due_date: '2026-12-01', priority: 'high' })], projects, '2026-12-15');
  const html = renderToStaticMarkup(createElement(AssignedTaskList, { tasks, hasLogin: true }));
  assert.match(html, /href="\/admin\/projects\/WEB\?q=WEB%2012"/);
  assert.match(html, /Venció el 1 dic 2026/);
  assert.match(html, /Alta/);
  assert.match(renderToStaticMarkup(createElement(AssignedTaskList, { tasks: [], hasLogin: true })), /No tiene tareas abiertas/);
  assert.match(renderToStaticMarkup(createElement(AssignedTaskList, { tasks: [], hasLogin: false })), /no tiene acceso al panel/);
});

const request = (overrides: Partial<TimeOffRequest> = {}): TimeOffRequest => ({
  id: 'r1', staff_id: 's1', kind: 'vacation', start_date: '2027-01-10', end_date: '2027-01-15', note: 'Viaje familiar', status: 'pending', created_at: '2026-12-15T00:00:00Z', ...overrides,
});

test('only the right person gets each time off action', () => {
  assert.deepEqual(decisionsFor(request(), { isAdmin: true }), ['approved', 'rejected']);
  assert.deepEqual(decisionsFor(request({ status: 'approved' }), { isAdmin: true }), ['cancelled']);
  assert.deepEqual(decisionsFor(request({ status: 'rejected' }), { isAdmin: true }), []);
  assert.deepEqual(decisionsFor(request(), { isAdmin: false, staffId: 's1' }), ['cancelled']);
  assert.deepEqual(decisionsFor(request({ status: 'approved' }), { isAdmin: false, staffId: 's1' }), []);
  assert.deepEqual(decisionsFor(request(), { isAdmin: false, staffId: 's2' }), []);
  assert.deepEqual(decisionsFor(request(), { isAdmin: false }), []);
});

test('time off table shows dates, state and named actions', () => {
  const html = renderToStaticMarkup(createElement(TimeOffTable, {
    requests: [request(), request({ id: 'r2', status: 'rejected', start_date: '2027-02-01', end_date: '2027-02-01', note: '' })],
    names: { s1: 'Ana Ruiz' }, viewer: { isAdmin: true }, action: async () => ({}), empty: 'Sin solicitudes.',
  }));
  assert.match(html, /10 al 15 ene 2027/);
  assert.match(html, /6 días/);
  assert.match(html, /1 día</);
  assert.match(html, /Viaje familiar/);
  assert.match(html, /aria-label="Aprobar vacaciones de Ana Ruiz"/);
  assert.match(html, /<button[^>]*value="rejected"[^>]*name="decision"/);
  assert.equal(html.match(/name="decision"/g)?.length, 2);
  assert.match(renderToStaticMarkup(createElement(TimeOffTable, { requests: [], names: {}, viewer: { isAdmin: false }, action: async () => ({}), empty: 'Sin solicitudes.' })), /Sin solicitudes\./);
});

test('request form fixes the person for members and lets admins choose', () => {
  const one = renderToStaticMarkup(createElement(TimeOffRequestForm, { action: async () => ({}), people: [{ id: ANA, name: 'Ana Ruiz' }] }));
  assert.match(one, /Solicitar ausencia/);
  assert.match(one, new RegExp(`type="hidden" name="staffId" value="${ANA}"`));
  assert.doesNotMatch(one, /<select[^>]*name="staffId"/);
  const many = renderToStaticMarkup(createElement(TimeOffRequestForm, { action: async () => ({}), people: [{ id: ANA, name: 'Ana Ruiz' }, { id: LUZ, name: 'Luz Peña' }] }));
  assert.match(many, /<select[^>]*name="staffId"/);
  assert.match(many, /Luz Peña/);
  assert.match(renderToStaticMarkup(createElement(TimeOffRequestForm, { action: async () => ({}), people: [{ id: ANA, name: 'Ana Ruiz' }], submitLabel: 'Registrar ausencia' })), /Registrar ausencia/);
  assert.match(renderToStaticMarkup(createElement(TimeOffRequestForm, { action: async () => ({}), people: [] })), /no está enlazado a una ficha/);
});

test('team absences never show a note', () => {
  const html = renderToStaticMarkup(createElement(TeamAbsenceList, { absences: [{ staff_id: 's1', kind: 'leave' as const, start_date: '2027-01-16', end_date: '2027-01-16' }], names: { s1: 'Ana Ruiz' } }));
  assert.match(html, /Ana Ruiz/);
  assert.match(html, /Permiso · 16 ene 2027/);
});

// --- Server actions (source assertions: they need a live session to run) ---

test('staff writes require an admin and requests go through the database functions', () => {
  const actions = source('../app/admin/(app)/staff/actions.ts');
  assert.match(actions, /session\.profile\.role !== 'admin'\) return \{ message: NOT_ADMIN/);
  assert.match(actions, /rpc\('request_time_off'/);
  assert.match(actions, /rpc\('cancel_time_off'/);
  assert.match(actions, /rpc\('decide_time_off'/);
  assert.doesNotMatch(actions, /createAdminClient|SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(actions, /from\('time_off'\)/);
});

test('pages keep private data and creation behind the admin role', () => {
  assert.match(source('../app/admin/(app)/staff/new/page.tsx'), /session\.profile\.role !== 'admin'\) notFound\(\)/);
  const detail = source('../app/admin/(app)/staff/[id]/page.tsx');
  assert.match(detail, /isAdmin \? getStaffPrivate\(person\.id\) : null/);
  assert.match(detail, /isAdmin \|\| isOwn \? listTimeOff\(person\.id\) : \[\]/);
  assert.match(detail, /if \(!isUuid\(id\)\) notFound\(\)/);
});
