-- 007: архив и корзина задач. Убрать свою задачу (автор, ответственный или руководитель) может любой пользователь.
alter table public.tasks add column if not exists bin text check (bin in ('archive', 'trash'));
alter table public.tasks add column if not exists binned_at timestamptz;
alter table public.tasks add column if not exists binned_by uuid references public.profiles (id);
create index if not exists tasks_bin_idx on public.tasks (bin);

create or replace function public.can_bin_task(t bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_manager() or public.is_assignee(t)
    or exists (select 1 from public.tasks k where k.id = t and k.created_by = auth.uid())
$$;

-- В архив / в корзину / восстановить (target = null)
create or replace function public.set_task_bin(task_id bigint, target text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.can_bin_task(task_id) then
    raise exception 'Можно убрать только свою задачу';
  end if;
  if target is not null and target not in ('archive', 'trash') then
    raise exception 'Неизвестное место: %', target;
  end if;
  update public.tasks set bin = target, binned_at = case when target is null then null else now() end,
    binned_by = case when target is null then null else auth.uid() end
  where id = task_id;
  insert into public.task_history (task_id, actor_id, action, details)
  values (task_id, auth.uid(), 'bin', jsonb_build_object('to', target));
end $$;

-- Удалить навсегда можно только из корзины
create or replace function public.purge_task(task_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not (public.is_manager()
      or exists (select 1 from public.tasks k where k.id = task_id and k.created_by = auth.uid())) then
    raise exception 'Удалить навсегда может автор задачи или руководитель';
  end if;
  if not exists (select 1 from public.tasks k where k.id = task_id and k.bin = 'trash') then
    raise exception 'Сначала переместите задачу в корзину';
  end if;
  delete from public.tasks where id = task_id;
end $$;

grant execute on function public.set_task_bin(bigint, text) to authenticated;
grant execute on function public.purge_task(bigint) to authenticated;
