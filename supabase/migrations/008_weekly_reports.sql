-- 008: недельные отчёты. План на следующую неделю, отметка «отправлено руководителю»
-- и отметки бота, чтобы пятничная рассылка не ушла дважды.
create table if not exists public.weekly_reports (
  user_id uuid not null references public.profiles (id) on delete cascade,
  week_start date not null,
  plan text not null default '',
  submitted_at timestamptz,
  bot_sent_at timestamptz,
  summary_sent_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, week_start)
);
alter table public.weekly_reports enable row level security;
drop policy if exists weekly_select on public.weekly_reports;
create policy weekly_select on public.weekly_reports for select to authenticated
  using (user_id = auth.uid() or public.is_manager());
drop policy if exists weekly_insert on public.weekly_reports;
create policy weekly_insert on public.weekly_reports for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists weekly_update on public.weekly_reports;
create policy weekly_update on public.weekly_reports for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.weekly_reports to authenticated;
