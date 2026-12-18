-- 005: раздел «Проблемные кейсы и жалобы» для ОРП
-- Можно запускать повторно.

-- Поля кейса: номер заказа и контакт клиента
alter table public.tasks add column if not exists order_no text;
alter table public.tasks add column if not exists contact text;

-- Типы задач группы «Жалобы»
insert into public.task_types (name, has_products, sort, icon, color, grp) values
  ('Жалоба клиента', false, 80, '🗣️', 'red', 'Жалобы'),
  ('Проблема с заказом', false, 81, '📦', 'red', 'Жалобы'),
  ('Жалоба на партнёра', false, 82, '🏬', 'red', 'Жалобы'),
  ('Возврат и обмен', false, 83, '↩️', 'red', 'Жалобы'),
  ('Проблемный кейс', false, 84, '🚨', 'red', 'Жалобы')
on conflict (name) do update set grp = 'Жалобы', color = excluded.color, icon = coalesce(public.task_types.icon, excluded.icon), sort = excluded.sort;

-- Задача — кейс или жалоба?
create or replace function public.is_case_type(tid bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.task_types where id = tid and grp = 'Жалобы')
$$;

-- ОРП (роль requester) видит и ведёт все кейсы и жалобы
create or replace function public.can_see_task(t bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() in ('manager', 'executor')
    or exists (select 1 from public.tasks k where k.id = t and (k.created_by = auth.uid()
      or (public.my_role() = 'requester' and public.is_case_type(k.type_id))))
$$;

drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks for select to authenticated using (
  public.my_role() in ('manager', 'executor') or created_by = auth.uid()
  or (public.my_role() = 'requester' and public.is_case_type(type_id))
);

drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks for update to authenticated using (
  public.is_manager() or public.is_assignee(id) or (created_by = auth.uid() and in_queue)
  or (public.my_role() = 'requester' and public.is_case_type(type_id))
) with check (true);

-- Чек-лист кейса ОРП тоже может вести
drop policy if exists checklist_write on public.task_checklist;
create policy checklist_write on public.task_checklist for all to authenticated
  using (public.is_manager() or public.is_assignee(task_id)
    or exists (select 1 from public.tasks k where k.id = task_id and ((k.created_by = auth.uid() and k.in_queue)
      or (public.my_role() = 'requester' and public.is_case_type(k.type_id)))))
  with check (public.is_manager() or public.is_assignee(task_id)
    or exists (select 1 from public.tasks k where k.id = task_id and ((k.created_by = auth.uid() and k.in_queue)
      or (public.my_role() = 'requester' and public.is_case_type(k.type_id)))));
