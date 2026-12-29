-- 023: варианты ответа в вопросах агента. Агент передаёт список вариантов, на сайте это кнопки.
alter table public.agent_messages add column if not exists options jsonb;

-- Варианты: массив непустых строк, не больше 8, каждая до 200 знаков
create or replace function public.agent_clean_options(p jsonb) returns jsonb
language sql immutable as $$
  select case when p is null or jsonb_typeof(p) <> 'array' then null else (
    select nullif(jsonb_agg(left(btrim(v), 200)), '[]'::jsonb) from (select v from jsonb_array_elements_text(p) with ordinality e(v, n) where btrim(v) <> '' order by n limit 8) s
  ) end
$$;

drop function if exists public.agent_ask(text, text, uuid);
drop function if exists public.agent_chat_post(bigint, text, boolean);

create or replace function public.agent_ask(p_title text, p_body text, p_to uuid default null, p_options jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_to uuid; v_id bigint; v_msg bigint;
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  v_to := coalesce(p_to, case when public.is_manager() then auth.uid() end,
    (select id from profiles where role = 'manager' and active and deleted_at is null order by created_at limit 1));
  if not exists (select 1 from profiles where id = v_to and active and deleted_at is null) then raise exception 'Получатель не найден'; end if;
  insert into agent_threads (kind, title, author_id, status)
  values ('ask', left(coalesce(nullif(btrim(p_title), ''), 'Агенту нужно ваше решение'), 160), v_to, 'answered') returning id into v_id;
  insert into agent_messages (thread_id, from_agent, body, options) values (v_id, true, btrim(p_body), public.agent_clean_options(p_options)) returning id into v_msg;
  insert into notifications (user_id, kind, actor_id, text, ref)
  values (v_to, 'agent', auth.uid(), left(coalesce(nullif(btrim(p_title), ''), 'Агенту нужно ваше решение'), 120), 'agent-c:' || v_id || ':' || v_msg)
  on conflict do nothing;
  return v_id;
end $$;
grant execute on function public.agent_ask(text, text, uuid, jsonb) to authenticated;

create or replace function public.agent_chat_post(p_thread bigint, p_body text, p_as_agent boolean default false, p_options jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare t public.agent_threads; v_id bigint;
begin
  select * into t from agent_threads where id = p_thread for update;
  if not found then raise exception 'Разговор не найден'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  if p_as_agent then
    if not (public.is_agent() or public.is_manager()) then raise exception 'Отвечать от имени агента может только агент'; end if;
    insert into agent_messages (thread_id, from_agent, body, options) values (p_thread, true, btrim(p_body), public.agent_clean_options(p_options)) returning id into v_id;
    update agent_threads set status = case when status = 'closed' then 'closed' else 'answered' end, updated_at = now() where id = p_thread;
    insert into notifications (user_id, kind, actor_id, text, ref)
    values (t.author_id, 'agent', auth.uid(), left(t.title, 120), 'agent-c:' || p_thread || ':' || v_id)
    on conflict do nothing;
  else
    if t.author_id <> auth.uid() then raise exception 'Писать в этот разговор может только его автор'; end if;
    insert into agent_messages (thread_id, body) values (p_thread, btrim(p_body)) returning id into v_id;
    update agent_threads set status = 'waiting', updated_at = now() where id = p_thread;
  end if;
  return v_id;
end $$;

grant execute on function public.agent_chat_post(bigint, text, boolean, jsonb) to authenticated;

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
      'messages', (select jsonb_agg(jsonb_build_object('from', case when m.system then 'system' when m.from_agent then 'agent' else 'user' end, 'text', m.body, 'at', m.created_at, 'options', m.options,
        'files', (select coalesce(jsonb_agg(f || jsonb_build_object('bucket', 'agent-files')), '[]'::jsonb) from jsonb_array_elements(m.files) f)) order by m.id) from agent_messages m where m.thread_id = t.id)
    ) as x
    from agent_threads t where t.status = 'waiting'
  ) s), '[]'::jsonb);
end $$;


notify pgrst, 'reload schema';
