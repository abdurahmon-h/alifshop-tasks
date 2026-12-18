-- 006: исполнители могут править поля любой задачи (тип, срок, партнёр, категория, описание, товары).
-- Приоритет, команду и очередь по-прежнему меняет только руководитель (триггер tasks_before_update).
drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks for update to authenticated using (
  public.my_role() in ('manager', 'executor') or (created_by = auth.uid() and in_queue)
  or (public.my_role() = 'requester' and public.is_case_type(type_id))
) with check (true);

drop policy if exists products_write on public.task_products;
create policy products_write on public.task_products for all to authenticated
  using (public.my_role() in ('manager', 'executor'))
  with check (public.my_role() in ('manager', 'executor'));

-- Исполнители тоже назначают и снимают ответственных
drop policy if exists assignees_executor on public.task_assignees;
create policy assignees_executor on public.task_assignees for all to authenticated
  using (public.my_role() = 'executor') with check (public.my_role() = 'executor');
