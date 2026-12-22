-- 011 (разово, только в проде, не в schema.sql): открыть темы тем, у кого Telegram уже подключён,
-- и разослать уведомление о новом задании остальным.
insert into public.notifications (user_id, kind, text)
select id, 'quest', 'Подключите Telegram-бота в Профиле, и откроются 4 темы оформления: «Космос», «Океан», «Горы» и «Северное сияние».'
from public.profiles where active and deleted_at is null and telegram_chat_id is null;
update public.profiles set skins = array(select distinct unnest(skins || array['space','ocean','mountains','aurora']))
where telegram_chat_id is not null and active and deleted_at is null and not (skins @> array['space','ocean','mountains','aurora']);
