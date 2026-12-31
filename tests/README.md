# Автотест

Сквозной тест всех ролей (руководитель, исполнители, ОРП) и мобильной версии на **локальной** копии Supabase. Боевую базу не трогает.

1. `npx supabase start -x studio,imgproxy,mailpit,edge-runtime,logflare,vector,supavisor,storage-api,postgres-meta` (нужен Docker).
2. `psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -f supabase/schema.sql`
3. Создать тестовых пользователей `boss@test.local` (manager), `exec1@test.local`, `exec2@test.local` (executor), `orp@test.local` (requester) с паролем `Test12345!` — например, через `supabase.auth.admin.createUser` с локальным service-ключом, затем выставить роли в `profiles`.
4. Собрать сайт с локальными ключами (`VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=<локальный publishable> npm run build`) и раздать `dist` вместе с функциями из `netlify/functions` на порту 8888.
5. `node tests/e2e.cjs` — тест очищает таблицу задач локальной базы и проходит 32 сценария. Скриншоты кладёт в `/tmp/e2e-shots`.
6. `node tests/notes.cjs` — личные заметки: права в базе, окно заметки, привязка к задаче, телефон. Запускать отдельно от `e2e.cjs`: оба теста очищают задачи локальной базы.
7. `node tests/requests.cjs` — задача коллеге как запрос: права, сайт, кнопки бота. Telegram заменяет заглушка внутри теста, поэтому сервер на 8888 запускать с `TELEGRAM_API_BASE=http://127.0.0.1:8899 TELEGRAM_BOT_TOKEN=test TELEGRAM_WEBHOOK_SECRET=test-secret`. Тоже отдельно от остальных.
8. `node tests/bot-panel.cjs` — раздел «Бот заявок»: доступ, сайт, события от бота, кнопки в Telegram. Бот заявок и Telegram заменяют заглушки внутри теста (порты 8898 и 8899), поэтому сервер на 8888 запускать с `BOT_PANEL_URL=http://127.0.0.1:8898/exec BOT_PANEL_KEY=test-bot-key TELEGRAM_API_BASE=http://127.0.0.1:8899 TELEGRAM_BOT_TOKEN=test TELEGRAM_WEBHOOK_SECRET=test-secret`. Снимки раздела во всех темах — в `/tmp/e2e-shots/bot-skins`.
9. `node tests/leads.cjs` — раздел «Будущие партнёры»: права, вставка таблицы, «Взять в задачи», итог переговоров, телефон. Очищает задачи локальной базы, запускать отдельно от остальных.
10. `node tests/reminders.cjs` — таймеры и напоминания (магазины, кейсы), отправка в Telegram, «задача, которую вы поставили, выполнена». Сервер на 8888 запускать с теми же `TELEGRAM_*`, что для `requests.cjs`. Очищает задачи локальной базы.
11. `node tests/claude.cjs` — подключение Claude: страница «Разрешить», токены, отключение, все действия с задачами, напоминание себе на сайте. Сервер на 8888 запускать через `npx wrangler pages dev dist --port 8888` с теми же `TELEGRAM_*`, что для `requests.cjs`. Без входа в Cloudflare `wrangler pages dev` не запустится из-за раздела `[ai]` в `wrangler.toml`: запускайте в копии папки без него. Очищает задачи локальной базы.
12. `node tests/notifications.cjs` — колокольчик (только непрочитанные) и раздел «Уведомления». Очищает задачи и уведомления локальной базы.
13. `node tests/my-tasks.cjs` — «мои задачи» в боте: только свои, взять, завершить, новая задача текстом и голосом. Сервер на 8888 не нужен, нужны ключи локальной базы `SUPABASE_SERVICE_ROLE_KEY` и `SUPABASE_ANON_KEY`. Очищает задачи локальной базы.
14. `node tests/partners.cjs` — выпадающий список партнёров в карточке, «Новой задаче» и «Задаче агенту». Очищает задачи локальной базы, запускать отдельно от остальных.
