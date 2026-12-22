-- 010: уведомления внутри сайта (колокольчик). Заполняются триггерами в базе,
-- поэтому приходят при любом действии: с сайта, из бота или из импорта.
create table if not exists public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('assigned', 'comment', 'taken', 'closed', 'due', 'overdue', 'kudos')),
  task_id bigint references public.tasks (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  text text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
drop policy if exists notif_select on public.notifications;
create policy notif_select on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists notif_update on public.notifications;
create policy notif_update on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists notif_delete on public.notifications;
create policy notif_delete on public.notifications for delete to authenticated using (user_id = auth.uid());
grant select, update, delete on public.notifications to authenticated;

-- одно уведомление; себе о своих же действиях не пишем
create or replace function public.notify_user(p_user uuid, p_kind text, p_task bigint, p_text text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user = auth.uid() then return; end if;
  if not exists (select 1 from profiles where id = p_user and active and deleted_at is null) then return; end if;
  insert into notifications (user_id, kind, task_id, actor_id, text) values (p_user, p_kind, p_task, auth.uid(), coalesce(p_text, ''));
end $$;

-- назначили на задачу
create or replace function public.trg_notif_assigned() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform notify_user(new.user_id, 'assigned', new.task_id, (select title from tasks where id = new.task_id));
  return new;
end $$;
drop trigger if exists notif_assigned on public.task_assignees;
create trigger notif_assigned after insert on public.task_assignees for each row execute function public.trg_notif_assigned();

-- комментарий: ответственным и автору задачи
create or replace function public.trg_notif_comment() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  for u in
    select user_id from task_assignees where task_id = new.task_id
    union select created_by from tasks where id = new.task_id
  loop
    if u is distinct from new.author_id then perform notify_user(u, 'comment', new.task_id, left(new.body, 200)); end if;
  end loop;
  return new;
end $$;
drop trigger if exists notif_comment on public.task_comments;
create trigger notif_comment after insert on public.task_comments for each row execute function public.trg_notif_comment();

-- заявку взяли в работу или закрыли: автору; закрыли — ещё и остальным ответственным
create or replace function public.trg_notif_status() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if new.status is not distinct from old.status or new.legacy then return new; end if;
  if new.status = 'in_progress' then
    perform notify_user(new.created_by, 'taken', new.id, new.title);
  elsif new.status in ('done', 'not_done') then
    for u in select new.created_by union select user_id from task_assignees where task_id = new.id loop
      perform notify_user(u, 'closed', new.id, case when new.status = 'done' then 'Завершена: ' else 'Не завершена: ' end || new.title);
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists notif_status on public.tasks;
create trigger notif_status after update of status on public.tasks for each row execute function public.trg_notif_status();

-- «Спасибо»
create or replace function public.trg_notif_kudos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform notify_user(new.to_id, 'kudos', null, new.text);
  return new;
end $$;
drop trigger if exists notif_kudos on public.kudos;
create trigger notif_kudos after insert on public.kudos for each row execute function public.trg_notif_kudos();

-- сроки: раз в день (pg_cron) — «завтра срок» и «просрочено вчера», без повторов
create or replace function public.notify_deadlines() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer := 0; today date := (now() at time zone 'Asia/Tashkent')::date;
begin
  insert into notifications (user_id, kind, task_id, text)
  select a.user_id, case when t.due_date = today + 1 then 'due' else 'overdue' end, t.id, t.title
  from tasks t join task_assignees a on a.task_id = t.id join profiles p on p.id = a.user_id and p.active and p.deleted_at is null
  where t.closed_at is null and t.bin is null and not t.legacy and t.status in ('new', 'in_progress')
    and (t.due_date = today + 1 or t.due_date = today - 1)
    and not exists (select 1 from notifications x where x.user_id = a.user_id and x.task_id = t.id and x.kind in ('due', 'overdue') and x.created_at > now() - interval '20 hours');
  get diagnostics n = row_count;
  -- старое чистим, чтобы таблица не росла
  delete from notifications where created_at < now() - interval '60 days';
  return n;
end $$;
revoke execute on function public.notify_deadlines() from public, anon, authenticated;
revoke execute on function public.notify_user(uuid, text, bigint, text) from public, anon, authenticated;
