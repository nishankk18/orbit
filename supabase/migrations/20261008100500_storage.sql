-- Orbit file storage.
--   attachments (private): {workspace_id}/{task_id}/{uuid}-{filename}; readable by anyone who can
--                          see the task, uploadable by anyone who can comment on it.
--   avatars (public):      {user_id}/{filename}; each person manages their own folder.

insert into storage.buckets (id, name, public, file_size_limit)
values
  ('attachments', 'attachments', false, 52428800),
  ('avatars', 'avatars', true, 5242880)
on conflict (id) do nothing;

create function private.task_list_from_path(object_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select t.list_id from public.tasks t where t.id = private.try_uuid((storage.foldername(object_name))[2])
$$;

grant execute on function private.task_list_from_path(text) to authenticated;

create policy "attachments: read where the task is visible" on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and private.task_list_from_path(name) = any ((select private.my_node_ids(1))::uuid[]));
create policy "attachments: upload where I can comment" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and private.task_list_from_path(name) = any ((select private.my_node_ids(2))::uuid[]));
create policy "attachments: remove my own or as an editor" on storage.objects for delete to authenticated
  using (
    bucket_id = 'attachments'
    and (owner_id = (select auth.uid())::text or private.task_list_from_path(name) = any ((select private.my_node_ids(3))::uuid[]))
  );

create policy "avatars: manage my own folder" on storage.objects for all to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
