import type { EmploymentType, TimeOffKind, TimeOffStatus } from './staff-input';

export type StaffMember = {
  id: string; profile_id: string | null; name: string; email: string; job_title: string; area: string;
  employment_type: EmploymentType; start_date: string | null; end_date: string | null; active: boolean;
};
export type StaffPrivate = { phone: string; emergency_contact: string; notes: string };
export type TimeOffRequest = {
  id: string; staff_id: string; kind: TimeOffKind; start_date: string; end_date: string;
  note: string; status: TimeOffStatus; created_at: string;
};
export type TeamAbsence = { staff_id: string; kind: TimeOffKind; start_date: string; end_date: string };

export type WorkloadProject = { id: string; key: string; name: string; statuses: { key: string; label: string }[] };
export type WorkloadTask = {
  id: string; project_id: string; number: number; title: string; status: string;
  priority: 'low' | 'medium' | 'high' | 'urgent'; due_date: string | null; assignee_id: string | null;
};
export type AssignedTask = WorkloadTask & { projectKey: string; projectName: string; statusLabel: string; overdue: boolean };
export type Workload = { open: number; overdue: number };

/** Today's calendar day in the team's time zone, as YYYY-MM-DD. */
export function todayIn(timeZone = 'America/Bogota', now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** "2027-01-09" becomes "9 ene 2027". Built by hand so the server and every browser print the same text. */
export function formatDay(day: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? '');
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && month ? `${Number(match[3])} ${month} ${match[1]}` : '';
}
/** Shortest unambiguous range: "9 al 15 ene 2027", "28 ene al 3 feb 2027", "28 dic 2026 al 3 ene 2027". */
export function formatRange(start: string, end: string): string {
  const [from, to] = [formatDay(start), formatDay(end)];
  if (start === end || !from || !to) return from || to;
  const [day, month, year] = from.split(' ');
  if (start.slice(0, 7) === end.slice(0, 7)) return `${day} al ${to}`;
  return start.slice(0, 4) === end.slice(0, 4) ? `${day} ${month} al ${to}` : `${from} al ${to}`;
}

const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 } as const;

/**
 * Assigned work that is still open. The last column of each board is its finished column,
 * so tasks there do not count. Tasks of unknown (archived) projects are ignored.
 */
export function openAssignedTasks(tasks: WorkloadTask[], projects: WorkloadProject[], today: string): AssignedTask[] {
  const byId = new Map(projects.map(project => [project.id, project]));
  const open: AssignedTask[] = [];
  for (const task of tasks) {
    const project = byId.get(task.project_id);
    if (!project || !task.assignee_id) continue;
    const finished = project.statuses.at(-1)?.key;
    if (project.statuses.length > 1 && task.status === finished) continue;
    open.push({
      ...task,
      projectKey: project.key,
      projectName: project.name,
      statusLabel: project.statuses.find(status => status.key === task.status)?.label ?? task.status,
      overdue: Boolean(task.due_date && task.due_date < today),
    });
  }
  return open.sort((a, b) =>
    Number(b.overdue) - Number(a.overdue)
    || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')
    || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
    || a.projectKey.localeCompare(b.projectKey) || a.number - b.number);
}

/** Open and overdue counts keyed by the assignee's profile id. */
export function summarizeWorkload(open: AssignedTask[]): Map<string, Workload> {
  const totals = new Map<string, Workload>();
  for (const task of open) {
    const entry = totals.get(task.assignee_id!) ?? { open: 0, overdue: 0 };
    entry.open += 1;
    if (task.overdue) entry.overdue += 1;
    totals.set(task.assignee_id!, entry);
  }
  return totals;
}

/** The approved absence that covers the given day for each person, if any. */
export function absentOn(absences: TeamAbsence[], day: string): Map<string, TeamAbsence> {
  const away = new Map<string, TeamAbsence>();
  for (const absence of absences) {
    if (absence.start_date <= day && absence.end_date >= day && !away.has(absence.staff_id)) away.set(absence.staff_id, absence);
  }
  return away;
}

export type StaffFilter = { q: string; status: 'active' | 'inactive' | 'all' };
export function parseStaffFilter(raw: Record<string, string | string[] | undefined>): StaffFilter {
  const q = typeof raw.q === 'string' ? raw.q.trim().slice(0, 100) : '';
  return { q, status: raw.status === 'inactive' || raw.status === 'all' ? raw.status : 'active' };
}
const searchable = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase();
export function filterStaff(staff: StaffMember[], filter: StaffFilter): StaffMember[] {
  const needle = searchable(filter.q);
  return staff.filter(person =>
    (filter.status === 'all' || person.active === (filter.status === 'active'))
    && searchable([person.name, person.email, person.job_title, person.area].join(' ')).includes(needle));
}
