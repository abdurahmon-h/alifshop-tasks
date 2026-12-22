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
