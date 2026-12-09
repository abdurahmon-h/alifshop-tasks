# Таск-менеджер контент-команды Alif Shop

Общая очередь заявок → руководитель назначает одного или нескольких исполнителей → задача на личной канбан-доске
(Новая → В обработке → Завершена / Не завершена с причиной). Уведомления в Telegram.

Стек: React + Vite (сайт на Netlify), Supabase (база Postgres, вход, права, живые обновления), Netlify Functions
(управление аккаунтами, Telegram).

## Роли

| | Руководитель | Исполнитель | Пользователь (ОРП) |
|---|---|---|---|
| Ставить заявку в очередь | да | да | да |
| Видеть очередь | да | да | только свои заявки |
| Назначать из очереди | да | нет | нет |
| Задача себе | да | да | нет |
| Доска команды, отчёты, люди, импорт | да | нет | нет |

Права проверяет база (RLS + триггеры), а не только интерфейс.

## Запуск (один раз)

### 1. Supabase
1. [supabase.com](https://supabase.com) → New project (регион Central EU / Frankfurt).
2. SQL Editor → New query → вставить весь `supabase/schema.sql` → Run.
3. Authentication → Sign In / Providers → Email: выключить **Allow new users to sign up** (аккаунты выдаёт руководитель).
4. Authentication → Users → Add user → Create new user: своя почта и пароль, галочка Auto Confirm User.
5. SQL Editor, сделать себя руководителем:
   ```sql
   update profiles set role = 'manager', full_name = 'Имя Фамилия' where email = 'ваша@почта';
   ```
6. Project Settings → API: скопировать Project URL, ключ `anon public` и ключ `service_role`.

### 2. Telegram
@BotFather → /newbot → получить токен и юзернейм бота.

### 3. Netlify
1. Add new site → Import an existing project → GitHub → `alifshop-tasks`. Настройки сборки подхватятся из `netlify.toml`.
2. Site configuration → Environment variables → добавить:

| Переменная | Значение |
|---|---|
| `VITE_SUPABASE_URL` | Project URL |
| `VITE_SUPABASE_ANON_KEY` | ключ anon public |
| `VITE_TELEGRAM_BOT` | юзернейм бота без @ |
| `SUPABASE_URL` | Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | ключ service_role (секрет!) |
| `TELEGRAM_BOT_TOKEN` | токен от BotFather (секрет!) |
| `TELEGRAM_WEBHOOK_SECRET` | любая длинная случайная строка из латиницы и цифр |

3. Deploys → Trigger deploy.

### 4. Первый вход
1. Войти своей почтой → «Команды и люди» → «Подключить бота».
2. Создать команду, добавить людей (почта + пароль, роль). Имена исполнителей писать так же, как в колонке
   «Ответственный» старой таблицы — тогда импорт привяжет к ним историю.
3. «Профиль» → «Подключить Telegram» (каждый сотрудник делает сам).
4. «Импорт» → загрузить CSV старой очереди.

## Разработка
```
cp .env.example .env.local   # заполнить VITE_*
npm install
npm run dev
```
Функции локально: `npx netlify dev`.

## Структура
- `supabase/schema.sql` — таблицы, права, триггеры истории; можно запускать повторно.
- `src/pages` — экраны: Board (моя доска), Queue (очередь), TeamBoard, NewRequest, MyRequests, People, Reports, Import, Profile.
- `src/components/TaskModal.jsx` — карточка задачи: поля, исполнители, товары, статус, комментарии и история.
- `netlify/functions` — admin-users, notify, telegram (вебхук), telegram-setup.
