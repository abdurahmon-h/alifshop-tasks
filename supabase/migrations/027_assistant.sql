-- 027: личный ассистент в Telegram-боте (голос и текст) и личные напоминания без задачи.

-- Кому доступен ассистент. Каждый запрос стоит денег, поэтому людей добавляют здесь вручную:
--   insert into public.assistant_access (user_id) select id from public.profiles where email = 'ваша@почта';
create table if not exists public.assistant_access (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
-- Недавний разговор, чтобы ассистент понимал «перенеси её на пятницу». update_id не даёт ответить на одно сообщение дважды.
create table if not exists public.assistant_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  update_id bigint unique,
  role text not null check (role in ('user', 'assistant')),
  body text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists assistant_messages_user_idx on public.assistant_messages (user_id, id desc);
-- Действия, которые видят другие люди: ждут кнопки «Подтвердить»
create table if not exists public.assistant_drafts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  action text not null,
  payload jsonb not null,
  state text not null default 'waiting' check (state in ('waiting', 'done', 'cancelled')),
  created_at timestamptz not null default now()
);
-- Со всеми тремя таблицами работает только сервер
alter table public.assistant_access enable row level security;
alter table public.assistant_messages enable row level security;
alter table public.assistant_drafts enable row level security;
revoke all on public.assistant_access, public.assistant_messages, public.assistant_drafts from anon, authenticated;
grant all on public.assistant_access, public.assistant_messages, public.assistant_drafts to service_role;

-- Напоминание может быть личным: без магазина и задачи. Видит и меняет его только сам человек.
alter table public.reminders drop constraint if exists reminders_check;
alter table public.reminders drop constraint if exists reminders_target_check;
alter table public.reminders add constraint reminders_target_check
  check (num_nonnulls(lead_id, task_id) = 1 or (num_nonnulls(lead_id, task_id) = 0 and kind = 'remind' and text <> ''));
create index if not exists reminders_own_idx on public.reminders (user_id, at) where done_at is null;

drop policy if exists reminders_select on public.reminders;
create policy reminders_select on public.reminders for select to authenticated
  using (public.my_role() is not null and case when lead_id is not null then true
    when task_id is not null then public.can_see_task(task_id) else user_id = auth.uid() end);
drop policy if exists reminders_insert on public.reminders;
create policy reminders_insert on public.reminders for insert to authenticated
  with check (public.my_role() is not null and created_by = auth.uid() and case when lead_id is not null then true
    when task_id is not null then public.can_see_task(task_id) else user_id = auth.uid() end);
drop policy if exists reminders_update on public.reminders;
create policy reminders_update on public.reminders for update to authenticated
  using (case when lead_id is null and task_id is null then public.my_role() is not null and user_id = auth.uid()
    else public.can_edit_reminder(lead_id, task_id, user_id, created_by) end)
  with check (public.my_role() is not null and (lead_id is not null or task_id is not null or user_id = auth.uid()));

-- Как в 026, плюс личные напоминания: у них только текст и ссылка me:<id>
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
    case when d.lead_id is null and d.task_id is null then d.text else
      coalesce((select l.name from leads l where l.id = d.lead_id), (select t.title from tasks t where t.id = d.task_id), '')
        || case when d.text <> '' then ': ' || d.text else '' end end,
    case when d.lead_id is not null then 'lead:' || d.lead_id when d.task_id is not null then 'task:' || d.task_id else 'me' end
      || ':' || d.id || ':' || extract(epoch from d.at)::bigint
  from who w join due d on d.id = w.id join profiles p on p.id = w.user_id and p.active and p.deleted_at is null
  on conflict (user_id, ref) do nothing;
  return (select count(*) from notifications where tg_sent_at is null and kind in ('timer', 'remind', 'task_done') and created_at > now() - interval '2 hours');
end $$;
revoke all on function public.fire_reminders() from public, anon, authenticated;

notify pgrst, 'reload schema';
