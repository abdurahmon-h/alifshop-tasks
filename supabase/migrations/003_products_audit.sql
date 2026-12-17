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
