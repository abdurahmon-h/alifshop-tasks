-- 022: агент сам пишет на сайт, когда остановился и ждёт решения (вид разговора 'ask').
-- Разговор создаётся от имени получателя (руководителя), чтобы тот мог ответить; ответ уходит агенту во входящие.
alter table public.agent_threads drop constraint if exists agent_threads_kind_check;
alter table public.agent_threads add constraint agent_threads_kind_check check (kind in ('chat', 'test', 'ask'));

create or replace function public.agent_ask(p_title text, p_body text, p_to uuid default null)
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
  insert into agent_messages (thread_id, from_agent, body) values (v_id, true, btrim(p_body)) returning id into v_msg;
  insert into notifications (user_id, kind, actor_id, text, ref)
  values (v_to, 'agent', auth.uid(), left(coalesce(nullif(btrim(p_title), ''), 'Агенту нужно ваше решение'), 120), 'agent-c:' || v_id || ':' || v_msg)
  on conflict do nothing;
  return v_id;
end $$;
grant execute on function public.agent_ask(text, text, uuid) to authenticated;

-- Ответ агента: уведомление автору всегда (агент может работать в браузере того же руководителя)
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

notify pgrst, 'reload schema';
