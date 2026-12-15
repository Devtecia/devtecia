import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getAdminSession } from '../../../../../lib/admin/session';
import { listStaff, listTeamAbsences, listTimeOff } from '../../../../../lib/admin/staff';
import { todayIn } from '../../../../../lib/admin/staff-workload';
import Topbar from '../../topbar';
import { requestTimeOff, resolveTimeOff } from '../actions';
import { TimeOffRequestForm } from './time-off-forms';
import { TeamAbsenceList, TimeOffTable } from './time-off-list';

export const metadata: Metadata = { title: 'Ausencias' };

const HORIZON_DAYS = 60;
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export default async function TimeOffPage() {
  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');
  const isAdmin = session.profile.role === 'admin';
  const today = todayIn();

  let view;
  try {
    const [staff, requests, absences] = await Promise.all([listStaff(), listTimeOff(), listTeamAbsences(today, addDays(today, HORIZON_DAYS))]);
    const own = staff.find(person => person.profile_id === session.profile.id && person.active);
    view = {
      names: Object.fromEntries(staff.map(person => [person.id, person.name])),
      people: (isAdmin ? staff.filter(person => person.active) : own ? [own] : []).map(({ id, name }) => ({ id, name })),
      viewer: { isAdmin, staffId: own?.id },
      requests,
      absences,
    };
  } catch { /* Show an actionable error below without breaking navigation. */ }

  return (
    <>
      <Topbar crumbs={[{ label: 'Personal', href: '/admin/staff' }, { label: 'Ausencias' }]} />
      <main className="page staff-page">
        <header className="page-head">
          <p className="micro-label">Personal</p>
          <h1>Ausencias</h1>
          <p>{isAdmin ? 'Vacaciones y permisos del equipo. Aprueba o rechaza las solicitudes pendientes.' : 'Solicita vacaciones o permisos y revisa quién va a estar fuera.'}</p>
        </header>
        {!view ? <div className="form-message form-message--error" role="alert">No pudimos cargar las ausencias. <a href="/admin/staff/time-off">Volver a intentar</a></div> : (
          <>
            <div className="users-layout">
              <section className="panel users-invite" aria-labelledby="time-off-request-title">
                <h2 id="time-off-request-title">{isAdmin ? 'Registrar ausencia' : 'Solicitar ausencia'}</h2>
                <TimeOffRequestForm action={requestTimeOff} people={view.people} submitLabel={isAdmin ? 'Registrar ausencia' : 'Solicitar ausencia'} />
              </section>
              <section className="panel users-invite" aria-labelledby="time-off-team-title">
                <h2 id="time-off-team-title">Próximas ausencias del equipo</h2>
                <TeamAbsenceList absences={view.absences} names={view.names} />
              </section>
            </div>
            <section className="panel users-team" aria-labelledby="time-off-list-title">
              <h2 id="time-off-list-title">{isAdmin ? 'Solicitudes' : 'Mis solicitudes'}</h2>
              <TimeOffTable requests={view.requests} names={view.names} viewer={view.viewer} showPerson={isAdmin} action={resolveTimeOff}
                empty={isAdmin ? 'Todavía no hay solicitudes.' : 'Todavía no has solicitado ausencias.'} />
            </section>
          </>
        )}
      </main>
    </>
  );
}
