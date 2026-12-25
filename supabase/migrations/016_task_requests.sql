-- 016: задача коллеге как запрос. Любой сотрудник отправляет задачу другому, тот принимает или отклоняет.
-- request_state: pending — ждём ответа, declined — отклонили, null — обычная задача (запроса нет или его приняли).
-- Пока запрос не принят, задача не в очереди и не на доске; после «Принять» человек становится ответственным.
alter table public.tasks add column if not exists request_to uuid references public.profiles (id) on delete set null;
alter table public.tasks add column if not exists request_by uuid references public.profiles (id) on delete set null;
alter table public.tasks add column if not exists request_state text check (request_state in ('pending', 'declined'));
alter table public.tasks add column if not exists request_comment text;
create index if not exists tasks_request_idx on public.tasks (request_to) where request_state is not null;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('assigned', 'comment', 'taken', 'closed', 'due', 'overdue', 'kudos', 'reward', 'quest', 'request', 'request_yes', 'request_no'));

-- Поля запроса меняют только функции ниже (они ставят отметку app.task_request на время своей транзакции)
create or replace function public.tasks_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare by_request boolean := coalesce(current_setting('app.task_request', true), '') = '1';
begin
  new.updated_at := now();
  -- изменения из внутренних триггеров (например, снятие с очереди при назначении) не проверяем
  if pg_trigger_depth() = 1 and not by_request then
    if not public.is_manager() and (new.priority is distinct from old.priority
       or new.in_queue is distinct from old.in_queue
       or new.team_id is distinct from old.team_id
       or new.created_by is distinct from old.created_by
       or new.legacy is distinct from old.legacy) then
      raise exception 'Недостаточно прав для изменения этого поля';
    end if;
    -- auth.uid() пуст у сервера и при удалении сотрудника (on delete set null)
    if auth.uid() is not null and (new.request_to, new.request_by, new.request_state, new.request_comment)
       is distinct from (old.request_to, old.request_by, old.request_state, old.request_comment) then
      raise exception 'Запрос на задачу меняется только кнопками «Принять» и «Отклонить»';
    end if;
  end if;
  -- вернули в очередь — запроса больше нет
  if new.in_queue and not old.in_queue then
    new.request_to := null; new.request_by := null; new.request_state := null; new.request_comment := null;
  end if;
  if new.status in ('done', 'not_done') and old.status not in ('done', 'not_done') then
    new.closed_at := now();
  elsif new.status not in ('done', 'not_done') then
    new.closed_at := null;
  end if;
  if new.status = 'not_done' and coalesce(new.reason, '') = '' then
    raise exception 'Для статуса «Не завершена» нужна причина';
  end if;
  return new;
end $$;

-- Задачу назначили напрямую, пока запрос ждал ответа, — запрос снимается
create or replace function public.trg_request_assigned() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.tasks set request_state = null, request_comment = null where id = new.task_id and request_state is not null;
  return new;
end $$;
drop trigger if exists request_assigned on public.task_assignees;
create trigger request_assigned after insert on public.task_assignees for each row execute function public.trg_request_assigned();

