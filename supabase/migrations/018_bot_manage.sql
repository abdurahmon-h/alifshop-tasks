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

notify pgrst, 'reload schema';
