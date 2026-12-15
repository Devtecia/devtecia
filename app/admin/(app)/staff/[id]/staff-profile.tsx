import { EMPLOYMENT_TYPES } from '../../../../../lib/admin/staff-input';
import { TASK_PRIORITIES } from '../../../../../lib/admin/task-input';
import { formatDay, type AssignedTask, type StaffMember } from '../../../../../lib/admin/staff-workload';

export function StaffSummary({ person }: { person: StaffMember }) {
  const rows: [string, string][] = [
    ['Cargo', person.job_title || 'Sin definir'],
    ['Área', person.area || 'Sin definir'],
    ['Vinculación', EMPLOYMENT_TYPES[person.employment_type]],
    ['Correo', person.email || 'Sin registrar'],
    ['Ingreso', formatDay(person.start_date) || 'Sin registrar'],
    ...(person.end_date ? [['Retiro', formatDay(person.end_date)] as [string, string]] : []),
    ['Acceso al panel', person.profile_id ? 'Sí' : 'No'],
  ];
  return (
    <dl className="staff-facts">
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

export function AssignedTaskList({ tasks, hasLogin }: { tasks: AssignedTask[]; hasLogin: boolean }) {
  if (!hasLogin) return <p className="users-empty">Esta persona no tiene acceso al panel, así que no se le pueden asignar tareas.</p>;
  if (tasks.length === 0) return <p className="users-empty">No tiene tareas abiertas asignadas.</p>;
  return (
    <ul className="staff-tasks">
      {tasks.map(task => (
        <li key={task.id}>
          <a href={`/admin/projects/${task.projectKey}?q=${encodeURIComponent(`${task.projectKey} ${task.number}`)}`}>
            <span className="staff-task-code">{task.projectKey} {task.number}</span>
            <strong>{task.title}</strong>
          </a>
          <span className="task-meta">
            <span>{task.projectName}</span>
            <span>{task.statusLabel}</span>
            <span className={`task-priority task-priority--${task.priority}`}>{TASK_PRIORITIES[task.priority]}</span>
            {task.due_date ? <span className={task.overdue ? 'staff-overdue' : undefined}>{task.overdue ? 'Venció el' : 'Vence el'} {formatDay(task.due_date)}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
