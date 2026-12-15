import { EMPLOYMENT_TYPES } from '../../../../lib/admin/staff-input';
import { formatDay, type StaffFilter, type StaffMember, type TeamAbsence, type Workload } from '../../../../lib/admin/staff-workload';

type Props = {
  staff: StaffMember[];
  total: number;
  filter: StaffFilter;
  workload: Record<string, Workload>;
  away: Record<string, TeamAbsence>;
};

export function StaffStatus({ person, absence }: { person: StaffMember; absence?: TeamAbsence }) {
  if (!person.active) return <span className="member-status">Inactivo</span>;
  if (absence) return <span className="member-status member-status--away">Fuera hasta el {formatDay(absence.end_date)}</span>;
  return <span className="member-status member-status--active">Activo</span>;
}

export default function StaffDirectory({ staff, total, filter, workload, away }: Props) {
  const filtered = Boolean(filter.q) || filter.status !== 'active';
  return (
    <>
      <form className="directory-filters" action="/admin/staff" method="get">
        <div className="field">
          <label htmlFor="staff-search">Buscar</label>
          <input id="staff-search" name="q" type="search" defaultValue={filter.q} maxLength={100} placeholder="Nombre, cargo o área" autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="staff-status">Estado</label>
          <select id="staff-status" name="status" defaultValue={filter.status}>
            <option value="active">Activos</option>
            <option value="inactive">Inactivos</option>
            <option value="all">Todos</option>
          </select>
        </div>
        <button className="button" type="submit">Filtrar</button>
        {filtered ? <a className="button" href="/admin/staff">Limpiar</a> : null}
      </form>

      <p className="project-meta">{staff.length === 1 ? '1 persona' : `${staff.length} personas`}{staff.length !== total ? ` de ${total}` : ''}</p>

      {staff.length === 0 ? (
        <div className="board-start">
          <h2>{total ? 'Nadie coincide con estos filtros' : 'Todavía no hay personas registradas'}</h2>
          <p>{total ? 'Prueba otra búsqueda o cambia el estado.' : 'Las personas con acceso al panel aparecen aquí automáticamente.'}</p>
        </div>
      ) : (
        <section className="panel staff-table-panel" aria-label="Personal">
          <div className="users-table-wrap">
            <table className="users-table staff-table">
              <thead>
                <tr>
                  <th scope="col">Persona</th>
                  <th scope="col">Área</th>
                  <th scope="col">Vinculación</th>
                  <th scope="col" className="staff-number">Tareas abiertas</th>
                  <th scope="col" className="staff-number">Vencidas</th>
                  <th scope="col">Estado</th>
                </tr>
              </thead>
              <tbody>
                {staff.map(person => {
                  const load = person.profile_id ? workload[person.profile_id] : undefined;
                  return (
                    <tr key={person.id}>
                      <td>
                        <strong><a href={`/admin/staff/${person.id}`}>{person.name}</a></strong>
                        <span>{person.job_title || 'Sin cargo definido'}</span>
                      </td>
                      <td>{person.area || <span className="staff-muted">Sin área</span>}</td>
                      <td>{EMPLOYMENT_TYPES[person.employment_type]}</td>
                      <td className="staff-number">{person.profile_id ? load?.open ?? 0 : <span className="staff-muted" title="Sin acceso al panel">—</span>}</td>
                      <td className="staff-number">{load?.overdue ? <span className="staff-overdue">{load.overdue}</span> : person.profile_id ? 0 : <span className="staff-muted">—</span>}</td>
                      <td><StaffStatus person={person} absence={away[person.id]} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
