-- 012 (разово, только в проде): у кого Telegram уже подключён — отметить задание выполненным (без повторного уведомления)
alter table public.profiles disable trigger notif_reward;
update public.profiles set quests = quests || array['telegram'] where telegram_chat_id is not null and not ('telegram' = any(quests));
alter table public.profiles enable trigger notif_reward;
