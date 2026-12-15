import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getAdminSession } from '../../../../../lib/admin/session';
import { getStaffMember, getStaffPrivate, listTeamAbsences, listTimeOff, loadAssignedWork } from '../../../../../lib/admin/staff';
import { absentOn, openAssignedTasks, todayIn } from '../../../../../lib/admin/staff-workload';
import { isUuid } from '../../../../../lib/admin/task-input';
import Topbar from '../../topbar';
import { resolveTimeOff, saveStaff } from '../actions';
import { StaffStatus } from '../staff-directory';
import StaffForm from '../staff-form';
import { TimeOffTable } from '../time-off/time-off-list';
import { AssignedTaskList, StaffSummary } from './staff-profile';

type Params = Promise<{ id: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const person = isUuid(id) ? await getStaffMember(id).catch(() => null) : null;
  return { title: person?.name ?? 'Personal' };
}

export default async function StaffMemberPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');
  const isAdmin = session.profile.role === 'admin';

  const person = await getStaffMember(id);
  if (!person) notFound();
  const isOwn = person.profile_id === session.profile.id;
  const today = todayIn();

  const [work, absences, requests, privateData] = await Promise.all([
    person.profile_id ? loadAssignedWork(person.profile_id) : { tasks: [], projects: [] },
    listTeamAbsences(today, today),
    isAdmin || isOwn ? listTimeOff(person.id) : [],
    isAdmin ? getStaffPrivate(person.id) : null,
  ]);
  const tasks = openAssignedTasks(work.tasks, work.projects, today);
  const overdue = tasks.filter(task => task.overdue).length;
  const contactNotSaved = (await searchParams).aviso === 'contacto';

  return (
    <>
      <Topbar crumbs={[{ label: 'Personal', href: '/admin/staff' }, { label: person.name }]} />
      <main className="page staff-page">
        <header className="page-head">
          <p className="micro-label">{person.area || 'Personal'}</p>
          <h1>{person.name}</h1>
          <p className="staff-head-status">
            <StaffStatus person={person} absence={absentOn(absences, today).get(person.id)} />
            <span>{person.job_title || 'Sin cargo definido'}</span>
          </p>
        </header>
        {contactNotSaved ? <p role="alert" className="form-message form-message--error">Creamos la ficha, pero no pudimos guardar los datos de contacto. Vuelve a escribirlos y guarda.</p> : null}

        <div className="users-layout">
          <div className="staff-column">
            {isAdmin ? (
              <StaffForm action={saveStaff} staff={person} privateData={privateData} />
            ) : (
              <section className="panel users-invite" aria-labelledby="staff-facts-title">
                <h2 id="staff-facts-title">Datos</h2>
                <StaffSummary person={person} />
              </section>
            )}
          </div>
          <div className="staff-column">
            <section className="panel users-team" aria-labelledby="staff-tasks-title">
              <div className="page-head">
                <h2 id="staff-tasks-title">Tareas abiertas</h2>
                {person.profile_id ? <p>{tasks.length === 1 ? '1 tarea asignada' : `${tasks.length} tareas asignadas`}{overdue ? `, ${overdue} ${overdue === 1 ? 'vencida' : 'vencidas'}` : ''}.</p> : null}
              </div>
              <AssignedTaskList tasks={tasks} hasLogin={Boolean(person.profile_id)} />
            </section>
            {isAdmin || isOwn ? (
              <section className="panel users-team" aria-labelledby="staff-time-off-title">
                <div className="page-head">
                  <h2 id="staff-time-off-title">Ausencias</h2>
                  <p><a href="/admin/staff/time-off">{isAdmin ? 'Registrar una ausencia' : 'Solicitar una ausencia'}</a></p>
                </div>
                <TimeOffTable requests={requests} names={{ [person.id]: person.name }} viewer={{ isAdmin, staffId: isOwn ? person.id : undefined }}
                  showPerson={false} action={resolveTimeOff} empty="Sin ausencias registradas." />
              </section>
            ) : null}
          </div>
        </div>
      </main>
    </>
  );
}
