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
