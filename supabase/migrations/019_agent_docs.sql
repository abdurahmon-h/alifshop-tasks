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

notify pgrst, 'reload schema';
