-- 021: файлы в чате с агентом (фото, Excel, Word, PDF, текст). Хранятся в закрытом бакете agent-files,
-- путь <id разговора>/<uuid>-<имя>. Видят те, кто видит разговор: автор, руководитель, агент.
alter table public.agent_messages add column if not exists files jsonb not null default '[]'::jsonb;
alter table public.agent_messages drop constraint if exists agent_messages_body_check;
alter table public.agent_messages add constraint agent_messages_body_check check (length(body) <= 20000);

create or replace function public.can_see_agent_thread(p bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.agent_threads t where t.id = p and (t.author_id = auth.uid() or public.is_manager() or public.is_agent()))
$$;
grant execute on function public.can_see_agent_thread(bigint) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('agent-files', 'agent-files', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

drop policy if exists agent_files_obj_select on storage.objects;
create policy agent_files_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'agent-files' and public.can_see_agent_thread(nullif(split_part(name, '/', 1), '')::bigint));
drop policy if exists agent_files_obj_insert on storage.objects;
create policy agent_files_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'agent-files' and public.can_see_agent_thread(nullif(split_part(name, '/', 1), '')::bigint));
drop policy if exists agent_files_obj_delete on storage.objects;
create policy agent_files_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'agent-files' and (owner_id = auth.uid()::text or public.is_manager()));

-- Прикрепить файлы к своему сообщению (после загрузки в agent-files). Путь должен быть в папке этого разговора.
create or replace function public.agent_message_files(p_message bigint, p_files jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare m public.agent_messages; f jsonb;
begin
  select * into m from agent_messages where id = p_message for update;
  if not found or m.author_id is distinct from auth.uid() then raise exception 'Сообщение не найдено'; end if;
  if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(m.files) + jsonb_array_length(p_files) > 10 then raise exception 'Не больше 10 файлов в сообщении'; end if;
  for f in select * from jsonb_array_elements(p_files) loop
    if split_part(f->>'path', '/', 1) <> m.thread_id::text or coalesce(f->>'name', '') = '' then raise exception 'Неверный файл'; end if;
  end loop;
  update agent_messages set files = files || (select jsonb_agg(jsonb_build_object('name', left(x->>'name', 200), 'path', x->>'path', 'size', (x->>'size')::int, 'mime', left(x->>'mime', 100))) from jsonb_array_elements(p_files) x)
  where id = p_message;
end $$;
grant execute on function public.agent_message_files(bigint, jsonb) to authenticated;

-- Входящие агента: теперь с файлами сообщений и задачи (путь в бакете agent-files или task-files)
create or replace function public.agent_inbox()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  return coalesce((select jsonb_agg(x order by x->>'updated_at') from (
    select jsonb_build_object(
      'id', t.id, 'kind', t.kind, 'title', t.title, 'updated_at', t.updated_at,
      'author', (select full_name from profiles where id = t.author_id),
      'task', case when t.task_id is not null then (select jsonb_build_object('id', k.id, 'title', k.title, 'status', k.status, 'partner', k.partner, 'category', k.category, 'models_count', k.models_count, 'description', k.description, 'due_date', k.due_date,
        'files', (select coalesce(jsonb_agg(jsonb_build_object('bucket', 'task-files', 'name', tf.name, 'path', tf.path, 'mime', tf.mime) order by tf.id), '[]'::jsonb) from task_files tf where tf.task_id = k.id)) from tasks k where k.id = t.task_id) end,
      'skill', case when t.kind = 'test' then (select jsonb_build_object('slug', i.slug, 'title', i.title, 'version', i.version) from agent_items i where i.id = t.item_id) end,
      'test_body', case when t.kind = 'test' then coalesce(t.draft_body, (select body from agent_changes where id = t.change_id)) end,
      'messages', (select jsonb_agg(jsonb_build_object('from', case when m.system then 'system' when m.from_agent then 'agent' else 'user' end, 'text', m.body, 'at', m.created_at,
        'files', (select coalesce(jsonb_agg(f || jsonb_build_object('bucket', 'agent-files')), '[]'::jsonb) from jsonb_array_elements(m.files) f)) order by m.id) from agent_messages m where m.thread_id = t.id)
    ) as x
    from agent_threads t where t.status = 'waiting'
  ) s), '[]'::jsonb);
end $$;

notify pgrst, 'reload schema';
