// Автотест ассистента в боте: доступ, голос, задачи, подтверждение, встречи, личные напоминания.
// Нужна только локальная база (шаги 1–3 из README) и ключи в SUPABASE_SERVICE_ROLE_KEY и SUPABASE_ANON_KEY.
// Telegram, модель и распознавание голоса заменяют заглушки внутри теста. Очищает задачи локальной базы.
// WORKER=http://127.0.0.1:8788 — проверять сайт, запущенный через wrangler, а не функции напрямую.
const { execFileSync } = require('child_process')
const http = require('http')
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!/127\.0\.0\.1|localhost/.test(DB)) throw new Error('Только локальная база')
Object.assign(process.env, { SUPABASE_URL: 'http://127.0.0.1:54321', TELEGRAM_API_BASE: 'http://127.0.0.1:8899', TELEGRAM_BOT_TOKEN: 'test', TELEGRAM_WEBHOOK_SECRET: 'test-secret', ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: 'http://127.0.0.1:8897' })
const sql = (q) => execFileSync('psql', [DB, '-qtAc', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
const expect = (c, m) => { if (!c) throw new Error(m) }
let failed = 0
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { failed++; console.log('FAIL', name, '—', e.message) } }
const body = (q) => new Promise((r) => { let b = ''; q.on('data', (c) => (b += c)).on('end', () => r(b)) })

;(async () => {
  const tg = [], asked = []
  let script = [] // очередь ответов модели: [{ tool, input }] или строка
  const fakeTg = http.createServer(async (q, r) => {
    const b = await body(q), method = q.url.split('/').pop()
    if (q.url.startsWith('/file/')) return r.end('голос')
    tg.push({ method, ...JSON.parse(b || '{}') })
    r.setHeader('content-type', 'application/json')
    r.end(JSON.stringify({ ok: true, result: method === 'getFile' ? { file_path: 'voice/1.oga' } : {} }))
  }).listen(8899)
  const fakeAi = http.createServer(async (q, r) => {
    asked.push(JSON.parse(await body(q)))
    const next = script.shift() ?? 'Готово.'
    const calls = Array.isArray(next)
    r.setHeader('content-type', 'application/json')
    r.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: next.stop || (calls ? 'tool_use' : 'end_turn'), usage: { input_tokens: 1, output_tokens: 1 },
      content: calls ? next.map((c, i) => ({ type: 'tool_use', id: `toolu_${asked.length}_${i}`, name: c.tool, input: c.input })) : [{ type: 'text', text: next }] }))
  }).listen(8897)
  let heard = 'Поставь мне задачу'
  const ai = { run: async (_m, p) => { expect(Buffer.from(p.audio, 'base64').toString() === 'голос', 'звук повреждён'); return { text: heard } } }
  const { onRequest } = await import('../functions/api/[fn].js')
  const call = async (fn, payload) => {
    const init = { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'test-secret' }, body: JSON.stringify(payload) }
    const res = process.env.WORKER ? await fetch(`${process.env.WORKER}/api/${fn}`, init) : await onRequest({ request: new Request(`https://site.test/api/${fn}`, init), params: { fn }, env: { AI: ai } })
    expect(res.status === 200, `${fn}: ${res.status} ${await res.clone().text()}`)
  }
  let upd = 1000
  const say = async (chat, m, answers = [], id = ++upd) => { script = answers; tg.length = 0; asked.length = 0; await call('telegram', { update_id: id, message: { chat: { id: chat, type: 'private' }, ...(typeof m === 'string' ? { text: m } : m) } }) }
  const press = async (chat, data) => { tg.length = 0; await call('telegram', { update_id: ++upd, callback_query: { id: '1', from: { id: chat }, data, message: { chat: { id: chat }, message_id: 5, text: 'карточка' } } }) }
  const texts = (chat) => tg.filter((x) => x.method === 'sendMessage' && (!chat || x.chat_id === chat)).map((x) => x.text)
  const result = () => JSON.stringify(asked.at(-1).messages.at(-1).content)

  sql('truncate public.tasks, public.notifications, public.reminders, public.assistant_messages, public.assistant_drafts, public.assistant_access restart identity cascade')
  const people = sql("select email||'='||id from profiles where active and deleted_at is null order by created_at, id").split('\n').map((l) => l.split('='))
  const id = Object.fromEntries(people), no = (e) => people.findIndex((p) => p[0] === e) + 1
  const BOSS = 'boss@test.local', EX = 'exec1@test.local'
  sql(`update profiles set telegram_chat_id = case email when '${BOSS}' then 1 when '${EX}' then 2 else null end where email like '%@test.local'`)
  const tomorrow = new Date(Date.now() + 864e5 + 5 * 36e5).toISOString().slice(0, 10)

  await step('Без доступа ассистент молчит', async () => {
    await say(1, 'создай задачу')
    expect(!asked.length && /бот уведомлений/.test(texts()[0]), 'модель вызвана без доступа')
  })
  sql(`insert into assistant_access(user_id) values('${id[BOSS]}'),('${id[EX]}')`)

  await step('Голосовое → задача себе сразу', async () => {
    if (process.env.WORKER) { await say(1, 'Поставь мне задачу', [[{ tool: 'create_task', input: { title: 'Проверить баннеры', type: 'Виджеты и баннеры', to: [no(BOSS)], due_date: tomorrow } }], 'Создал.']) }
    else {
      await say(1, { voice: { file_id: 'v', duration: 5 } }, [[{ tool: 'create_task', input: { title: 'Проверить баннеры', type: 'Виджеты и баннеры', to: [no(BOSS)], due_date: tomorrow } }], 'Создал.'])
      expect(texts()[0] === `🎙 ${heard}`, 'нет расшифровки')
    }
    expect(sql("select title||'|'||created_by||'|'||in_queue||'|'||(select user_id from task_assignees where task_id=t.id) from tasks t") === `Проверить баннеры|${id[BOSS]}|false|${id[BOSS]}`, sql('select * from tasks'))
    expect(sql("select actor_id from task_history where action='created'") === id[BOSS], 'в истории не тот автор')
    expect(tg.some((x) => x.reply_markup?.inline_keyboard?.[0]?.[0]?.url?.endsWith('#task/1')), 'нет ссылки')
  })
  await step('Повтор того же сообщения не создаёт вторую задачу', async () => {
    await say(1, 'ещё раз', [[{ tool: 'create_task', input: { title: 'Дубль', type: 'Другое', to: [no(BOSS)] } }]], upd)
    expect(sql('select count(*) from tasks') === '1' && !asked.length, 'выполнено дважды')
  })
  await step('Задача коллеге ждёт кнопки, двойное нажатие безопасно', async () => {
    await say(1, 'поручи коллеге', [[{ tool: 'create_task', input: { title: 'Фото JYSK', type: 'Фото и видео', partner: 'JYSK', to: [no(EX)], priority: 'high' } }], 'Проверьте и подтвердите.'])
    expect(sql('select count(*) from tasks') === '1', 'создана без подтверждения')
    const card = tg.find((x) => /Новая задача: Фото JYSK/.test(x.text || ''))
    const yes = card.reply_markup.inline_keyboard[0][0].callback_data
    await press(2, yes)
    expect(sql('select count(*) from tasks') === '1', 'подтвердил посторонний')
    await press(1, yes)
    expect(sql("select title||'|'||priority||'|'||(select user_id from task_assignees where task_id=t.id) from tasks t where id=2") === `Фото JYSK|high|${id[EX]}`, 'не создана')
    expect(texts(2).some((x) => /Вам назначена задача/.test(x)), 'коллега не узнал')
    await press(1, yes)
    expect(sql('select count(*) from tasks') === '2', 'создана дважды')
  })
  await step('Отмена карточки', async () => {
    await say(1, 'в очередь', [[{ tool: 'create_task', input: { title: 'Лишняя', type: 'Другое', to: [] } }], 'Подтвердите.'])
    const card = tg.find((x) => /Лишняя/.test(x.text || '')).reply_markup.inline_keyboard[0]
    await press(1, card[1].callback_data)
    await press(1, card[0].callback_data)
    expect(sql('select count(*) from tasks') === '2', 'отменённая создана')
  })
  await step('Поиск и память разговора', async () => {
    await say(1, 'что у коллеги', [[{ tool: 'find_tasks', input: { assignee: no(EX), query: 'jysk, (%' } }], 'Одна задача: №2.'])
    expect(/Фото JYSK/.test(result()) && !/Проверить баннеры/.test(result()), result())
    await say(1, 'а мои просроченные?', [[{ tool: 'find_tasks', input: { status: 'overdue' } }], 'Нет.'])
    expect(/"tasks\\":\[\]/.test(result().replace(/\\\\/g, '\\')), result())
    expect(asked[0].messages.some((m) => m.content === 'что у коллеги'), 'не помнит прошлое сообщение')
  })
  await step('Своя задача меняется сразу, общая — после кнопки', async () => {
    await say(1, 'закрой', [[{ tool: 'update_task', input: { task_id: 1, status: 'done' } }, { tool: 'update_task', input: { task_id: 2, due_date: tomorrow, comment: 'Срочно' } }], 'Готово, вторую подтвердите.'])
    expect(sql('select status from tasks where id=1') === 'done' && sql('select due_date is null from tasks where id=2') === 't', 'не то изменилось')
    await press(1, tg.find((x) => /Изменить задачу №2/.test(x.text || '')).reply_markup.inline_keyboard[0][0].callback_data)
    expect(sql('select due_date from tasks where id=2') === tomorrow && sql('select body from task_comments where task_id=2') === 'Срочно', 'не изменилась')
  })
  await step('Ошибки ввода возвращаются модели, а не человеку', async () => {
    await say(1, 'x', [[{ tool: 'set_reminder', input: { text: 'a', at: '2020-01-01T10:00' } }, { tool: 'create_task', input: { title: 'a', type: 'Другое', to: [999] } }, { tool: 'update_task', input: { task_id: 2, status: 'not_done' } }, { tool: 'constructor', input: {} }], 'Уточните.'])
    expect((result().match(/"is_error":true/g) || []).length === 4, result())
  })
  await step('Встреча: календарь, задача, напоминание', async () => {
    await say(1, 'встреча', [[{ tool: 'create_meeting', input: { title: 'План & итоги', start: `${tomorrow}T15:00`, guests: [no(EX)], emails: ['guest@example.com'] } }], 'Подтвердите.'])
    const u = new URL(tg.flatMap((x) => x.reply_markup?.inline_keyboard?.flat() || []).find((b) => /calendar\.google/.test(b.url || '')).url)
    expect(u.searchParams.get('text') === 'План & итоги' && u.searchParams.get('add') === `${EX},guest@example.com`, u.href)
    expect(u.searchParams.get('dates') === `${tomorrow.replace(/-/g, '')}T100000Z/${tomorrow.replace(/-/g, '')}T103000Z`, 'время: ' + u.searchParams.get('dates'))
    expect(sql(`select at = '${tomorrow}T09:45Z' from reminders`) === 't', 'напоминание')
    await press(1, tg.find((x) => /Встреча в таск-менеджере/.test(x.text || '')).reply_markup.inline_keyboard[0][0].callback_data)
    expect(sql("select t.title||'|'||y.name||'|'||(select count(*) from task_assignees where task_id=t.id) from tasks t join task_types y on y.id=t.type_id where t.id=3") === '15:00 План & итоги|Встреча|2', 'задача встречи')
  })
  await step('Личное напоминание: видит только владелец, приходит в Telegram', async () => {
    await say(2, 'напомни', [[{ tool: 'set_reminder', input: { text: 'Позвонить маме', at: `${tomorrow}T09:00` } }], 'Напомню.'])
    const as = (u, q) => sql(`begin; set local role authenticated; select set_config('request.jwt.claims','{"sub":"${u}","role":"authenticated"}',true); ${q}; commit`).split('\n').slice(1).join('')
    expect(as(id[EX], "select count(*) from reminders where text='Позвонить маме'") === '1' && as(id[BOSS], "select count(*) from reminders where text='Позвонить маме'") === '0', 'видно руководителю')
    let denied = false
    try { as(id[BOSS], `insert into reminders(kind,user_id,text,at) values('remind','${id[EX]}','x',now())`) } catch { denied = true }
    expect(denied, 'чужое личное напоминание')
    sql("update reminders set at=now() where text='Позвонить маме'"); sql('select fire_reminders()')
    tg.length = 0
    await call('reminders', {})
    expect(texts(2).some((x) => /Напоминание/.test(x) && /Позвонить маме/.test(x)), 'не пришло')
  })
  await step('Отказ модели и прерванный ответ ничего не выполняют', async () => {
    const bad = [{ tool: 'set_reminder', input: { text: 'z', at: `${tomorrow}T09:00` } }]; bad.stop = 'max_tokens'
    await say(1, 'x', [bad])
    expect(sql("select count(*) from reminders where text='z'") === '0' && /Не получилось/.test(texts().at(-1)), texts().join())
  })
  await step('Команды бота работают как раньше, лишних входов не остаётся', async () => {
    await say(2, '/stop')
    expect(!asked.length && /отключены/.test(texts()[0]) && sql(`select telegram_chat_id is null from profiles where id='${id[EX]}'`) === 't', '/stop')
    expect(sql(`select count(*) from auth.sessions where user_id='${id[BOSS]}'`) === '0', 'сессии копятся')
  })
  fakeTg.close(); fakeAi.close()
  console.log(failed ? `\nОшибок: ${failed}` : '\nВсё прошло')
  process.exit(failed ? 1 : 0)
})()
