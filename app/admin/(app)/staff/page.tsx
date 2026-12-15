import type { Metadata } from 'next';
import { getAdminSession } from '../../../../lib/admin/session';
import { listStaff, listTeamAbsences, loadAssignedWork } from '../../../../lib/admin/staff';
import { absentOn, filterStaff, openAssignedTasks, parseStaffFilter, summarizeWorkload, todayIn } from '../../../../lib/admin/staff-workload';
import Topbar from '../topbar';
import StaffDirectory from './staff-directory';

export const metadata: Metadata = { title: 'Personal' };

export default async function StaffPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const filter = parseStaffFilter(await searchParams);
  const session = await getAdminSession();
  const isAdmin = session.status === 'active' && session.profile.role === 'admin';
  const today = todayIn();

  let view;
  try {
    const [staff, work, absences] = await Promise.all([listStaff(), loadAssignedWork(), listTeamAbsences(today, today)]);
    view = {
      staff: filterStaff(staff, filter),
      total: staff.length,
      workload: Object.fromEntries(summarizeWorkload(openAssignedTasks(work.tasks, work.projects, today))),
      away: Object.fromEntries(absentOn(absences, today)),
    };
  } catch { /* Show an actionable error below without breaking navigation. */ }

  return (
    <>
      <Topbar crumbs={[{ label: 'Personal' }]} />
      <main className="page staff-page">
        <header className="directory-head">
          <div>
            <p className="micro-label">Equipo</p>
            <h1>Personal</h1>
            <p>Quién hace parte del equipo, cuánto trabajo tiene y quién está fuera.</p>
          </div>
          <div className="staff-head-actions">
            <a className="button" href="/admin/staff/time-off">Ausencias</a>
            {isAdmin ? <a className="button button--primary" href="/admin/staff/new">Agregar persona</a> : null}
          </div>
        </header>
        {view
          ? <StaffDirectory filter={filter} {...view} />
          : <div className="form-message form-message--error" role="alert">No pudimos cargar el personal. <a href="/admin/staff">Volver a intentar</a></div>}
      </main>
    </>
  );
}