-- Получатель запроса и ответственный видят задачу при любой роли (раньше ОРП видел только свои и кейсы)
create or replace function public.can_see_task(t bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() in ('manager', 'executor')
    or (public.my_role() is not null and (public.is_assignee(t)
      or exists (select 1 from public.tasks k where k.id = t and (k.created_by = auth.uid()
        or (k.request_to = auth.uid() and k.request_state is not null)
        or (public.my_role() = 'requester' and public.is_case_type(k.type_id))))))
$$;

drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks for select to authenticated using (
  public.my_role() in ('manager', 'executor') or created_by = auth.uid()
  or (request_to = auth.uid() and request_state is not null) or public.is_assignee(id)
  or (public.my_role() = 'requester' and public.is_case_type(type_id))
);
drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks for insert to authenticated with check (
  public.my_role() is not null and (public.is_manager() or (created_by = auth.uid() and not legacy))
  and request_to is null and request_by is null and request_state is null and request_comment is null
);
drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks for update to authenticated using (
  public.my_role() in ('manager', 'executor') or public.is_assignee(id) or (created_by = auth.uid() and in_queue)
  or (public.my_role() = 'requester' and public.is_case_type(type_id))
) with check (true);
drop policy if exists products_write on public.task_products;
create policy products_write on public.task_products for all to authenticated
  using (public.my_role() in ('manager', 'executor') or public.is_assignee(task_id))
  with check (public.my_role() in ('manager', 'executor') or public.is_assignee(task_id));

-- Отправить задачу человеку (или другому, если первый отклонил)
create or replace function public.send_task_request(p_task bigint, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
declare k public.tasks;
begin
  select * into k from public.tasks where id = p_task for update;
  if k.id is null or public.my_role() is null or not (public.is_manager() or k.created_by = auth.uid()) then
    raise exception 'Отправить задачу может её автор или руководитель';
  end if;
  if p_to = auth.uid() then raise exception 'Выберите коллегу, а не себя'; end if;
  if not exists (select 1 from public.profiles where id = p_to and active and deleted_at is null) then
    raise exception 'Этот сотрудник недоступен';
  end if;
  if k.bin is not null then raise exception 'Задача в архиве или корзине'; end if;
  if k.status not in ('new', 'postponed') or exists (select 1 from public.task_assignees a where a.task_id = p_task) then
    raise exception 'У задачи уже есть ответственный';
  end if;
  if k.request_state = 'pending' and k.request_to = p_to then raise exception 'Запрос уже отправлен этому сотруднику'; end if;
  perform set_config('app.task_request', '1', true);
  update public.tasks set in_queue = false, status = 'new', postponed_until = null,
    request_to = p_to, request_by = auth.uid(), request_state = 'pending', request_comment = null where id = p_task;
  perform set_config('app.task_request', '', true);
  insert into public.task_history (task_id, actor_id, action, details) values (p_task, auth.uid(), 'request', jsonb_build_object('user_id', p_to));
  perform public.notify_user(p_to, 'request', p_task, k.title);
end $$;

-- Отозвать запрос: задача уходит в общую очередь
create or replace function public.cancel_task_request(p_task bigint) returns void
language plpgsql security definer set search_path = public as $$
declare k public.tasks;
begin
  select * into k from public.tasks where id = p_task for update;
  if k.id is null or public.my_role() is null or not (public.is_manager() or k.created_by = auth.uid()) then
    raise exception 'Отозвать запрос может автор задачи или руководитель';
  end if;
  if k.request_state is null then raise exception 'Запроса уже нет: задачу приняли или забрали'; end if;
  perform set_config('app.task_request', '1', true);
  update public.tasks set in_queue = true where id = p_task;
  perform set_config('app.task_request', '', true);
  insert into public.task_history (task_id, actor_id, action, details) values (p_task, auth.uid(), 'request_cancel', '{}');
end $$;

-- Ответ получателя
create or replace function public.answer_task_request(p_task bigint, p_accept boolean, p_comment text default null) returns void
language plpgsql security definer set search_path = public as $$
declare k public.tasks; why text := nullif(left(trim(coalesce(p_comment, '')), 500), '');
begin
  select * into k from public.tasks where id = p_task for update;
  if k.id is null or public.my_role() is null or k.request_to is distinct from auth.uid() then
    raise exception 'Этот запрос отозван или отправлен другому';
  end if;
  if k.request_state is null then
    if public.is_assignee(p_task) then raise exception 'Вы уже приняли эту задачу'; end if;
    raise exception 'Этот запрос отозван или отправлен другому';
  end if;
  if k.request_state = 'declined' then raise exception 'Вы уже отклонили эту задачу'; end if;
  if k.bin is not null then raise exception 'Автор убрал эту задачу в архив или корзину'; end if;
  perform set_config('app.task_request', '1', true);
  if p_accept then
    update public.tasks set request_state = null, request_comment = null, assigned_at = now() where id = p_task;
    insert into public.task_assignees (task_id, user_id, assigned_by) values (p_task, auth.uid(), k.request_by) on conflict do nothing;
  else
    update public.tasks set request_state = 'declined', request_comment = why where id = p_task;
  end if;
  perform set_config('app.task_request', '', true);
  insert into public.task_history (task_id, actor_id, action, details)
  values (p_task, auth.uid(), case when p_accept then 'request_yes' else 'request_no' end, jsonb_build_object('comment', why));
  perform public.notify_user(k.request_by, case when p_accept then 'request_yes' else 'request_no' end, p_task,
    k.title || case when not p_accept and why is not null then '. Причина: ' || why else '' end);
end $$;

-- То же из бота: сервер отвечает от имени сотрудника, чей Telegram нажал кнопку
create or replace function public.answer_task_request_as(p_user uuid, p_task bigint, p_accept boolean, p_comment text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform public.answer_task_request(p_task, p_accept, p_comment);
end $$;

revoke all on function public.send_task_request(bigint, uuid), public.cancel_task_request(bigint),
  public.answer_task_request(bigint, boolean, text) from public, anon;
grant execute on function public.send_task_request(bigint, uuid), public.cancel_task_request(bigint),
  public.answer_task_request(bigint, boolean, text) to authenticated;
revoke all on function public.answer_task_request_as(uuid, bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.answer_task_request_as(uuid, bigint, boolean, text) to service_role;
