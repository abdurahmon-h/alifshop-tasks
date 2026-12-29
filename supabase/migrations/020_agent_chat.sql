-- 020: чат с AI Content Manager и песочница во вкладке «Агент».
-- Сотрудник пишет агенту или отправляет изменение навыка на пробный запуск. Сообщения ждут на сайте.
-- AI Content Manager по расписанию забирает новые (agent_inbox) и отвечает (agent_chat_post с p_as_agent).
-- Отвечать от имени агента может профиль «Content AI» или руководитель (агент работает в его браузере).

create or replace function public.is_agent() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.full_name ilike 'Content AI' and p.active and p.deleted_at is null)
$$;
grant execute on function public.is_agent() to authenticated;

create table if not exists public.agent_threads (
  id bigint generated always as identity primary key,
  kind text not null default 'chat' check (kind in ('chat', 'test')),
  title text not null check (length(title) between 1 and 160),
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  item_id bigint references public.agent_items (id) on delete set null,
  change_id bigint references public.agent_changes (id) on delete set null,
  draft_body text check (draft_body is null or length(draft_body) <= 200000),
  task_id bigint references public.tasks (id) on delete set null,
  status text not null default 'waiting' check (status in ('waiting', 'answered', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists agent_threads_author_idx on public.agent_threads (author_id, updated_at desc);
create index if not exists agent_threads_status_idx on public.agent_threads (status, updated_at);
alter table public.agent_threads enable row level security;
drop policy if exists agent_threads_select on public.agent_threads;
create policy agent_threads_select on public.agent_threads for select to authenticated
  using (author_id = auth.uid() or public.is_manager() or public.is_agent());
revoke all on public.agent_threads from anon, authenticated;
grant select on public.agent_threads to authenticated;

create table if not exists public.agent_messages (
  id bigint generated always as identity primary key,
  thread_id bigint not null references public.agent_threads (id) on delete cascade,
  from_agent boolean not null default false,
  system boolean not null default false,
  author_id uuid default auth.uid() references public.profiles (id) on delete set null,
  body text not null check (length(body) between 1 and 20000),
  created_at timestamptz not null default now()
);
create index if not exists agent_messages_thread_idx on public.agent_messages (thread_id, id);
alter table public.agent_messages enable row level security;
drop policy if exists agent_messages_select on public.agent_messages;
create policy agent_messages_select on public.agent_messages for select to authenticated
  using (exists (select 1 from public.agent_threads t where t.id = thread_id and (t.author_id = auth.uid() or public.is_manager() or public.is_agent())));
revoke all on public.agent_messages from anon, authenticated;
grant select on public.agent_messages to authenticated;

-- Новый разговор или пробный запуск
create or replace function public.agent_chat_start(p_kind text, p_title text, p_body text, p_item bigint, p_change bigint, p_draft text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if auth.uid() is null or (public.bot_level() is null and not public.is_manager()) then raise exception 'Нет доступа к разделу агента'; end if;
  if p_kind not in ('chat', 'test') then raise exception 'Неизвестный вид'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Напишите сообщение'; end if;
  if p_kind = 'test' and p_item is null and p_change is null then raise exception 'Выберите навык для проверки'; end if;
  if p_change is not null and not exists (select 1 from agent_changes where id = p_change) then raise exception 'Запрос не найден'; end if;
  insert into agent_threads (kind, title, item_id, change_id, draft_body)
  values (p_kind, left(coalesce(nullif(btrim(p_title), ''), left(btrim(p_body), 80)), 160),
    coalesce(p_item, (select item_id from agent_changes where id = p_change)), p_change,
    case when p_kind = 'test' and p_change is null then p_draft end)
  returning id into v_id;
  insert into agent_messages (thread_id, body) values (v_id, btrim(p_body));
  return v_id;
end $$;
grant execute on function public.agent_chat_start(text, text, text, bigint, bigint, text) to authenticated;

-- Сообщение в разговор. p_as_agent — ответ AI Content Manager (профиль Content AI или руководитель).
create or replace function public.agent_chat_post(p_thread bigint, p_body text, p_as_agent boolean default false)
returns bigint language plpgsql security definer set search_path = public as $$
declare t public.agent_threads; v_id bigint;
begin
  select * into t from agent_threads where id = p_thread for update;
  if not found then raise exception 'Разговор не найден'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  if p_as_agent then
    if not (public.is_agent() or public.is_manager()) then raise exception 'Отвечать от имени агента может только агент'; end if;
    insert into agent_messages (thread_id, from_agent, body) values (p_thread, true, btrim(p_body)) returning id into v_id;
    update agent_threads set status = case when status = 'closed' then 'closed' else 'answered' end, updated_at = now() where id = p_thread;
    if t.author_id <> auth.uid() then
      insert into notifications (user_id, kind, actor_id, text, ref)
      values (t.author_id, 'agent', auth.uid(), left(t.title, 120), 'agent-c:' || p_thread || ':' || v_id)
      on conflict do nothing;
    end if;
  else
    if t.author_id <> auth.uid() then raise exception 'Писать в этот разговор может только его автор'; end if;
    insert into agent_messages (thread_id, body) values (p_thread, btrim(p_body)) returning id into v_id;
    update agent_threads set status = 'waiting', updated_at = now() where id = p_thread;
  end if;
  return v_id;
end $$;
grant execute on function public.agent_chat_post(bigint, text, boolean) to authenticated;

-- Закрыть или вернуть разговор
create or replace function public.agent_chat_close(p_thread bigint, p_closed boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update agent_threads set status = case when p_closed then 'closed' else 'answered' end, updated_at = now()
  where id = p_thread and (author_id = auth.uid() or public.is_manager());
  if not found then raise exception 'Разговор не найден'; end if;
end $$;
grant execute on function public.agent_chat_close(bigint, boolean) to authenticated;

-- Задача агенту из чата: сразу на доске, ответственный Content AI, разговор ждёт агента
create or replace function public.agent_chat_task(p_thread bigint, p_type bigint, p_title text, p_partner text, p_category text, p_models int, p_description text, p_due date)
returns bigint language plpgsql security definer set search_path = public as $$
declare t public.agent_threads; v_ai uuid; v_task bigint; v_type text;
begin
  if auth.uid() is null or (public.bot_level() is null and not public.is_manager()) then raise exception 'Нет доступа к разделу агента'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'Напишите, что сделать'; end if;
  select id into v_ai from profiles where full_name ilike 'Content AI' and active and deleted_at is null limit 1;
  if v_ai is null then raise exception 'Профиль Content AI не найден'; end if;
  select name into v_type from task_types where id = p_type;
  if p_thread is null then
    insert into agent_threads (kind, title) values ('chat', left(btrim(p_title), 160)) returning * into t;
  else
    select * into t from agent_threads where id = p_thread for update;
    if not found or t.author_id <> auth.uid() then raise exception 'Разговор не найден'; end if;
    if t.task_id is not null then raise exception 'Задача по этому разговору уже поставлена'; end if;
  end if;
  insert into tasks (title, type_id, partner, category, models_count, description, due_date, status, in_queue, assigned_at, created_by)
  values (left(btrim(p_title), 160), p_type, nullif(btrim(coalesce(p_partner, '')), ''), nullif(btrim(coalesce(p_category, '')), ''),
    p_models, concat_ws(E'\n\n', nullif(btrim(coalesce(p_description, '')), ''), 'Поставлено из чата с агентом'), p_due, 'new', false, now(), auth.uid())
  returning id into v_task;
  insert into task_assignees (task_id, user_id) values (v_task, v_ai);
  update agent_threads set task_id = v_task, status = 'waiting', updated_at = now() where id = t.id;
  insert into agent_messages (thread_id, system, body) values (t.id, true,
    'Поставлена задача № ' || v_task || coalesce(' «' || v_type || '»', '') || ': ' || left(btrim(p_title), 160)
    || coalesce(E'\nПартнёр: ' || nullif(btrim(coalesce(p_partner, '')), ''), '')
    || coalesce(E'\nКатегория: ' || nullif(btrim(coalesce(p_category, '')), ''), '')
    || coalesce(E'\nТоваров: ' || p_models, '')
    || coalesce(E'\nСрок: ' || to_char(p_due, 'DD.MM.YYYY'), '')
    || coalesce(E'\n' || nullif(btrim(coalesce(p_description, '')), ''), ''));
  return t.id;
end $$;
grant execute on function public.agent_chat_task(bigint, bigint, text, text, text, int, text, date) to authenticated;

-- Входящие для AI Content Manager: разговоры, где ждут ответа, с историей и текстом навыка для пробного запуска
create or replace function public.agent_inbox()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  return coalesce((select jsonb_agg(x order by x->>'updated_at') from (
    select jsonb_build_object(
      'id', t.id, 'kind', t.kind, 'title', t.title, 'updated_at', t.updated_at,
      'author', (select full_name from profiles where id = t.author_id),
      'task', case when t.task_id is not null then (select jsonb_build_object('id', k.id, 'title', k.title, 'status', k.status, 'partner', k.partner, 'category', k.category, 'models_count', k.models_count, 'description', k.description, 'due_date', k.due_date) from tasks k where k.id = t.task_id) end,
      'skill', case when t.kind = 'test' then (select jsonb_build_object('slug', i.slug, 'title', i.title, 'version', i.version) from agent_items i where i.id = t.item_id) end,
      'test_body', case when t.kind = 'test' then coalesce(t.draft_body, (select body from agent_changes where id = t.change_id)) end,
      'messages', (select jsonb_agg(jsonb_build_object('from', case when m.system then 'system' when m.from_agent then 'agent' else 'user' end, 'text', m.body, 'at', m.created_at) order by m.id) from agent_messages m where m.thread_id = t.id)
    ) as x
    from agent_threads t where t.status = 'waiting'
  ) s), '[]'::jsonb);
end $$;
grant execute on function public.agent_inbox() to authenticated;

notify pgrst, 'reload schema';
