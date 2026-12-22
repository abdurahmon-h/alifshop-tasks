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
