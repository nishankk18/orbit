-- Deleting an account failed for anyone who had created a task, comment, node or custom field.
-- Their created_by is `on delete set null`, but each table's BEFORE UPDATE trigger pins created_by
-- to its old value (so nobody can rewrite authorship), which silently undid the SET NULL and the
-- foreign key check then rejected the delete. The Worker had already run prepare_account_deletion,
-- so the person was left half deleted.
--
-- This trigger runs after the pinning ones (triggers fire in name order, hence "zz_") and lets
-- created_by go to null only when that user no longer exists, i.e. during the cascade itself.

create function private.release_deleted_author() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from auth.users where id = new.created_by) then
    new.created_by := null;
  end if;
  return new;
end $$;

revoke execute on function private.release_deleted_author() from public, anon, authenticated;

create trigger zz_release_deleted_author before update on public.tasks
  for each row when (new.created_by is not null) execute function private.release_deleted_author();
create trigger zz_release_deleted_author before update on public.comments
  for each row when (new.created_by is not null) execute function private.release_deleted_author();
create trigger zz_release_deleted_author before update on public.nodes
  for each row when (new.created_by is not null) execute function private.release_deleted_author();
create trigger zz_release_deleted_author before update on public.custom_fields
  for each row when (new.created_by is not null) execute function private.release_deleted_author();
