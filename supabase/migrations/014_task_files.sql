-- 014: файлы задачи (Excel, Word, PDF, картинки, текст). Сами файлы — в Supabase Storage,
-- приватный бакет task-files, путь <id задачи>/<uuid>-<имя>. Видят те, кто видит задачу.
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
