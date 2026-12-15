import { daysInclusive, TIME_OFF_KINDS, TIME_OFF_STATUSES } from '../../../../../lib/admin/staff-input';
import { formatRange, type TeamAbsence, type TimeOffRequest } from '../../../../../lib/admin/staff-workload';
import type { TimeOffActionState } from '../actions';
import { TimeOffRowActions, type TimeOffDecision } from './time-off-forms';

type Viewer = { isAdmin: boolean; staffId?: string };

/** Admins decide pending requests and can cancel approved ones; owners can withdraw while pending. */
export function decisionsFor(request: TimeOffRequest, viewer: Viewer): TimeOffDecision[] {
  if (viewer.isAdmin) {
    if (request.status === 'pending') return ['approved', 'rejected'];
    if (request.status === 'approved') return ['cancelled'];
    return [];
  }
  return request.status === 'pending' && request.staff_id === viewer.staffId ? ['cancelled'] : [];
}

type TableProps = {
  requests: TimeOffRequest[];
  names: Record<string, string>;
  viewer: Viewer;
  showPerson?: boolean;
  action: (state: TimeOffActionState, formData: FormData) => Promise<TimeOffActionState>;
  empty: string;
};

export function TimeOffTable({ requests, names, viewer, showPerson = true, action, empty }: TableProps) {
  if (requests.length === 0) return <p className="users-empty">{empty}</p>;
  return (
    <div className="users-table-wrap">
      <table className="users-table staff-table">
        <thead>
          <tr>
            {showPerson ? <th scope="col">Persona</th> : null}
            <th scope="col">Tipo</th>
            <th scope="col">Fechas</th>
            <th scope="col">Estado</th>
            <th scope="col"><span className="visually-hidden">Acciones</span></th>
          </tr>
        </thead>
        <tbody>
          {requests.map(request => {
            const name = names[request.staff_id] ?? 'Persona retirada';
            const days = daysInclusive(request.start_date, request.end_date);
            return (
              <tr key={request.id}>
                {showPerson ? <td><strong><a href={`/admin/staff/${request.staff_id}`}>{name}</a></strong></td> : null}
                <td>{TIME_OFF_KINDS[request.kind]}{request.note ? <span className="time-off-note">{request.note}</span> : null}</td>
                <td><span className="time-off-dates">{formatRange(request.start_date, request.end_date)}</span><span className="time-off-note">{days === 1 ? '1 día' : `${days} días`}</span></td>
                <td><span className={`member-status time-off-status--${request.status}`}>{TIME_OFF_STATUSES[request.status]}</span></td>
                <td>
                  <TimeOffRowActions action={action} id={request.id} decisions={decisionsFor(request, viewer)}
                    subject={`${TIME_OFF_KINDS[request.kind].toLocaleLowerCase('es')} de ${name}`} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function TeamAbsenceList({ absences, names }: { absences: TeamAbsence[]; names: Record<string, string> }) {
  if (absences.length === 0) return <p className="users-empty">Nadie tiene ausencias aprobadas en los próximos 60 días.</p>;
  return (
    <ul className="absence-list">
      {absences.map(absence => (
        <li key={`${absence.staff_id}-${absence.start_date}`}>
          <strong>{names[absence.staff_id] ?? 'Persona retirada'}</strong>
          <span>{TIME_OFF_KINDS[absence.kind]} · {formatRange(absence.start_date, absence.end_date)}</span>
        </li>
      ))}
    </ul>
  );
}
