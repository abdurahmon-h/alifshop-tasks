-- 017: раздел «Бот заявок». Доступ выдаётся выборочно, по сотрудникам; вид уведомления bot.
-- Сами вопросы, сообщения и заявки живут в Google-таблице бота заявок, в базу не копируются.

create table if not exists public.bot_access (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  level text not null check (level in ('view', 'answer')),
  granted_by uuid default auth.uid() references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now()
);
alter table public.bot_access enable row level security;
drop policy if exists bot_access_select on public.bot_access;
create policy bot_access_select on public.bot_access for select to authenticated
  using ((user_id = auth.uid() and public.my_role() is not null) or public.is_manager());
drop policy if exists bot_access_write on public.bot_access;
create policy bot_access_write on public.bot_access for all to authenticated
  using (public.is_manager()) with check (public.is_manager());
revoke all on public.bot_access from anon;
grant select, insert, update, delete on public.bot_access to authenticated;
grant select on public.bot_access to service_role;

-- Уведомления бота: ref — ключ события (q:<id> или m:<row>:<messageId>), повтор события второе уведомление не создаёт
alter table public.notifications add column if not exists ref text;
create unique index if not exists notifications_user_ref_uq on public.notifications (user_id, ref);
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('assigned', 'comment', 'taken', 'closed', 'due', 'overdue', 'kudos', 'reward', 'quest', 'request', 'request_yes', 'request_no', 'bot'));

notify pgrst, 'reload schema';
