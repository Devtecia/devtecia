import 'server-only';
import { cache } from 'react';
import { createClient } from '../supabase/server';
import type { StaffMember, StaffPrivate, TeamAbsence, TimeOffRequest, WorkloadProject, WorkloadTask } from './staff-workload';

const STAFF_COLUMNS = 'id, profile_id, name, email, job_title, area, employment_type, start_date, end_date, active';
const TIME_OFF_COLUMNS = 'id, staff_id, kind, start_date, end_date, note, status, created_at';
const PAGE = 500;

export const listStaff = cache(async (): Promise<StaffMember[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase.from('staff').select(STAFF_COLUMNS).order('name').order('id').limit(1000).returns<StaffMember[]>();
  if (error) throw new Error('Could not load staff.');
  return data ?? [];
});

export async function getStaffMember(id: string): Promise<StaffMember | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('staff').select(STAFF_COLUMNS).eq('id', id).maybeSingle<StaffMember>();
  if (error) throw new Error('Could not load the staff member.');
  return data;
}

/** Row level security returns nothing to non-admins, so callers get null instead of an error. */
export async function getStaffPrivate(id: string): Promise<StaffPrivate | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('staff_private').select('phone, emergency_contact, notes').eq('staff_id', id).maybeSingle<StaffPrivate>();
  if (error) throw new Error('Could not load private staff data.');
  return data;
}

/** Unarchived assigned tasks and their projects. Pass a profile id to load one person's work only. */
export async function loadAssignedWork(profileId?: string): Promise<{ tasks: WorkloadTask[]; projects: WorkloadProject[] }> {
  const supabase = await createClient();
  const { data: projects, error: projectsError } = await supabase.from('projects')
    .select('id, key, name, statuses').is('archived_at', null).limit(1000).returns<WorkloadProject[]>();
  if (projectsError) throw new Error('Could not load projects.');

  const tasks: WorkloadTask[] = [];
  for (let offset = 0; ; offset += PAGE) {
    let request = supabase.from('tasks')
      .select('id, project_id, number, title, status, priority, due_date, assignee_id')
      .is('archived_at', null);
    request = profileId ? request.eq('assignee_id', profileId) : request.not('assignee_id', 'is', null);
    const { data, error } = await request.order('id').range(offset, offset + PAGE - 1).returns<WorkloadTask[]>();
    if (error) throw new Error('Could not load assigned tasks.');
    tasks.push(...data ?? []);
    if (!data || data.length < PAGE) break;
  }
  return { tasks, projects: projects ?? [] };
}

/** Requests the signed in person may see: everything for admins, their own for members. */
export async function listTimeOff(staffId?: string): Promise<TimeOffRequest[]> {
  const supabase = await createClient();
  let request = supabase.from('time_off').select(TIME_OFF_COLUMNS);
  if (staffId) request = request.eq('staff_id', staffId);
  const { data, error } = await request.order('start_date', { ascending: false }).order('id').limit(200).returns<TimeOffRequest[]>();
  if (error) throw new Error('Could not load time off.');
  return data ?? [];
}

/** Approved absences in a date range for the whole team. Never includes notes. */
export async function listTeamAbsences(from: string, to: string): Promise<TeamAbsence[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('team_time_off', { p_from: from, p_to: to });
  if (error) throw new Error('Could not load team absences.');
  return (data ?? []) as TeamAbsence[];
}
