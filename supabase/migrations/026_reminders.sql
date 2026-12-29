-- 026: таймеры и напоминания у будущих партнёров и у кейсов; автору — уведомление, что его задача выполнена.
-- timer — срок на магазин или кейс (один открытый на объект), remind — напоминание человеку («позвонить»).
create table if not exists public.reminders (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('timer', 'remind')),
  lead_id bigint references public.leads (id) on delete cascade,
  task_id bigint references public.tasks (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade, -- кому напомнить
  text text not null default '' check (length(text) <= 300),
  at timestamptz not null,
  done_at timestamptz,
  fired_at timestamptz,                                          -- когда сработало; ставит только fire_reminders
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(lead_id, task_id) = 1)
);
create unique index if not exists reminders_lead_timer_uq on public.reminders (lead_id) where kind = 'timer' and done_at is null;
create unique index if not exists reminders_task_timer_uq on public.reminders (task_id) where kind = 'timer' and done_at is null;
create index if not exists reminders_lead_idx on public.reminders (lead_id) where done_at is null;
create index if not exists reminders_task_idx on public.reminders (task_id) where done_at is null;
create index if not exists reminders_wait_idx on public.reminders (at) where done_at is null and fired_at is null;

create or replace function public.trg_reminders_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  -- перенесли время — сработает снова
  if new.at is distinct from old.at then new.fired_at := null; end if;
  return new;
end $$;
drop trigger if exists reminders_touch on public.reminders;
create trigger reminders_touch before update on public.reminders for each row execute function public.trg_reminders_touch();

-- Менять может тот, кто поставил, кому поставили, ответственный за задачу или руководитель
create or replace function public.can_edit_reminder(p_lead bigint, p_task bigint, p_user uuid, p_author uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() is not null and (public.is_manager() or auth.uid() in (p_user, p_author)
    or exists (select 1 from public.tasks t join public.task_assignees a on a.task_id = t.id
      where a.user_id = auth.uid() and (t.id = p_task or (t.lead_id = p_lead and t.bin is null and t.status not in ('done', 'not_done')))))
$$;

alter table public.reminders enable row level security;
drop policy if exists reminders_select on public.reminders;
create policy reminders_select on public.reminders for select to authenticated
  using (public.my_role() is not null and (lead_id is not null or public.can_see_task(task_id)));
drop policy if exists reminders_insert on public.reminders;
create policy reminders_insert on public.reminders for insert to authenticated
  with check (public.my_role() is not null and created_by = auth.uid() and (lead_id is not null or public.can_see_task(task_id)));
drop policy if exists reminders_update on public.reminders;
create policy reminders_update on public.reminders for update to authenticated
  using (public.can_edit_reminder(lead_id, task_id, user_id, created_by)) with check (public.my_role() is not null);
revoke all on public.reminders from anon, authenticated;
grant select on public.reminders to authenticated;
grant insert (kind, lead_id, task_id, user_id, text, at, created_by) on public.reminders to authenticated;
grant update (user_id, text, at, done_at) on public.reminders to authenticated;
revoke all on function public.can_edit_reminder(bigint, bigint, uuid, uuid) from public, anon;
grant execute on function public.can_edit_reminder(bigint, bigint, uuid, uuid) to authenticated;

-- Новые виды уведомлений: timer, remind, task_done (автору: его задача выполнена). tg_sent_at — ушло ли в Telegram.
alter table public.notifications add column if not exists tg_sent_at timestamptz;
create index if not exists notifications_tg_idx on public.notifications (created_at) where tg_sent_at is null and kind in ('timer', 'remind', 'task_done');
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('assigned', 'comment', 'taken', 'closed', 'due', 'overdue', 'kudos', 'reward', 'quest', 'request', 'request_yes', 'request_no', 'bot', 'agent', 'timer', 'remind', 'task_done'));

-- Расписание ставится отдельно, в рабочей базе (нужны pg_cron и pg_net):
--   select cron.schedule('reminders', '*/5 * * * *', $c$ select net.http_post(url := 'https://alifshop-tasks.pages.dev/api/reminders') where public.fire_reminders() > 0 $c$);
-- Раз в 5 минут (pg_cron). Возвращает, сколько уведомлений ждёт отправки в Telegram.
-- Таймер закрытого кейса и магазина с итогом молчит; напоминание по закрытому кейсу тоже.
create or replace function public.fire_reminders() returns integer
language plpgsql security definer set search_path = public as $$
begin
  with due as (
    update reminders r set fired_at = now()
    where r.done_at is null and r.fired_at is null and r.at <= now()
      and (r.task_id is null or exists (select 1 from tasks t where t.id = r.task_id and t.bin is null and t.status not in ('done', 'not_done')))
      and (r.lead_id is null or r.kind = 'remind' or exists (select 1 from leads l where l.id = r.lead_id and l.result is null))
    returning r.*
  ), who as (
    select d.id, d.user_id from due d
    union
    -- о таймере узнаёт и тот, кто сейчас ведёт магазин или кейс
    select d.id, a.user_id from due d
      join tasks t on t.id = d.task_id or (t.lead_id = d.lead_id and t.bin is null and t.status not in ('done', 'not_done'))
      join task_assignees a on a.task_id = t.id
    where d.kind = 'timer'
  )
  insert into notifications (user_id, kind, task_id, text, ref)
  select w.user_id, d.kind, d.task_id,
    coalesce((select l.name from leads l where l.id = d.lead_id), (select t.title from tasks t where t.id = d.task_id), '')
      || case when d.text <> '' then ': ' || d.text else '' end,
    case when d.lead_id is not null then 'lead:' || d.lead_id else 'task:' || d.task_id end || ':' || d.id || ':' || extract(epoch from d.at)::bigint
  from who w join due d on d.id = w.id join profiles p on p.id = w.user_id and p.active and p.deleted_at is null
  on conflict (user_id, ref) do nothing;
  return (select count(*) from notifications where tg_sent_at is null and kind in ('timer', 'remind', 'task_done') and created_at > now() - interval '2 hours');
end $$;
revoke all on function public.fire_reminders() from public, anon, authenticated;

-- Задачу выполнили: автору отдельное уведомление, остальным ответственным — прежнее «закрыта».
create or replace function public.trg_notif_status() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid; v_added int; v_total int;
begin
  if new.status is not distinct from old.status or new.legacy then return new; end if;
  if new.status = 'in_progress' then
    perform notify_user(new.created_by, 'taken', new.id, new.title);
  elsif new.status in ('done', 'not_done') then
    for u in select new.created_by union select user_id from task_assignees where task_id = new.id loop
      if new.status = 'done' and u = new.created_by then
        select count(*) filter (where added), count(*) into v_added, v_total from task_products where task_id = new.id and btrim(name) <> '';
        perform notify_user(u, 'task_done', new.id, new.title || case when v_total > 0 then '. Добавлено товаров: ' || v_added || ' из ' || v_total else '' end);
      else
        perform notify_user(u, 'closed', new.id, case when new.status = 'done' then 'Завершена: ' else 'Не завершена: ' end || new.title);
      end if;
    end loop;
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
