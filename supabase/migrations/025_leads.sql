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
