-- 009: мотивация. Планы на месяц (для команды и для каждого) и «спасибо» коллегам.
create table if not exists public.goals (
  month date not null,                                   -- первое число месяца
  user_id uuid references public.profiles (id) on delete cascade, -- null = план всей команды
  metric text not null check (metric in ('tasks', 'products', 'partners', 'ontime')),
  target integer not null check (target >= 0),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
create unique index if not exists goals_uniq on public.goals (month, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), metric);
alter table public.goals enable row level security;
drop policy if exists goals_select on public.goals;
create policy goals_select on public.goals for select to authenticated using (true);
drop policy if exists goals_write on public.goals;
create policy goals_write on public.goals for all to authenticated using (public.is_manager()) with check (public.is_manager());
grant select, insert, update, delete on public.goals to authenticated;

create table if not exists public.kudos (
  id bigint generated always as identity primary key,
  from_id uuid not null references public.profiles (id) on delete cascade,
  to_id uuid not null references public.profiles (id) on delete cascade,
  text text not null check (length(text) between 1 and 300),
  created_at timestamptz not null default now(),
  check (from_id <> to_id)
);
create index if not exists kudos_created_idx on public.kudos (created_at desc);
alter table public.kudos enable row level security;
drop policy if exists kudos_select on public.kudos;
create policy kudos_select on public.kudos for select to authenticated using (true);
drop policy if exists kudos_insert on public.kudos;
create policy kudos_insert on public.kudos for insert to authenticated with check (from_id = auth.uid());
drop policy if exists kudos_delete on public.kudos;
create policy kudos_delete on public.kudos for delete to authenticated using (from_id = auth.uid() or public.is_manager());
grant select, insert, delete on public.kudos to authenticated;
