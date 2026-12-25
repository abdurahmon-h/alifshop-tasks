-- 015: личные заметки. Каждый видит и меняет только свои — руководитель тоже чужих не видит.
-- Заметку можно привязать к задаче; если задачу удалят навсегда, заметка останется без привязки.
create table if not exists public.notes (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  task_id bigint references public.tasks (id) on delete set null,
  title text not null default '' check (length(title) <= 300),
  body text not null default '' check (length(body) <= 20000),
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array' and pg_column_size(items) <= 65536),
  color text not null default 'white' check (color in ('white', 'yellow', 'blue', 'green', 'pink', 'violet')),
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists notes_user_idx on public.notes (user_id, updated_at desc);
create index if not exists notes_task_idx on public.notes (task_id) where task_id is not null;
alter table public.notes enable row level security;
drop policy if exists notes_own on public.notes;
create policy notes_own on public.notes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.notes from anon;
grant select, insert, update, delete on public.notes to authenticated;

-- Привязать можно только к задаче, которую сотрудник видит. Проверяем в момент привязки:
-- если доступ к задаче потом пропал, свою заметку всё равно можно править.
create or replace function public.trg_notes_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.task_id is not null and (tg_op = 'INSERT' or new.task_id is distinct from old.task_id)
     and not public.can_see_task(new.task_id) then
    raise exception 'Нет доступа к этой задаче';
  end if;
  -- закрепление и цвет не меняют дату заметки
  if tg_op = 'UPDATE' and (new.title, new.body, new.items) is distinct from (old.title, old.body, old.items) then
    new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists notes_guard on public.notes;
create trigger notes_guard before insert or update on public.notes
  for each row execute function public.trg_notes_guard();
