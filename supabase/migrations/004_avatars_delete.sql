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

-- порядок товаров в таблице (как вставили из Excel или админки)
alter table public.task_products add column if not exists sort integer;
update public.task_products set sort = id where sort is null;
