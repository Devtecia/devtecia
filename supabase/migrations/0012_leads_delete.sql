-- Admins can delete a lead.
-- The data policy (Ley 1581 de 2012) promises to erase a person's data on request, and
-- 0010 left the team with no way to remove a lead. This opens exactly one door: an active
-- admin deletes a row from /admin/leads/<id>. Members still only read leads and edit the
-- status and the note; nobody but the service role inserts.
-- The delete is final: no trash, no copy of the row and no audit row are kept.

create policy "Admins delete leads" on public.leads
  for delete to authenticated using (public.is_admin());

-- The table grant alone lets nobody through: the policy above still filters every row.
grant delete on public.leads to authenticated;
