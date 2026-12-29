-- Таск-менеджер Alif Shop: схема базы для Supabase
-- Выполнить целиком в Supabase → SQL Editor → New query → Run.
-- Скрипт можно запускать повторно: он не удаляет данные.

-- ---------- Справочники ----------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  email text,
  role text not null default 'requester' check (role in ('manager', 'executor', 'requester')),
  active boolean not null default true,
  telegram_chat_id bigint,
  tg_link_code text unique default substr(md5(random()::text || clock_timestamp()::text), 1, 16),
  created_at timestamptz not null default now()
);

create table if not exists public.teams (
  id bigint generated always as identity primary key,
  name text not null,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table if not exists public.team_members (
  team_id bigint not null references public.teams (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  primary key (team_id, user_id)
);

create table if not exists public.task_types (
  id bigint generated always as identity primary key,
  name text not null unique,
  has_products boolean not null default false,
  sort int not null default 100
);

insert into public.task_types (name, has_products, sort) values
  ('Добавление товаров', true, 1),
  ('Создание категории', false, 2),
  ('Исправление карточек', false, 3),
  ('Виджеты и баннеры', false, 4),
  ('Другое', false, 99)
on conflict (name) do nothing;

-- ---------- Задачи ----------

create table if not exists public.tasks (
  id bigint generated always as identity primary key,
  title text not null,
  type_id bigint references public.task_types (id),
  partner text,
  category text,
  description text,
  models_count int,
  new_category boolean not null default false,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  due_date date,
  status text not null default 'new'
    check (status in ('new', 'in_progress', 'done', 'not_done', 'postponed')),
  in_queue boolean not null default true,      -- true, пока руководитель не назначил исполнителей
  postponed_until date,
  reason text,                                 -- причина «Не завершена»
  reason_comment text,
  labels text[] not null default '{}',         -- категории/метки исполнителя
  team_id bigint references public.teams (id) on delete set null,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  assigned_at timestamptz,
  closed_at timestamptz,
  legacy boolean not null default false,       -- импорт из старой Google-таблицы
  legacy_assignee text,
  legacy_position int
);

create index if not exists tasks_queue_idx on public.tasks (in_queue, status);
create index if not exists tasks_created_idx on public.tasks (created_at desc);

create table if not exists public.task_assignees (
  task_id bigint not null references public.tasks (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  assigned_by uuid references public.profiles (id),
  assigned_at timestamptz not null default now(),
  primary key (task_id, user_id)
);
create index if not exists task_assignees_user_idx on public.task_assignees (user_id);

create table if not exists public.task_products (
  id bigint generated always as identity primary key,
  task_id bigint not null references public.tasks (id) on delete cascade,
  name text not null default '',
  sku text,
  added boolean not null default false,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists task_products_task_idx on public.task_products (task_id);

create table if not exists public.task_comments (
  id bigint generated always as identity primary key,
  task_id bigint not null references public.tasks (id) on delete cascade,
  author_id uuid references public.profiles (id),
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists task_comments_task_idx on public.task_comments (task_id);

create table if not exists public.task_history (
  id bigint generated always as identity primary key,
  task_id bigint not null references public.tasks (id) on delete cascade,
  actor_id uuid references public.profiles (id),
  action text not null,
  details jsonb,
  created_at timestamptz not null default now()
);
create index if not exists task_history_task_idx on public.task_history (task_id);

-- ---------- Вспомогательные функции ----------

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'manager', false)
$$;

create or replace function public.is_assignee(t bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.task_assignees where task_id = t and user_id = auth.uid())
$$;

create or replace function public.can_see_task(t bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tasks k
    where k.id = t and (
      public.is_manager()
      or k.created_by = auth.uid()
      or public.is_assignee(k.id)
      or (public.my_role() = 'executor' and k.in_queue)
    )
  )
$$;

-- Профиль создаётся автоматически для каждого нового пользователя.
-- Роль из метаданных НЕ берётся: её ставит только руководитель.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)), new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Сотрудник может менять в своём профиле только имя; роль, доступ и Telegram — руководитель или сервер.
create or replace function public.profiles_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_manager() then
    if new.role is distinct from old.role or new.active is distinct from old.active
       or new.email is distinct from old.email or new.telegram_chat_id is distinct from old.telegram_chat_id
       or new.tg_link_code is distinct from old.tg_link_code then
      raise exception 'Недостаточно прав для изменения профиля';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists profiles_before_update on public.profiles;
create trigger profiles_before_update before update on public.profiles
  for each row execute function public.profiles_before_update();

-- Защита полей: исполнитель может менять только статус, причину, метки;
-- автор заявки (не руководитель) не может менять задачу после того, как её взяли.
create or replace function public.tasks_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  -- изменения из внутренних триггеров (например, снятие с очереди при назначении) не проверяем
  if not public.is_manager() and pg_trigger_depth() = 1 then
    if new.priority is distinct from old.priority
       or new.in_queue is distinct from old.in_queue
       or new.team_id is distinct from old.team_id
       or new.created_by is distinct from old.created_by
       or new.legacy is distinct from old.legacy then
      raise exception 'Недостаточно прав для изменения этого поля';
    end if;
  end if;
  if new.status in ('done', 'not_done') and old.status not in ('done', 'not_done') then
    new.closed_at := now();
  elsif new.status not in ('done', 'not_done') then
    new.closed_at := null;
  end if;
  if new.status = 'not_done' and coalesce(new.reason, '') = '' then
    raise exception 'Для статуса «Не завершена» нужна причина';
  end if;
  return new;
end $$;

drop trigger if exists tasks_before_update on public.tasks;
create trigger tasks_before_update before update on public.tasks
  for each row execute function public.tasks_before_update();

-- История изменений
create or replace function public.tasks_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not new.legacy then
      insert into public.task_history (task_id, actor_id, action, details)
      values (new.id, auth.uid(), 'created', jsonb_build_object('status', new.status));
    end if;
  elsif new.status is distinct from old.status then
    insert into public.task_history (task_id, actor_id, action, details)
    values (new.id, auth.uid(), 'status', jsonb_build_object('from', old.status, 'to', new.status, 'reason', new.reason));
  elsif new.in_queue and not old.in_queue then
    insert into public.task_history (task_id, actor_id, action, details)
    values (new.id, auth.uid(), 'returned_to_queue', null);
  end if;
  return new;
end $$;

drop trigger if exists tasks_history on public.tasks;
create trigger tasks_history after insert or update on public.tasks
  for each row execute function public.tasks_history();

create or replace function public.assignees_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.task_history (task_id, actor_id, action, details)
    values (new.task_id, auth.uid(), 'assigned', jsonb_build_object('user_id', new.user_id));
    update public.tasks set in_queue = false, assigned_at = coalesce(assigned_at, now())
      where id = new.task_id and in_queue;
    return new;
  else
    insert into public.task_history (task_id, actor_id, action, details)
    values (old.task_id, auth.uid(), 'unassigned', jsonb_build_object('user_id', old.user_id));
    return old;
  end if;
end $$;

drop trigger if exists assignees_history on public.task_assignees;
create trigger assignees_history after insert or delete on public.task_assignees
  for each row execute function public.assignees_history();

-- ---------- Права (RLS) ----------

alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.task_types enable row level security;
alter table public.tasks enable row level security;
alter table public.task_assignees enable row level security;
alter table public.task_products enable row level security;
alter table public.task_comments enable row level security;
alter table public.task_history enable row level security;

do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' and tablename in
    ('profiles','teams','team_members','task_types','tasks','task_assignees','task_products','task_comments','task_history')
  loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop;
end $$;

create policy profiles_select on public.profiles for select to authenticated using (true);
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy profiles_manager on public.profiles for update to authenticated using (public.is_manager()) with check (public.is_manager());

create policy teams_select on public.teams for select to authenticated using (true);
create policy teams_manager on public.teams for all to authenticated using (public.is_manager()) with check (public.is_manager());
create policy team_members_select on public.team_members for select to authenticated using (true);
create policy team_members_manager on public.team_members for all to authenticated using (public.is_manager()) with check (public.is_manager());

create policy types_select on public.task_types for select to authenticated using (true);
create policy types_manager on public.task_types for all to authenticated using (public.is_manager()) with check (public.is_manager());

create policy tasks_select on public.tasks for select to authenticated using (
  public.is_manager() or created_by = auth.uid() or public.is_assignee(id)
  or (public.my_role() = 'executor' and in_queue)
);
create policy tasks_insert on public.tasks for insert to authenticated with check (
  public.my_role() is not null and (public.is_manager() or (created_by = auth.uid() and not legacy))
);
create policy tasks_update on public.tasks for update to authenticated using (
  public.is_manager() or public.is_assignee(id) or (created_by = auth.uid() and in_queue)
) with check (true);
create policy tasks_delete on public.tasks for delete to authenticated using (
  public.is_manager() or (created_by = auth.uid() and in_queue)
);

create policy assignees_select on public.task_assignees for select to authenticated using (public.can_see_task(task_id));
create policy assignees_manager on public.task_assignees for all to authenticated
  using (public.is_manager()) with check (public.is_manager());
-- Исполнитель может поставить задачу себе, если сам её создал
create policy assignees_self on public.task_assignees for insert to authenticated with check (
  user_id = auth.uid() and public.my_role() = 'executor'
  and exists (select 1 from public.tasks k where k.id = task_id and k.created_by = auth.uid())
);

create policy products_select on public.task_products for select to authenticated using (public.can_see_task(task_id));
create policy products_write on public.task_products for all to authenticated
  using (public.is_manager() or public.is_assignee(task_id))
  with check (public.is_manager() or public.is_assignee(task_id));
create policy products_creator on public.task_products for insert to authenticated with check (
  exists (select 1 from public.tasks k where k.id = task_id and k.created_by = auth.uid() and k.in_queue)
);

create policy comments_select on public.task_comments for select to authenticated using (public.can_see_task(task_id));
create policy comments_insert on public.task_comments for insert to authenticated
  with check (author_id = auth.uid() and public.can_see_task(task_id));

create policy history_select on public.task_history for select to authenticated using (public.can_see_task(task_id));

-- ---------- Живые обновления ----------
do $$ begin
  begin alter publication supabase_realtime add table public.tasks; exception when others then null; end;
  begin alter publication supabase_realtime add table public.task_assignees; exception when others then null; end;
end $$;

-- ===== Миграция 002 (включена в полную схему) =====
-- 002: типы задач для всех команд, чек-лист в любой задаче, общая видимость для сотрудников
-- Можно запускать повторно.

alter table public.task_types add column if not exists icon text;
alter table public.task_types add column if not exists color text;
alter table public.task_types add column if not exists grp text not null default 'Общее';
alter table public.task_types add column if not exists active boolean not null default true;

insert into public.task_types (name, has_products, sort, icon, color, grp) values
  ('Подключение партнёра', false, 10, '🤝', 'green', 'Партнёры'),
  ('Переговоры с партнёром', false, 11, '💬', 'green', 'Партнёры'),
  ('Договор и документы', false, 12, '📄', 'green', 'Партнёры'),
  ('Акция или скидка партнёра', false, 13, '🎯', 'green', 'Партнёры'),
  ('Вопрос от партнёра', false, 14, '❓', 'green', 'Партнёры'),
  ('Добавление товаров', true, 20, '🛍️', 'purple', 'Контент'),
  ('Исправление карточек', false, 21, '🛠️', 'purple', 'Контент'),
  ('Фото и видео', false, 22, '📸', 'purple', 'Контент'),
  ('Описания и SEO', false, 23, '✍️', 'purple', 'Контент'),
  ('Цены и остатки', false, 24, '🏷️', 'purple', 'Контент'),
  ('Создание категории', false, 30, '📂', 'amber', 'Категории'),
  ('Структура каталога и фильтры', false, 31, '🗂️', 'amber', 'Категории'),
  ('Виджеты и баннеры', false, 40, '🖼️', 'pink', 'Маркетинг'),
  ('Маркетинговая кампания', false, 41, '📣', 'pink', 'Маркетинг'),
  ('Рассылка и пуш', false, 42, '✉️', 'pink', 'Маркетинг'),
  ('Отчёт или аналитика', false, 50, '📊', 'blue', 'Аналитика'),
  ('Выгрузка данных', false, 51, '📥', 'blue', 'Аналитика'),
  ('Исследование', false, 52, '🔎', 'blue', 'Аналитика'),
  ('Проект или инициатива', false, 60, '🚀', 'red', 'Менеджмент'),
  ('Встреча', false, 61, '📅', 'red', 'Менеджмент'),
  ('Найм и обучение', false, 62, '🎓', 'red', 'Менеджмент'),
  ('Ошибка на сайте', false, 70, '🐞', 'gray', 'Общее'),
  ('Другое', false, 99, '📌', 'gray', 'Общее')
on conflict (name) do update set
  icon = coalesce(public.task_types.icon, excluded.icon),
  color = coalesce(public.task_types.color, excluded.color),
  grp = case when public.task_types.grp = 'Общее' then excluded.grp else public.task_types.grp end,
  sort = excluded.sort;

-- Исполнитель может поставить себе задачу: снятие с очереди триггером не блокируем
create or replace function public.tasks_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  -- изменения из внутренних триггеров (например, снятие с очереди при назначении) не проверяем
  if not public.is_manager() and pg_trigger_depth() = 1 then
    if new.priority is distinct from old.priority
       or new.in_queue is distinct from old.in_queue
       or new.team_id is distinct from old.team_id
       or new.created_by is distinct from old.created_by
       or new.legacy is distinct from old.legacy then
      raise exception 'Недостаточно прав для изменения этого поля';
    end if;
  end if;
  if new.status in ('done', 'not_done') and old.status not in ('done', 'not_done') then
    new.closed_at := now();
  elsif new.status not in ('done', 'not_done') then
    new.closed_at := null;
  end if;
  if new.status = 'not_done' and coalesce(new.reason, '') = '' then
    raise exception 'Для статуса «Не завершена» нужна причина';
  end if;
  return new;
end $$;

-- Чек-лист (подзадачи) в любой задаче
create table if not exists public.task_checklist (
  id bigint generated always as identity primary key,
  task_id bigint not null references public.tasks (id) on delete cascade,
  body text not null default '',
  done boolean not null default false,
  sort int not null default 0,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists task_checklist_task_idx on public.task_checklist (task_id);
alter table public.task_checklist enable row level security;

-- Сотрудники (руководитель и исполнители) видят все задачи, как в общей доске Notion
create or replace function public.can_see_task(t bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() in ('manager', 'executor')
    or exists (select 1 from public.tasks k where k.id = t and k.created_by = auth.uid())
$$;

drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks for select to authenticated using (
  public.my_role() in ('manager', 'executor') or created_by = auth.uid()
);

drop policy if exists checklist_select on public.task_checklist;
drop policy if exists checklist_write on public.task_checklist;
create policy checklist_select on public.task_checklist for select to authenticated using (public.can_see_task(task_id));
create policy checklist_write on public.task_checklist for all to authenticated
  using (public.is_manager() or public.is_assignee(task_id)
    or exists (select 1 from public.tasks k where k.id = task_id and k.created_by = auth.uid() and k.in_queue))
  with check (public.is_manager() or public.is_assignee(task_id)
    or exists (select 1 from public.tasks k where k.id = task_id and k.created_by = auth.uid() and k.in_queue));

-- Автор заявки может править и удалять свои товары, пока заявка в очереди
drop policy if exists products_creator on public.task_products;
create policy products_creator on public.task_products for all to authenticated
  using (exists (select 1 from public.tasks k where k.id = task_id and k.created_by = auth.uid() and k.in_queue))
  with check (exists (select 1 from public.tasks k where k.id = task_id and k.created_by = auth.uid() and k.in_queue));

-- Свой комментарий можно удалить
drop policy if exists comments_delete on public.task_comments;
create policy comments_delete on public.task_comments for delete to authenticated using (author_id = auth.uid() or public.is_manager());

do $$ begin
  begin alter publication supabase_realtime add table public.task_comments; exception when others then null; end;
  begin alter publication supabase_realtime add table public.task_checklist; exception when others then null; end;
end $$;

grant all on public.task_checklist to authenticated;
-- 003: кто и когда последним менял товар (как в Notion), дата отметки «добавлено»
alter table public.task_products add column if not exists updated_at timestamptz not null default now();
alter table public.task_products add column if not exists updated_by uuid references public.profiles (id);
alter table public.task_products add column if not exists added_at timestamptz;

create or replace function public.task_products_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    new.created_at := coalesce(new.created_at, now());
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if new.added and (tg_op = 'INSERT' or not old.added) then new.added_at := now(); end if;
  if not new.added then new.added_at := null; end if;
  return new;
end $$;

drop trigger if exists task_products_touch on public.task_products;
create trigger task_products_touch before insert or update on public.task_products
  for each row execute function public.task_products_touch();

update public.task_products set added_at = coalesce(added_at, created_at) where added and added_at is null;
-- 004: свои аватарки и удаление сотрудников (мягкое: история задач сохраняется)
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists deleted_at timestamptz;

create or replace function public.profiles_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_manager() then
    if new.role is distinct from old.role or new.active is distinct from old.active
       or new.email is distinct from old.email or new.telegram_chat_id is distinct from old.telegram_chat_id
       or new.tg_link_code is distinct from old.tg_link_code or new.deleted_at is distinct from old.deleted_at then
      raise exception 'Недостаточно прав для изменения профиля';
    end if;
  end if;
  if new.avatar_url is not null and length(new.avatar_url) > 200000 then
    raise exception 'Картинка слишком большая';
  end if;
  return new;
end $$;

-- порядок товаров
alter table public.task_products add column if not exists sort integer;
update public.task_products set sort = id where sort is null;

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
-- 011: темы оформления как награды. Открытые темы хранятся в profiles.skins.
-- Задание №1: подключить Telegram-бота → открываются «Космос», «Океан», «Горы», «Северное сияние».
alter table public.profiles add column if not exists skins text[] not null default '{}';

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('assigned', 'comment', 'taken', 'closed', 'due', 'overdue', 'kudos', 'reward', 'quest'));

-- Сотрудник не может сам открыть себе темы; при первом подключении Telegram темы открываются
create or replace function public.profiles_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_manager() then
    if new.role is distinct from old.role or new.active is distinct from old.active
       or new.email is distinct from old.email or new.telegram_chat_id is distinct from old.telegram_chat_id
       or new.tg_link_code is distinct from old.tg_link_code or new.deleted_at is distinct from old.deleted_at
       or new.skins is distinct from old.skins then
      raise exception 'Недостаточно прав для изменения профиля';
    end if;
  end if;
  if new.avatar_url is not null and length(new.avatar_url) > 200000 then
    raise exception 'Картинка слишком большая';
  end if;
  if new.telegram_chat_id is not null and old.telegram_chat_id is null
     and not (new.skins @> array['space','ocean','mountains','aurora']) then
    new.skins := array(select distinct unnest(new.skins || array['space','ocean','mountains','aurora']));
  end if;
  return new;
end $$;

create or replace function public.trg_notif_reward() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if cardinality(new.skins) > cardinality(old.skins) and new.active and new.deleted_at is null then
    insert into notifications (user_id, kind, text)
    values (new.id, 'reward', 'Telegram подключён, и вам открыты темы «Космос», «Океан», «Горы» и «Северное сияние». Выберите тему в Профиле.');
  end if;
  return new;
end $$;
drop trigger if exists notif_reward on public.profiles;
create trigger notif_reward after update on public.profiles for each row execute function public.trg_notif_reward(); -- без «of skins»: темы дописывает before-триггер
-- 012: задания и награды. Выполненные задания — profiles.quests (пишет только сервер).
-- Сотрудник сам выбирает звание (rank), рамку аватара (frame) и эффект закрытия задачи (effect)
-- из того, что ему открыто; проверка — в триггере.
alter table public.profiles add column if not exists quests text[] not null default '{}';
alter table public.profiles add column if not exists rank text;
alter table public.profiles add column if not exists frame text;
alter table public.profiles add column if not exists effect text;

-- победитель месяца (для задания «Первое место»)
create table if not exists public.monthly_top (
  month date primary key,
  user_id uuid references public.profiles (id) on delete set null,
  points integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.monthly_top enable row level security;
drop policy if exists monthly_top_select on public.monthly_top;
create policy monthly_top_select on public.monthly_top for select to authenticated using (true);
grant select on public.monthly_top to authenticated;

create or replace function public.quest_rank_ok(p_rank text, p_quests text[]) returns boolean
language sql immutable as $$
  select p_rank is null or (p_rank, true) in (
    ('Контент-машина', 'products100' = any(p_quests)), ('Охотник за партнёрами', 'partners3' = any(p_quests)),
    ('Мастер жалоб', 'cases5' = any(p_quests)), ('Человек-план', 'plan' = any(p_quests)), ('Лучший месяца', 'top' = any(p_quests)))
$$;

create or replace function public.profiles_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int := cardinality(new.quests);
begin
  if auth.uid() is not null and not public.is_manager() then
    if new.role is distinct from old.role or new.active is distinct from old.active
       or new.email is distinct from old.email or new.telegram_chat_id is distinct from old.telegram_chat_id
       or new.tg_link_code is distinct from old.tg_link_code or new.deleted_at is distinct from old.deleted_at
       or new.skins is distinct from old.skins or new.quests is distinct from old.quests then
      raise exception 'Недостаточно прав для изменения профиля';
    end if;
  end if;
  if new.avatar_url is not null and length(new.avatar_url) > 200000 then
    raise exception 'Картинка слишком большая';
  end if;
  -- Telegram подключили: задание выполнено сразу, не дожидаясь проверки
  if new.telegram_chat_id is not null and old.telegram_chat_id is null and not ('telegram' = any(new.quests)) then
    new.quests := new.quests || array['telegram'];
    new.skins := array(select distinct unnest(new.skins || array['space','ocean','mountains','aurora']));
    n := cardinality(new.quests);
  end if;
  -- звание, рамка и эффект — только открытые; иначе сбрасываем (например, «Лучший месяца» перешёл другому)
  if not public.quest_rank_ok(new.rank, new.quests) then new.rank := null; end if;
  if new.frame is not null and not ((new.frame = 'bronze' and n >= 3) or (new.frame = 'silver' and n >= 6) or (new.frame = 'gold' and n >= 9)) then new.frame := null; end if;
  if new.effect is not null and not ((new.effect = 'stars' and n >= 2) or (new.effect = 'fireworks' and n >= 5)) then new.effect := null; end if;
  return new;
end $$;

-- уведомление о награде: пишет сервер при выдаче; триггер — только для Telegram
create or replace function public.trg_notif_reward() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if 'telegram' = any(new.quests) and not ('telegram' = any(old.quests)) and new.active and new.deleted_at is null then
    insert into notifications (user_id, kind, text)
    values (new.id, 'reward', 'Задание «Подключить Telegram-бота» выполнено. Открыты темы «Космос», «Океан», «Горы» и «Северное сияние». Выберите тему в Профиле.');
  end if;
  return new;
end $$;
-- Заполняется вручную в SQL-редакторе. Читает только сервер (service role), политик нет.
create table if not exists public.telegram_blocked (
  chat_id bigint primary key,
  note text,
  created_at timestamptz not null default now()
);
alter table public.telegram_blocked enable row level security;
create table if not exists public.task_files (
  id bigserial primary key,
  task_id bigint not null references public.tasks (id) on delete cascade,
  name text not null,
  path text not null unique,
  size integer not null default 0,
  mime text,
  uploaded_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists task_files_task_idx on public.task_files (task_id);
alter table public.task_files enable row level security;
drop policy if exists task_files_select on public.task_files;
create policy task_files_select on public.task_files for select to authenticated using (public.can_see_task(task_id));
drop policy if exists task_files_insert on public.task_files;
create policy task_files_insert on public.task_files for insert to authenticated
  with check (public.can_see_task(task_id) and uploaded_by = auth.uid());
drop policy if exists task_files_delete on public.task_files;
create policy task_files_delete on public.task_files for delete to authenticated using (uploaded_by = auth.uid() or public.is_manager());
grant select, insert, delete on public.task_files to authenticated;
grant usage on sequence public.task_files_id_seq to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('task-files', 'task-files', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

-- первая папка пути — номер задачи
create or replace function public.task_of_path(p text) returns bigint
language sql immutable as $$ select nullif(split_part(p, '/', 1), '')::bigint $$;

drop policy if exists task_files_obj_select on storage.objects;
create policy task_files_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'task-files' and public.can_see_task(public.task_of_path(name)));
drop policy if exists task_files_obj_insert on storage.objects;
create policy task_files_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'task-files' and public.can_see_task(public.task_of_path(name)));
drop policy if exists task_files_obj_delete on storage.objects;
create policy task_files_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'task-files' and (owner_id = auth.uid()::text or public.is_manager()));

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

-- 016: задача коллеге как запрос. Любой сотрудник отправляет задачу другому, тот принимает или отклоняет.
-- request_state: pending — ждём ответа, declined — отклонили, null — обычная задача (запроса нет или его приняли).
-- Пока запрос не принят, задача не в очереди и не на доске; после «Принять» человек становится ответственным.
alter table public.tasks add column if not exists request_to uuid references public.profiles (id) on delete set null;
alter table public.tasks add column if not exists request_by uuid references public.profiles (id) on delete set null;
alter table public.tasks add column if not exists request_state text check (request_state in ('pending', 'declined'));
alter table public.tasks add column if not exists request_comment text;
create index if not exists tasks_request_idx on public.tasks (request_to) where request_state is not null;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('assigned', 'comment', 'taken', 'closed', 'due', 'overdue', 'kudos', 'reward', 'quest', 'request', 'request_yes', 'request_no'));

-- Поля запроса меняют только функции ниже (они ставят отметку app.task_request на время своей транзакции)
create or replace function public.tasks_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare by_request boolean := coalesce(current_setting('app.task_request', true), '') = '1';
begin
  new.updated_at := now();
  -- изменения из внутренних триггеров (например, снятие с очереди при назначении) не проверяем
  if pg_trigger_depth() = 1 and not by_request then
    if not public.is_manager() and (new.priority is distinct from old.priority
       or new.in_queue is distinct from old.in_queue
       or new.team_id is distinct from old.team_id
       or new.created_by is distinct from old.created_by
       or new.legacy is distinct from old.legacy) then
      raise exception 'Недостаточно прав для изменения этого поля';
    end if;
    -- auth.uid() пуст у сервера и при удалении сотрудника (on delete set null)
    if auth.uid() is not null and (new.request_to, new.request_by, new.request_state, new.request_comment)
       is distinct from (old.request_to, old.request_by, old.request_state, old.request_comment) then
      raise exception 'Запрос на задачу меняется только кнопками «Принять» и «Отклонить»';
    end if;
  end if;
  -- вернули в очередь — запроса больше нет
  if new.in_queue and not old.in_queue then
    new.request_to := null; new.request_by := null; new.request_state := null; new.request_comment := null;
  end if;
  if new.status in ('done', 'not_done') and old.status not in ('done', 'not_done') then
    new.closed_at := now();
  elsif new.status not in ('done', 'not_done') then
    new.closed_at := null;
  end if;
  if new.status = 'not_done' and coalesce(new.reason, '') = '' then
    raise exception 'Для статуса «Не завершена» нужна причина';
  end if;
  return new;
end $$;

-- Задачу назначили напрямую, пока запрос ждал ответа, — запрос снимается
create or replace function public.trg_request_assigned() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.tasks set request_state = null, request_comment = null where id = new.task_id and request_state is not null;
  return new;
end $$;
drop trigger if exists request_assigned on public.task_assignees;
create trigger request_assigned after insert on public.task_assignees for each row execute function public.trg_request_assigned();

-- Получатель запроса и ответственный видят задачу при любой роли (раньше ОРП видел только свои и кейсы)
create or replace function public.can_see_task(t bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() in ('manager', 'executor')
    or (public.my_role() is not null and (public.is_assignee(t)
      or exists (select 1 from public.tasks k where k.id = t and (k.created_by = auth.uid()
        or (k.request_to = auth.uid() and k.request_state is not null)
        or (public.my_role() = 'requester' and public.is_case_type(k.type_id))))))
$$;

drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks for select to authenticated using (
  public.my_role() in ('manager', 'executor') or created_by = auth.uid()
  or (request_to = auth.uid() and request_state is not null) or public.is_assignee(id)
  or (public.my_role() = 'requester' and public.is_case_type(type_id))
);
drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks for insert to authenticated with check (
  public.my_role() is not null and (public.is_manager() or (created_by = auth.uid() and not legacy))
  and request_to is null and request_by is null and request_state is null and request_comment is null
);
drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks for update to authenticated using (
  public.my_role() in ('manager', 'executor') or public.is_assignee(id) or (created_by = auth.uid() and in_queue)
  or (public.my_role() = 'requester' and public.is_case_type(type_id))
) with check (true);
drop policy if exists products_write on public.task_products;
create policy products_write on public.task_products for all to authenticated
  using (public.my_role() in ('manager', 'executor') or public.is_assignee(task_id))
  with check (public.my_role() in ('manager', 'executor') or public.is_assignee(task_id));

-- Отправить задачу человеку (или другому, если первый отклонил)
create or replace function public.send_task_request(p_task bigint, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
declare k public.tasks;
begin
  select * into k from public.tasks where id = p_task for update;
  if k.id is null or public.my_role() is null or not (public.is_manager() or k.created_by = auth.uid()) then
    raise exception 'Отправить задачу может её автор или руководитель';
  end if;
  if p_to = auth.uid() then raise exception 'Выберите коллегу, а не себя'; end if;
  if not exists (select 1 from public.profiles where id = p_to and active and deleted_at is null) then
    raise exception 'Этот сотрудник недоступен';
  end if;
  if k.bin is not null then raise exception 'Задача в архиве или корзине'; end if;
  if k.status not in ('new', 'postponed') or exists (select 1 from public.task_assignees a where a.task_id = p_task) then
    raise exception 'У задачи уже есть ответственный';
  end if;
  if k.request_state = 'pending' and k.request_to = p_to then raise exception 'Запрос уже отправлен этому сотруднику'; end if;
  perform set_config('app.task_request', '1', true);
  update public.tasks set in_queue = false, status = 'new', postponed_until = null,
    request_to = p_to, request_by = auth.uid(), request_state = 'pending', request_comment = null where id = p_task;
  perform set_config('app.task_request', '', true);
  insert into public.task_history (task_id, actor_id, action, details) values (p_task, auth.uid(), 'request', jsonb_build_object('user_id', p_to));
  perform public.notify_user(p_to, 'request', p_task, k.title);
end $$;

-- Отозвать запрос: задача уходит в общую очередь
create or replace function public.cancel_task_request(p_task bigint) returns void
language plpgsql security definer set search_path = public as $$
declare k public.tasks;
begin
  select * into k from public.tasks where id = p_task for update;
  if k.id is null or public.my_role() is null or not (public.is_manager() or k.created_by = auth.uid()) then
    raise exception 'Отозвать запрос может автор задачи или руководитель';
  end if;
  if k.request_state is null then raise exception 'Запроса уже нет: задачу приняли или забрали'; end if;
  perform set_config('app.task_request', '1', true);
  update public.tasks set in_queue = true where id = p_task;
  perform set_config('app.task_request', '', true);
  insert into public.task_history (task_id, actor_id, action, details) values (p_task, auth.uid(), 'request_cancel', '{}');
end $$;

-- Ответ получателя
create or replace function public.answer_task_request(p_task bigint, p_accept boolean, p_comment text default null) returns void
language plpgsql security definer set search_path = public as $$
declare k public.tasks; why text := nullif(left(trim(coalesce(p_comment, '')), 500), '');
begin
  select * into k from public.tasks where id = p_task for update;
  if k.id is null or public.my_role() is null or k.request_to is distinct from auth.uid() then
    raise exception 'Этот запрос отозван или отправлен другому';
  end if;
  if k.request_state is null then
    if public.is_assignee(p_task) then raise exception 'Вы уже приняли эту задачу'; end if;
    raise exception 'Этот запрос отозван или отправлен другому';
  end if;
  if k.request_state = 'declined' then raise exception 'Вы уже отклонили эту задачу'; end if;
  if k.bin is not null then raise exception 'Автор убрал эту задачу в архив или корзину'; end if;
  perform set_config('app.task_request', '1', true);
  if p_accept then
    update public.tasks set request_state = null, request_comment = null, assigned_at = now() where id = p_task;
    insert into public.task_assignees (task_id, user_id, assigned_by) values (p_task, auth.uid(), k.request_by) on conflict do nothing;
  else
    update public.tasks set request_state = 'declined', request_comment = why where id = p_task;
  end if;
  perform set_config('app.task_request', '', true);
  insert into public.task_history (task_id, actor_id, action, details)
  values (p_task, auth.uid(), case when p_accept then 'request_yes' else 'request_no' end, jsonb_build_object('comment', why));
  perform public.notify_user(k.request_by, case when p_accept then 'request_yes' else 'request_no' end, p_task,
    k.title || case when not p_accept and why is not null then '. Причина: ' || why else '' end);
end $$;

-- То же из бота: сервер отвечает от имени сотрудника, чей Telegram нажал кнопку
create or replace function public.answer_task_request_as(p_user uuid, p_task bigint, p_accept boolean, p_comment text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform public.answer_task_request(p_task, p_accept, p_comment);
end $$;

revoke all on function public.send_task_request(bigint, uuid), public.cancel_task_request(bigint),
  public.answer_task_request(bigint, boolean, text) from public, anon;
grant execute on function public.send_task_request(bigint, uuid), public.cancel_task_request(bigint),
  public.answer_task_request(bigint, boolean, text) to authenticated;
revoke all on function public.answer_task_request_as(uuid, bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.answer_task_request_as(uuid, bigint, boolean, text) to service_role;

-- ===== 017_bot_access.sql =====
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


-- 018: управление ботом заявок — шаблоны ответов, заметки о партнёрах, журнал действий, заявки как задачи на доске.

-- уровень доступа текущего сотрудника к разделу «Бот заявок»: null, 'view' или 'answer'
create or replace function public.bot_level() returns text
language sql stable security definer set search_path = public as $$
  select a.level from public.bot_access a join public.profiles p on p.id = a.user_id
  where a.user_id = auth.uid() and p.active and p.deleted_at is null
$$;
grant execute on function public.bot_level() to authenticated;

-- Шаблоны ответов: общие для всех, у кого есть доступ; меняют «отвечает» и руководитель
create table if not exists public.bot_templates (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 1 and 60),
  body text not null check (length(body) between 1 and 3500),
  sort int not null default 100,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.bot_templates enable row level security;
drop policy if exists bot_templates_select on public.bot_templates;
create policy bot_templates_select on public.bot_templates for select to authenticated using (public.bot_level() is not null);
drop policy if exists bot_templates_write on public.bot_templates;
create policy bot_templates_write on public.bot_templates for all to authenticated
  using (public.bot_level() = 'answer' or public.is_manager()) with check (public.bot_level() = 'answer' or public.is_manager());
grant select, insert, update, delete on public.bot_templates to authenticated;
insert into public.bot_templates (title, body, sort, created_by)
select * from (values
  ('Заявка принята', 'Здравствуйте! Заявку приняли, начинаем работу. Напишем, как только карточки будут готовы.', 10, null::uuid),
  ('Фото без фона', 'Здравствуйте! Пришлите, пожалуйста, фото товара без фона или на белом фоне — так карточка будет выглядеть лучше.', 20, null),
  ('Нужны характеристики', 'Здравствуйте! Чтобы завести карточку, пришлите, пожалуйста, точную модель и основные характеристики товара (или фото коробки/наклейки).', 30, null),
  ('Карточки готовы', 'Здравствуйте! Карточки готовы и уже на сайте Alif Shop. Спасибо!', 40, null)
) v where not exists (select 1 from public.bot_templates);

-- Заметки сотрудников о партнёре (партнёр — по ключу из бота заявок)
create table if not exists public.bot_partner_notes (
  partner_key text primary key check (length(partner_key) between 1 and 120),
  note text not null default '' check (length(note) <= 2000),
  updated_by uuid default auth.uid() references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.bot_partner_notes enable row level security;
drop policy if exists bot_notes_select on public.bot_partner_notes;
create policy bot_notes_select on public.bot_partner_notes for select to authenticated using (public.bot_level() is not null);
drop policy if exists bot_notes_write on public.bot_partner_notes;
create policy bot_notes_write on public.bot_partner_notes for all to authenticated
  using (public.bot_level() = 'answer' or public.is_manager()) with check (public.bot_level() = 'answer' or public.is_manager());
grant select, insert, update, delete on public.bot_partner_notes to authenticated;

-- Журнал действий в разделе: пишет только сервер
create table if not exists public.bot_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references public.profiles (id) on delete set null,
  op text not null,
  target text,
  details jsonb
);
create index if not exists bot_log_at_idx on public.bot_log (at desc);
alter table public.bot_log enable row level security;
drop policy if exists bot_log_select on public.bot_log;
create policy bot_log_select on public.bot_log for select to authenticated using (public.bot_level() is not null or public.is_manager());
revoke all on public.bot_log from anon;
grant select on public.bot_log to authenticated;

-- Заявка из бота ↔ задача на доске: связь ставит сервер
create table if not exists public.bot_task_links (
  bot_no text primary key,
  task_id bigint references public.tasks (id) on delete set null,
  bot_status text,
  created_at timestamptz not null default now()
);
alter table public.bot_task_links enable row level security;
drop policy if exists bot_links_select on public.bot_task_links;
create policy bot_links_select on public.bot_task_links for select to authenticated using (public.bot_level() is not null or public.is_manager());
revoke all on public.bot_task_links from anon;
grant select on public.bot_task_links to authenticated;


-- 019: вкладка «Агент» в разделе «Бот заявок» — документация агента карточек, его навыки и запросы на изменения.
-- Сотрудники читают и предлагают правки; правку принимает или отклоняет руководитель.
-- В самого агента (навыки Claude) сайт ничего не отправляет: принятое вносит руководитель и отмечает «Внесено в агента».

-- Страницы документации и навыки агента
create table if not exists public.agent_items (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('doc', 'skill')),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  title text not null check (length(title) between 1 and 120),
  description text not null default '' check (length(description) <= 1024),
  body text not null default '' check (length(body) <= 200000),
  sort int not null default 100,
  version int not null default 1,
  archived boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.agent_items enable row level security;
drop policy if exists agent_items_select on public.agent_items;
create policy agent_items_select on public.agent_items for select to authenticated using (public.bot_level() is not null or public.is_manager());
revoke all on public.agent_items from anon, authenticated;
grant select on public.agent_items to authenticated;

-- Запросы на изменения: правка существующего, новый навык или страница, удаление
create table if not exists public.agent_changes (
  id bigint generated always as identity primary key,
  item_id bigint references public.agent_items (id) on delete set null,
  action text not null check (action in ('edit', 'create', 'archive')),
  kind text not null check (kind in ('doc', 'skill')),
  slug text check (slug is null or slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  title text not null check (length(title) between 1 and 120),
  description text not null default '' check (length(description) <= 1024),
  body text not null default '' check (length(body) <= 200000),
  base_version int,
  reason text not null check (length(reason) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  author_id uuid not null default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  reviewer_id uuid references public.profiles (id) on delete set null,
  review_comment text check (review_comment is null or length(review_comment) <= 2000),
  reviewed_at timestamptz,
  prev_body text,
  applied_at timestamptz,
  applied_by uuid references public.profiles (id) on delete set null
);
alter table public.agent_changes add column if not exists prev_body text;
create index if not exists agent_changes_status_idx on public.agent_changes (status, created_at desc);
alter table public.agent_changes enable row level security;
drop policy if exists agent_changes_select on public.agent_changes;
create policy agent_changes_select on public.agent_changes for select to authenticated using (public.bot_level() is not null or public.is_manager());
revoke all on public.agent_changes from anon, authenticated;
grant select on public.agent_changes to authenticated;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('assigned', 'comment', 'taken', 'closed', 'due', 'overdue', 'kudos', 'reward', 'quest', 'request', 'request_yes', 'request_no', 'bot', 'agent'));

-- Отправить запрос на изменение. Руководителям приходит уведомление.
create or replace function public.agent_propose(p_item bigint, p_action text, p_kind text, p_slug text, p_title text, p_description text, p_body text, p_reason text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_item public.agent_items; v_kind text := p_kind;
begin
  if auth.uid() is null or (public.bot_level() is null and not public.is_manager()) then raise exception 'Нет доступа к разделу агента'; end if;
  if p_action not in ('edit', 'create', 'archive') then raise exception 'Неизвестное действие'; end if;
  if p_action = 'create' then
    if p_item is not null then raise exception 'Новый навык не ссылается на существующий'; end if;
    if exists (select 1 from agent_items where slug = p_slug) then raise exception 'Навык или страница с адресом «%» уже есть', p_slug; end if;
  else
    select * into v_item from agent_items where id = p_item;
    if not found then raise exception 'Навык не найден'; end if;
    v_kind := v_item.kind;
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Напишите, зачем это изменение'; end if;
  if p_action = 'edit' and p_body = v_item.body and p_title = v_item.title and coalesce(p_description, '') = v_item.description then
    raise exception 'Изменений нет: текст совпадает с текущим';
  end if;
  insert into agent_changes (item_id, action, kind, slug, title, description, body, base_version, reason)
  values (p_item, p_action, v_kind, case when p_action = 'create' then p_slug else v_item.slug end,
    coalesce(nullif(btrim(p_title), ''), v_item.title), coalesce(p_description, ''),
    case when p_action = 'archive' then coalesce(v_item.body, '') else coalesce(p_body, '') end, v_item.version, btrim(p_reason))
  returning id into v_id;
  insert into notifications (user_id, kind, actor_id, text, ref)
  select p.id, 'agent', auth.uid(), left(coalesce(nullif(btrim(p_title), ''), v_item.title), 120), 'agent:' || v_id
  from profiles p where p.role = 'manager' and p.active and p.deleted_at is null and p.id <> auth.uid()
  on conflict do nothing;
  return v_id;
end $$;
grant execute on function public.agent_propose(bigint, text, text, text, text, text, text, text) to authenticated;

-- Решение руководителя: принять (текст становится текущим на сайте) или отклонить. Автору — уведомление.
create or replace function public.agent_review(p_id bigint, p_approve boolean, p_comment text)
returns void language plpgsql security definer set search_path = public as $$
declare c public.agent_changes; v_item public.agent_items;
begin
  if not public.is_manager() then raise exception 'Принимать изменения может только руководитель'; end if;
  select * into c from agent_changes where id = p_id for update;
  if not found or c.status <> 'pending' then raise exception 'Запрос уже рассмотрен или отозван'; end if;
  if p_approve then
    if c.action = 'create' then
      if exists (select 1 from agent_items where slug = c.slug) then raise exception 'Адрес «%» уже занят', c.slug; end if;
      insert into agent_items (kind, slug, title, description, body, updated_by) values (c.kind, c.slug, c.title, c.description, c.body, auth.uid())
      returning id into c.item_id;
    else
      select * into v_item from agent_items where id = c.item_id for update;
      if not found then raise exception 'Навык удалён'; end if;
      update agent_changes set prev_body = v_item.body where id = p_id;
      if c.action = 'archive' then
        update agent_items set archived = true, version = version + 1, updated_by = auth.uid(), updated_at = now() where id = c.item_id;
      else
        update agent_items set title = c.title, description = c.description, body = c.body, archived = false,
          version = version + 1, updated_by = auth.uid(), updated_at = now() where id = c.item_id;
      end if;
    end if;
  end if;
  update agent_changes set status = case when p_approve then 'approved' else 'rejected' end, item_id = c.item_id,
    reviewer_id = auth.uid(), review_comment = nullif(btrim(coalesce(p_comment, '')), ''), reviewed_at = now()
  where id = p_id;
  if c.author_id is not null and c.author_id <> auth.uid() then
    insert into notifications (user_id, kind, actor_id, text, ref)
    values (c.author_id, 'agent', auth.uid(), (case when p_approve then 'Принято: ' else 'Отклонено: ' end) || left(c.title, 100), 'agent-r:' || p_id)
    on conflict do nothing;
  end if;
end $$;
grant execute on function public.agent_review(bigint, boolean, text) to authenticated;

-- Отметка руководителя: принятое изменение внесено в самого агента
create or replace function public.agent_mark_applied(p_id bigint, p_applied boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'Только руководитель'; end if;
  update agent_changes set applied_at = case when p_applied then now() end, applied_by = case when p_applied then auth.uid() end
  where id = p_id and status = 'approved';
end $$;
grant execute on function public.agent_mark_applied(bigint, boolean) to authenticated;

-- Автор может отозвать свой запрос, пока его не рассмотрели
create or replace function public.agent_withdraw(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  update agent_changes set status = 'withdrawn' where id = p_id and author_id = auth.uid() and status = 'pending';
  if not found then raise exception 'Запрос уже рассмотрен'; end if;
  delete from notifications where ref = 'agent:' || p_id and read_at is null;
end $$;
grant execute on function public.agent_withdraw(bigint) to authenticated;

-- 020: чат с AI Content Manager и песочница во вкладке «Агент».
-- Сотрудник пишет агенту или отправляет изменение навыка на пробный запуск. Сообщения ждут на сайте.
-- AI Content Manager по расписанию забирает новые (agent_inbox) и отвечает (agent_chat_post с p_as_agent).
-- Отвечать от имени агента может профиль «Content AI» или руководитель (агент работает в его браузере).

create or replace function public.is_agent() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.full_name ilike 'Content AI' and p.active and p.deleted_at is null)
$$;
grant execute on function public.is_agent() to authenticated;

create table if not exists public.agent_threads (
  id bigint generated always as identity primary key,
  kind text not null default 'chat' check (kind in ('chat', 'test')),
  title text not null check (length(title) between 1 and 160),
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  item_id bigint references public.agent_items (id) on delete set null,
  change_id bigint references public.agent_changes (id) on delete set null,
  draft_body text check (draft_body is null or length(draft_body) <= 200000),
  task_id bigint references public.tasks (id) on delete set null,
  status text not null default 'waiting' check (status in ('waiting', 'answered', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists agent_threads_author_idx on public.agent_threads (author_id, updated_at desc);
create index if not exists agent_threads_status_idx on public.agent_threads (status, updated_at);
alter table public.agent_threads enable row level security;
drop policy if exists agent_threads_select on public.agent_threads;
create policy agent_threads_select on public.agent_threads for select to authenticated
  using (author_id = auth.uid() or public.is_manager() or public.is_agent());
revoke all on public.agent_threads from anon, authenticated;
grant select on public.agent_threads to authenticated;

create table if not exists public.agent_messages (
  id bigint generated always as identity primary key,
  thread_id bigint not null references public.agent_threads (id) on delete cascade,
  from_agent boolean not null default false,
  system boolean not null default false,
  author_id uuid default auth.uid() references public.profiles (id) on delete set null,
  body text not null check (length(body) between 1 and 20000),
  created_at timestamptz not null default now()
);
create index if not exists agent_messages_thread_idx on public.agent_messages (thread_id, id);
alter table public.agent_messages enable row level security;
drop policy if exists agent_messages_select on public.agent_messages;
create policy agent_messages_select on public.agent_messages for select to authenticated
  using (exists (select 1 from public.agent_threads t where t.id = thread_id and (t.author_id = auth.uid() or public.is_manager() or public.is_agent())));
revoke all on public.agent_messages from anon, authenticated;
grant select on public.agent_messages to authenticated;

-- Новый разговор или пробный запуск
create or replace function public.agent_chat_start(p_kind text, p_title text, p_body text, p_item bigint, p_change bigint, p_draft text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if auth.uid() is null or (public.bot_level() is null and not public.is_manager()) then raise exception 'Нет доступа к разделу агента'; end if;
  if p_kind not in ('chat', 'test') then raise exception 'Неизвестный вид'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Напишите сообщение'; end if;
  if p_kind = 'test' and p_item is null and p_change is null then raise exception 'Выберите навык для проверки'; end if;
  if p_change is not null and not exists (select 1 from agent_changes where id = p_change) then raise exception 'Запрос не найден'; end if;
  insert into agent_threads (kind, title, item_id, change_id, draft_body)
  values (p_kind, left(coalesce(nullif(btrim(p_title), ''), left(btrim(p_body), 80)), 160),
    coalesce(p_item, (select item_id from agent_changes where id = p_change)), p_change,
    case when p_kind = 'test' and p_change is null then p_draft end)
  returning id into v_id;
  insert into agent_messages (thread_id, body) values (v_id, btrim(p_body));
  return v_id;
end $$;
grant execute on function public.agent_chat_start(text, text, text, bigint, bigint, text) to authenticated;

-- Сообщение в разговор. p_as_agent — ответ AI Content Manager (профиль Content AI или руководитель).
create or replace function public.agent_chat_post(p_thread bigint, p_body text, p_as_agent boolean default false)
returns bigint language plpgsql security definer set search_path = public as $$
declare t public.agent_threads; v_id bigint;
begin
  select * into t from agent_threads where id = p_thread for update;
  if not found then raise exception 'Разговор не найден'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  if p_as_agent then
    if not (public.is_agent() or public.is_manager()) then raise exception 'Отвечать от имени агента может только агент'; end if;
    insert into agent_messages (thread_id, from_agent, body) values (p_thread, true, btrim(p_body)) returning id into v_id;
    update agent_threads set status = case when status = 'closed' then 'closed' else 'answered' end, updated_at = now() where id = p_thread;
    if t.author_id <> auth.uid() then
      insert into notifications (user_id, kind, actor_id, text, ref)
      values (t.author_id, 'agent', auth.uid(), left(t.title, 120), 'agent-c:' || p_thread || ':' || v_id)
      on conflict do nothing;
    end if;
  else
    if t.author_id <> auth.uid() then raise exception 'Писать в этот разговор может только его автор'; end if;
    insert into agent_messages (thread_id, body) values (p_thread, btrim(p_body)) returning id into v_id;
    update agent_threads set status = 'waiting', updated_at = now() where id = p_thread;
  end if;
  return v_id;
end $$;
grant execute on function public.agent_chat_post(bigint, text, boolean) to authenticated;

-- Закрыть или вернуть разговор
create or replace function public.agent_chat_close(p_thread bigint, p_closed boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update agent_threads set status = case when p_closed then 'closed' else 'answered' end, updated_at = now()
  where id = p_thread and (author_id = auth.uid() or public.is_manager());
  if not found then raise exception 'Разговор не найден'; end if;
end $$;
grant execute on function public.agent_chat_close(bigint, boolean) to authenticated;

-- Задача агенту из чата: сразу на доске, ответственный Content AI, разговор ждёт агента
create or replace function public.agent_chat_task(p_thread bigint, p_type bigint, p_title text, p_partner text, p_category text, p_models int, p_description text, p_due date)
returns bigint language plpgsql security definer set search_path = public as $$
declare t public.agent_threads; v_ai uuid; v_task bigint; v_type text;
begin
  if auth.uid() is null or (public.bot_level() is null and not public.is_manager()) then raise exception 'Нет доступа к разделу агента'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'Напишите, что сделать'; end if;
  select id into v_ai from profiles where full_name ilike 'Content AI' and active and deleted_at is null limit 1;
  if v_ai is null then raise exception 'Профиль Content AI не найден'; end if;
  select name into v_type from task_types where id = p_type;
  if p_thread is null then
    insert into agent_threads (kind, title) values ('chat', left(btrim(p_title), 160)) returning * into t;
  else
    select * into t from agent_threads where id = p_thread for update;
    if not found or t.author_id <> auth.uid() then raise exception 'Разговор не найден'; end if;
    if t.task_id is not null then raise exception 'Задача по этому разговору уже поставлена'; end if;
  end if;
  insert into tasks (title, type_id, partner, category, models_count, description, due_date, status, in_queue, assigned_at, created_by)
  values (left(btrim(p_title), 160), p_type, nullif(btrim(coalesce(p_partner, '')), ''), nullif(btrim(coalesce(p_category, '')), ''),
    p_models, concat_ws(E'\n\n', nullif(btrim(coalesce(p_description, '')), ''), 'Поставлено из чата с агентом'), p_due, 'new', false, now(), auth.uid())
  returning id into v_task;
  insert into task_assignees (task_id, user_id) values (v_task, v_ai);
  update agent_threads set task_id = v_task, status = 'waiting', updated_at = now() where id = t.id;
  insert into agent_messages (thread_id, system, body) values (t.id, true,
    'Поставлена задача № ' || v_task || coalesce(' «' || v_type || '»', '') || ': ' || left(btrim(p_title), 160)
    || coalesce(E'\nПартнёр: ' || nullif(btrim(coalesce(p_partner, '')), ''), '')
    || coalesce(E'\nКатегория: ' || nullif(btrim(coalesce(p_category, '')), ''), '')
    || coalesce(E'\nТоваров: ' || p_models, '')
    || coalesce(E'\nСрок: ' || to_char(p_due, 'DD.MM.YYYY'), '')
    || coalesce(E'\n' || nullif(btrim(coalesce(p_description, '')), ''), ''));
  return t.id;
end $$;
grant execute on function public.agent_chat_task(bigint, bigint, text, text, text, int, text, date) to authenticated;

-- Входящие для AI Content Manager: разговоры, где ждут ответа, с историей и текстом навыка для пробного запуска
create or replace function public.agent_inbox()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  return coalesce((select jsonb_agg(x order by x->>'updated_at') from (
    select jsonb_build_object(
      'id', t.id, 'kind', t.kind, 'title', t.title, 'updated_at', t.updated_at,
      'author', (select full_name from profiles where id = t.author_id),
      'task', case when t.task_id is not null then (select jsonb_build_object('id', k.id, 'title', k.title, 'status', k.status, 'partner', k.partner, 'category', k.category, 'models_count', k.models_count, 'description', k.description, 'due_date', k.due_date) from tasks k where k.id = t.task_id) end,
      'skill', case when t.kind = 'test' then (select jsonb_build_object('slug', i.slug, 'title', i.title, 'version', i.version) from agent_items i where i.id = t.item_id) end,
      'test_body', case when t.kind = 'test' then coalesce(t.draft_body, (select body from agent_changes where id = t.change_id)) end,
      'messages', (select jsonb_agg(jsonb_build_object('from', case when m.system then 'system' when m.from_agent then 'agent' else 'user' end, 'text', m.body, 'at', m.created_at) order by m.id) from agent_messages m where m.thread_id = t.id)
    ) as x
    from agent_threads t where t.status = 'waiting'
  ) s), '[]'::jsonb);
end $$;
grant execute on function public.agent_inbox() to authenticated;

-- 021: файлы в чате с агентом (фото, Excel, Word, PDF, текст). Хранятся в закрытом бакете agent-files,
-- путь <id разговора>/<uuid>-<имя>. Видят те, кто видит разговор: автор, руководитель, агент.
alter table public.agent_messages add column if not exists files jsonb not null default '[]'::jsonb;
alter table public.agent_messages drop constraint if exists agent_messages_body_check;
alter table public.agent_messages add constraint agent_messages_body_check check (length(body) <= 20000);

create or replace function public.can_see_agent_thread(p bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.agent_threads t where t.id = p and (t.author_id = auth.uid() or public.is_manager() or public.is_agent()))
$$;
grant execute on function public.can_see_agent_thread(bigint) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('agent-files', 'agent-files', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

drop policy if exists agent_files_obj_select on storage.objects;
create policy agent_files_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'agent-files' and public.can_see_agent_thread(nullif(split_part(name, '/', 1), '')::bigint));
drop policy if exists agent_files_obj_insert on storage.objects;
create policy agent_files_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'agent-files' and public.can_see_agent_thread(nullif(split_part(name, '/', 1), '')::bigint));
drop policy if exists agent_files_obj_delete on storage.objects;
create policy agent_files_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'agent-files' and (owner_id = auth.uid()::text or public.is_manager()));

-- Прикрепить файлы к своему сообщению (после загрузки в agent-files). Путь должен быть в папке этого разговора.
create or replace function public.agent_message_files(p_message bigint, p_files jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare m public.agent_messages; f jsonb;
begin
  select * into m from agent_messages where id = p_message for update;
  if not found or m.author_id is distinct from auth.uid() then raise exception 'Сообщение не найдено'; end if;
  if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(m.files) + jsonb_array_length(p_files) > 10 then raise exception 'Не больше 10 файлов в сообщении'; end if;
  for f in select * from jsonb_array_elements(p_files) loop
    if split_part(f->>'path', '/', 1) <> m.thread_id::text or coalesce(f->>'name', '') = '' then raise exception 'Неверный файл'; end if;
  end loop;
  update agent_messages set files = files || (select jsonb_agg(jsonb_build_object('name', left(x->>'name', 200), 'path', x->>'path', 'size', (x->>'size')::int, 'mime', left(x->>'mime', 100))) from jsonb_array_elements(p_files) x)
  where id = p_message;
end $$;
grant execute on function public.agent_message_files(bigint, jsonb) to authenticated;

-- Входящие агента: теперь с файлами сообщений и задачи (путь в бакете agent-files или task-files)
create or replace function public.agent_inbox()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  return coalesce((select jsonb_agg(x order by x->>'updated_at') from (
    select jsonb_build_object(
      'id', t.id, 'kind', t.kind, 'title', t.title, 'updated_at', t.updated_at,
      'author', (select full_name from profiles where id = t.author_id),
      'task', case when t.task_id is not null then (select jsonb_build_object('id', k.id, 'title', k.title, 'status', k.status, 'partner', k.partner, 'category', k.category, 'models_count', k.models_count, 'description', k.description, 'due_date', k.due_date,
        'files', (select coalesce(jsonb_agg(jsonb_build_object('bucket', 'task-files', 'name', tf.name, 'path', tf.path, 'mime', tf.mime) order by tf.id), '[]'::jsonb) from task_files tf where tf.task_id = k.id)) from tasks k where k.id = t.task_id) end,
      'skill', case when t.kind = 'test' then (select jsonb_build_object('slug', i.slug, 'title', i.title, 'version', i.version) from agent_items i where i.id = t.item_id) end,
      'test_body', case when t.kind = 'test' then coalesce(t.draft_body, (select body from agent_changes where id = t.change_id)) end,
      'messages', (select jsonb_agg(jsonb_build_object('from', case when m.system then 'system' when m.from_agent then 'agent' else 'user' end, 'text', m.body, 'at', m.created_at,
        'files', (select coalesce(jsonb_agg(f || jsonb_build_object('bucket', 'agent-files')), '[]'::jsonb) from jsonb_array_elements(m.files) f)) order by m.id) from agent_messages m where m.thread_id = t.id)
    ) as x
    from agent_threads t where t.status = 'waiting'
  ) s), '[]'::jsonb);
end $$;

-- 022: агент сам пишет на сайт, когда остановился и ждёт решения (вид разговора 'ask').
-- Разговор создаётся от имени получателя (руководителя), чтобы тот мог ответить; ответ уходит агенту во входящие.
alter table public.agent_threads drop constraint if exists agent_threads_kind_check;
alter table public.agent_threads add constraint agent_threads_kind_check check (kind in ('chat', 'test', 'ask'));

create or replace function public.agent_ask(p_title text, p_body text, p_to uuid default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_to uuid; v_id bigint; v_msg bigint;
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  v_to := coalesce(p_to, case when public.is_manager() then auth.uid() end,
    (select id from profiles where role = 'manager' and active and deleted_at is null order by created_at limit 1));
  if not exists (select 1 from profiles where id = v_to and active and deleted_at is null) then raise exception 'Получатель не найден'; end if;
  insert into agent_threads (kind, title, author_id, status)
  values ('ask', left(coalesce(nullif(btrim(p_title), ''), 'Агенту нужно ваше решение'), 160), v_to, 'answered') returning id into v_id;
  insert into agent_messages (thread_id, from_agent, body) values (v_id, true, btrim(p_body)) returning id into v_msg;
  insert into notifications (user_id, kind, actor_id, text, ref)
  values (v_to, 'agent', auth.uid(), left(coalesce(nullif(btrim(p_title), ''), 'Агенту нужно ваше решение'), 120), 'agent-c:' || v_id || ':' || v_msg)
  on conflict do nothing;
  return v_id;
end $$;
grant execute on function public.agent_ask(text, text, uuid) to authenticated;

-- Ответ агента: уведомление автору всегда (агент может работать в браузере того же руководителя)
create or replace function public.agent_chat_post(p_thread bigint, p_body text, p_as_agent boolean default false)
returns bigint language plpgsql security definer set search_path = public as $$
declare t public.agent_threads; v_id bigint;
begin
  select * into t from agent_threads where id = p_thread for update;
  if not found then raise exception 'Разговор не найден'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  if p_as_agent then
    if not (public.is_agent() or public.is_manager()) then raise exception 'Отвечать от имени агента может только агент'; end if;
    insert into agent_messages (thread_id, from_agent, body) values (p_thread, true, btrim(p_body)) returning id into v_id;
    update agent_threads set status = case when status = 'closed' then 'closed' else 'answered' end, updated_at = now() where id = p_thread;
    insert into notifications (user_id, kind, actor_id, text, ref)
    values (t.author_id, 'agent', auth.uid(), left(t.title, 120), 'agent-c:' || p_thread || ':' || v_id)
    on conflict do nothing;
  else
    if t.author_id <> auth.uid() then raise exception 'Писать в этот разговор может только его автор'; end if;
    insert into agent_messages (thread_id, body) values (p_thread, btrim(p_body)) returning id into v_id;
    update agent_threads set status = 'waiting', updated_at = now() where id = p_thread;
  end if;
  return v_id;
end $$;

-- 023: варианты ответа в вопросах агента. Агент передаёт список вариантов, на сайте это кнопки.
alter table public.agent_messages add column if not exists options jsonb;

-- Варианты: массив непустых строк, не больше 8, каждая до 200 знаков
create or replace function public.agent_clean_options(p jsonb) returns jsonb
language sql immutable as $$
  select case when p is null or jsonb_typeof(p) <> 'array' then null else (
    select nullif(jsonb_agg(left(btrim(v), 200)), '[]'::jsonb) from (select v from jsonb_array_elements_text(p) with ordinality e(v, n) where btrim(v) <> '' order by n limit 8) s
  ) end
$$;

drop function if exists public.agent_ask(text, text, uuid);
drop function if exists public.agent_chat_post(bigint, text, boolean);

create or replace function public.agent_ask(p_title text, p_body text, p_to uuid default null, p_options jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_to uuid; v_id bigint; v_msg bigint;
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  v_to := coalesce(p_to, case when public.is_manager() then auth.uid() end,
    (select id from profiles where role = 'manager' and active and deleted_at is null order by created_at limit 1));
  if not exists (select 1 from profiles where id = v_to and active and deleted_at is null) then raise exception 'Получатель не найден'; end if;
  insert into agent_threads (kind, title, author_id, status)
  values ('ask', left(coalesce(nullif(btrim(p_title), ''), 'Агенту нужно ваше решение'), 160), v_to, 'answered') returning id into v_id;
  insert into agent_messages (thread_id, from_agent, body, options) values (v_id, true, btrim(p_body), public.agent_clean_options(p_options)) returning id into v_msg;
  insert into notifications (user_id, kind, actor_id, text, ref)
  values (v_to, 'agent', auth.uid(), left(coalesce(nullif(btrim(p_title), ''), 'Агенту нужно ваше решение'), 120), 'agent-c:' || v_id || ':' || v_msg)
  on conflict do nothing;
  return v_id;
end $$;
grant execute on function public.agent_ask(text, text, uuid, jsonb) to authenticated;

create or replace function public.agent_chat_post(p_thread bigint, p_body text, p_as_agent boolean default false, p_options jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare t public.agent_threads; v_id bigint;
begin
  select * into t from agent_threads where id = p_thread for update;
  if not found then raise exception 'Разговор не найден'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  if p_as_agent then
    if not (public.is_agent() or public.is_manager()) then raise exception 'Отвечать от имени агента может только агент'; end if;
    insert into agent_messages (thread_id, from_agent, body, options) values (p_thread, true, btrim(p_body), public.agent_clean_options(p_options)) returning id into v_id;
    update agent_threads set status = case when status = 'closed' then 'closed' else 'answered' end, updated_at = now() where id = p_thread;
    insert into notifications (user_id, kind, actor_id, text, ref)
    values (t.author_id, 'agent', auth.uid(), left(t.title, 120), 'agent-c:' || p_thread || ':' || v_id)
    on conflict do nothing;
  else
    if t.author_id <> auth.uid() then raise exception 'Писать в этот разговор может только его автор'; end if;
    insert into agent_messages (thread_id, body) values (p_thread, btrim(p_body)) returning id into v_id;
    update agent_threads set status = 'waiting', updated_at = now() where id = p_thread;
  end if;
  return v_id;
end $$;

grant execute on function public.agent_chat_post(bigint, text, boolean, jsonb) to authenticated;

create or replace function public.agent_inbox()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  return coalesce((select jsonb_agg(x order by x->>'updated_at') from (
    select jsonb_build_object(
      'id', t.id, 'kind', t.kind, 'title', t.title, 'updated_at', t.updated_at,
      'author', (select full_name from profiles where id = t.author_id),
      'task', case when t.task_id is not null then (select jsonb_build_object('id', k.id, 'title', k.title, 'status', k.status, 'partner', k.partner, 'category', k.category, 'models_count', k.models_count, 'description', k.description, 'due_date', k.due_date,
        'files', (select coalesce(jsonb_agg(jsonb_build_object('bucket', 'task-files', 'name', tf.name, 'path', tf.path, 'mime', tf.mime) order by tf.id), '[]'::jsonb) from task_files tf where tf.task_id = k.id)) from tasks k where k.id = t.task_id) end,
      'skill', case when t.kind = 'test' then (select jsonb_build_object('slug', i.slug, 'title', i.title, 'version', i.version) from agent_items i where i.id = t.item_id) end,
      'test_body', case when t.kind = 'test' then coalesce(t.draft_body, (select body from agent_changes where id = t.change_id)) end,
      'messages', (select jsonb_agg(jsonb_build_object('from', case when m.system then 'system' when m.from_agent then 'agent' else 'user' end, 'text', m.body, 'at', m.created_at, 'options', m.options,
        'files', (select coalesce(jsonb_agg(f || jsonb_build_object('bucket', 'agent-files')), '[]'::jsonb) from jsonb_array_elements(m.files) f)) order by m.id) from agent_messages m where m.thread_id = t.id)
    ) as x
    from agent_threads t where t.status = 'waiting'
  ) s), '[]'::jsonb);
end $$;


-- 024: разговоры с агентом общие для всех с доступом к «Боту заявок». Видят все с доступом,
-- отвечают автор, руководители и те, у кого доступ «отвечает». У каждого ответа видно имя; агент получает его в поле by.
drop policy if exists agent_threads_select on public.agent_threads;
create policy agent_threads_select on public.agent_threads for select to authenticated
  using (author_id = auth.uid() or public.is_manager() or public.is_agent() or public.bot_level() is not null);
drop policy if exists agent_messages_select on public.agent_messages;
create policy agent_messages_select on public.agent_messages for select to authenticated
  using (public.can_see_agent_thread(thread_id));

create or replace function public.can_see_agent_thread(p bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.agent_threads t where t.id = p and (t.author_id = auth.uid() or public.is_manager() or public.is_agent() or public.bot_level() is not null))
$$;

create or replace function public.agent_ask(p_title text, p_body text, p_to uuid default null, p_options jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_to uuid; v_id bigint; v_msg bigint;
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  v_to := coalesce(p_to, case when public.is_manager() then auth.uid() end,
    (select id from profiles where role = 'manager' and active and deleted_at is null order by created_at limit 1));
  if not exists (select 1 from profiles where id = v_to and active and deleted_at is null) then raise exception 'Получатель не найден'; end if;
  insert into agent_threads (kind, title, author_id, status)
  values ('ask', left(coalesce(nullif(btrim(p_title), ''), 'Агенту нужно ваше решение'), 160), v_to, 'answered') returning id into v_id;
  insert into agent_messages (thread_id, from_agent, body, options) values (v_id, true, btrim(p_body), public.agent_clean_options(p_options)) returning id into v_msg;
  insert into notifications (user_id, kind, actor_id, text, ref)
  select p.id, 'agent', auth.uid(), left(coalesce(nullif(btrim(p_title), ''), 'Агенту нужно ваше решение'), 120), 'agent-c:' || v_id || ':' || v_msg
  from profiles p where p.active and p.deleted_at is null
    and (p.id = v_to or p.role = 'manager' or exists (select 1 from bot_access a where a.user_id = p.id and a.level = 'answer'))
  on conflict do nothing;
  return v_id;
end $$;

create or replace function public.agent_chat_post(p_thread bigint, p_body text, p_as_agent boolean default false, p_options jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare t public.agent_threads; v_id bigint;
begin
  select * into t from agent_threads where id = p_thread for update;
  if not found then raise exception 'Разговор не найден'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Пустое сообщение'; end if;
  if p_as_agent then
    if not (public.is_agent() or public.is_manager()) then raise exception 'Отвечать от имени агента может только агент'; end if;
    insert into agent_messages (thread_id, from_agent, body, options) values (p_thread, true, btrim(p_body), public.agent_clean_options(p_options)) returning id into v_id;
    update agent_threads set status = case when status = 'closed' then 'closed' else 'answered' end, updated_at = now() where id = p_thread;
    insert into notifications (user_id, kind, actor_id, text, ref)
    select p.id, 'agent', auth.uid(), left(t.title, 120), 'agent-c:' || p_thread || ':' || v_id
    from profiles p where p.active and p.deleted_at is null
      and (p.id = t.author_id or (t.kind = 'ask' and (p.role = 'manager' or exists (select 1 from bot_access a where a.user_id = p.id and a.level = 'answer'))))
    on conflict do nothing;
  else
    if t.author_id <> auth.uid() and not (public.is_manager() or coalesce(public.bot_level() = 'answer', false)) then raise exception 'Нет права отвечать в этом разговоре'; end if;
    insert into agent_messages (thread_id, body) values (p_thread, btrim(p_body)) returning id into v_id;
    update agent_threads set status = 'waiting', updated_at = now() where id = p_thread;
    -- на вопрос агента ответили: у остальных уведомление о нём больше не висит
    if t.kind = 'ask' then update notifications set read_at = now() where kind = 'agent' and ref like 'agent-c:' || p_thread || ':%' and read_at is null; end if;
  end if;
  return v_id;
end $$;


create or replace function public.agent_inbox()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_agent() or public.is_manager()) then raise exception 'Только для агента'; end if;
  return coalesce((select jsonb_agg(x order by x->>'updated_at') from (
    select jsonb_build_object(
      'id', t.id, 'kind', t.kind, 'title', t.title, 'updated_at', t.updated_at,
      'author', (select full_name from profiles where id = t.author_id),
      'task', case when t.task_id is not null then (select jsonb_build_object('id', k.id, 'title', k.title, 'status', k.status, 'partner', k.partner, 'category', k.category, 'models_count', k.models_count, 'description', k.description, 'due_date', k.due_date,
        'files', (select coalesce(jsonb_agg(jsonb_build_object('bucket', 'task-files', 'name', tf.name, 'path', tf.path, 'mime', tf.mime) order by tf.id), '[]'::jsonb) from task_files tf where tf.task_id = k.id)) from tasks k where k.id = t.task_id) end,
      'skill', case when t.kind = 'test' then (select jsonb_build_object('slug', i.slug, 'title', i.title, 'version', i.version) from agent_items i where i.id = t.item_id) end,
      'test_body', case when t.kind = 'test' then coalesce(t.draft_body, (select body from agent_changes where id = t.change_id)) end,
      'messages', (select jsonb_agg(jsonb_build_object('from', case when m.system then 'system' when m.from_agent then 'agent' else 'user' end, 'text', m.body, 'at', m.created_at, 'options', m.options, 'by', case when m.from_agent or m.system then null else (select full_name from profiles where id = m.author_id) end,
        'files', (select coalesce(jsonb_agg(f || jsonb_build_object('bucket', 'agent-files')), '[]'::jsonb) from jsonb_array_elements(m.files) f)) order by m.id) from agent_messages m where m.thread_id = t.id)
    ) as x
    from agent_threads t where t.status = 'waiting'
  ) s), '[]'::jsonb);
end $$;




-- 025: потенциальные партнёры. Листы по категориям, в листе — магазины с контактами.
-- Магазин можно взять в работу: появляется обычная задача (tasks.lead_id), второй человек тот же магазин уже не возьмёт.
create table if not exists public.lead_lists (
  id bigint generated always as identity primary key,
  name text not null check (length(btrim(name)) between 1 and 80),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists lead_lists_name_idx on public.lead_lists (lower(btrim(name)));

create table if not exists public.leads (
  id bigint generated always as identity primary key,
  list_id bigint not null references public.lead_lists (id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 200),
  address text not null default '' check (length(address) <= 500),
  person text not null default '' check (length(person) <= 200),
  phone text not null default '' check (length(phone) <= 200),
  link text not null default '' check (length(link) <= 1000),
  goods text not null default '' check (length(goods) <= 500),   -- категория товаров, которые продаёт магазин
  note text not null default '' check (length(note) <= 5000),
  result text check (result in ('agreed', 'refused')),            -- итог переговоров; пусто — ещё не решено
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists leads_list_idx on public.leads (list_id);
alter table public.tasks add column if not exists lead_id bigint references public.leads (id) on delete set null;
create index if not exists tasks_lead_idx on public.tasks (lead_id) where lead_id is not null;

create or replace function public.trg_leads_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists leads_touch on public.leads;
create trigger leads_touch before update on public.leads for each row execute function public.trg_leads_touch();

-- Видят и ведут все сотрудники; удаляет автор или руководитель. Лист удаляется только пустым (on delete restrict).
alter table public.lead_lists enable row level security;
alter table public.leads enable row level security;
drop policy if exists lead_lists_select on public.lead_lists;
create policy lead_lists_select on public.lead_lists for select to authenticated using (public.my_role() is not null);
drop policy if exists lead_lists_insert on public.lead_lists;
create policy lead_lists_insert on public.lead_lists for insert to authenticated with check (public.my_role() is not null and created_by = auth.uid());
drop policy if exists lead_lists_update on public.lead_lists;
create policy lead_lists_update on public.lead_lists for update to authenticated
  using (public.is_manager() or created_by = auth.uid()) with check (public.is_manager() or created_by = auth.uid());
drop policy if exists lead_lists_delete on public.lead_lists;
create policy lead_lists_delete on public.lead_lists for delete to authenticated using (public.is_manager() or created_by = auth.uid());
drop policy if exists leads_select on public.leads;
create policy leads_select on public.leads for select to authenticated using (public.my_role() is not null);
drop policy if exists leads_insert on public.leads;
create policy leads_insert on public.leads for insert to authenticated with check (public.my_role() is not null and created_by = auth.uid());
drop policy if exists leads_update on public.leads;
create policy leads_update on public.leads for update to authenticated using (public.my_role() is not null) with check (public.my_role() is not null);
drop policy if exists leads_delete on public.leads;
create policy leads_delete on public.leads for delete to authenticated using (public.is_manager() or created_by = auth.uid());

revoke all on public.lead_lists, public.leads from anon, authenticated;
grant select, insert, delete on public.lead_lists, public.leads to authenticated;
grant update (name) on public.lead_lists to authenticated;
-- автора и дату создания менять нельзя
grant update (list_id, name, address, person, phone, link, goods, note, result) on public.leads to authenticated;

-- Кто занимается магазином. ОРП не видит чужие задачи, но должен видеть, что магазин уже занят.
create or replace function public.lead_tasks()
returns table (lead_id bigint, task_id bigint, title text, status text, created_at timestamptz, closed_at timestamptz, users uuid[])
language sql stable security definer set search_path = public as $$
  select t.lead_id, t.id, t.title, t.status, t.created_at, t.closed_at,
    coalesce((select array_agg(a.user_id) from public.task_assignees a where a.task_id = t.id), '{}')
  from public.tasks t
  where t.lead_id is not null and t.bin is null and public.my_role() is not null
  order by t.id desc
$$;

-- Взять магазин в задачи: себе — любой сотрудник, другому — руководитель или исполнитель
create or replace function public.take_lead(p_lead bigint, p_title text, p_type bigint, p_due date default null, p_note text default null, p_user uuid default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare l public.leads; v_user uuid := coalesce(p_user, auth.uid()); v_task bigint; v_busy text;
begin
  if public.my_role() is null then raise exception 'Нужен вход'; end if;
  if v_user <> auth.uid() and public.my_role() = 'requester' then raise exception 'Назначить другому может руководитель или исполнитель'; end if;
  if not exists (select 1 from profiles where id = v_user and active and deleted_at is null) then raise exception 'Этот сотрудник недоступен'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'Напишите название задачи'; end if;
  select * into l from leads where id = p_lead for update;
  if not found then raise exception 'Магазин не найден: возможно, его удалили'; end if;
  select '№' || t.id || coalesce(' (' || (select string_agg(p.full_name, ', ') from task_assignees a join profiles p on p.id = a.user_id where a.task_id = t.id) || ')', '')
    into v_busy from tasks t where t.lead_id = p_lead and t.bin is null and t.status not in ('done', 'not_done') limit 1;
  if v_busy is not null then raise exception 'Магазин уже в работе: задача %', v_busy; end if;
  insert into tasks (title, type_id, partner, category, description, due_date, created_by, in_queue, lead_id)
  values (left(btrim(p_title), 300), p_type, l.name, nullif(l.goods, ''),
    nullif(concat_ws(E'\n',
      nullif(btrim(coalesce(p_note, '')), ''),
      'Адрес: ' || nullif(l.address, ''), 'Контакт: ' || nullif(l.person, ''), 'Телефон: ' || nullif(l.phone, ''),
      'Ссылка: ' || nullif(l.link, ''), 'Продают: ' || nullif(l.goods, ''), 'О магазине: ' || nullif(l.note, '')), ''),
    p_due, auth.uid(), true, p_lead)
  returning id into v_task;
  insert into task_assignees (task_id, user_id, assigned_by) values (v_task, v_user, auth.uid());
  -- снова взяли магазин, который раньше отказал, — итог сбрасывается
  update leads set result = null where id = p_lead and result = 'refused';
  return v_task;
end $$;

revoke all on function public.lead_tasks(), public.take_lead(bigint, text, bigint, date, text, uuid) from public, anon;
grant execute on function public.lead_tasks(), public.take_lead(bigint, text, bigint, date, text, uuid) to authenticated;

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

-- ===== Миграция 027 (включена в полную схему) =====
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
