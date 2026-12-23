-- 013: общие рабочие Telegram-аккаунты (например, Content AI), которые нельзя привязывать к сотрудникам.
-- Заполняется вручную в SQL-редакторе. Читает только сервер (service role), политик нет.
create table if not exists public.telegram_blocked (
  chat_id bigint primary key,
  note text,
  created_at timestamptz not null default now()
);
alter table public.telegram_blocked enable row level security;
