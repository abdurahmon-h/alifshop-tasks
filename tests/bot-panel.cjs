// Автотест раздела «Бот заявок»: доступ, сайт, события от бота, кнопки в Telegram.
// Бот заявок и Telegram заменяют заглушки в этом файле: настоящим партнёрам ничего не уходит.
// Сервер на 8888 запускать с BOT_PANEL_URL=http://127.0.0.1:8898/exec BOT_PANEL_KEY=test-bot-key
// TELEGRAM_API_BASE=http://127.0.0.1:8899 TELEGRAM_BOT_TOKEN=test TELEGRAM_WEBHOOK_SECRET=test-secret.
const { chromium } = require('playwright')
const { execFileSync } = require('child_process')
const http = require('http')
const fs = require('fs')
const BASE = process.env.BASE || 'http://localhost:8888/'
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const SHOTS = process.env.SHOTS || '/tmp/e2e-shots'
const KEY = 'test-bot-key'
const SB = (process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321') + '/'
const ANON = process.env.VITE_SUPABASE_ANON_KEY || ''
fs.mkdirSync(SHOTS, { recursive: true })
const sql = (q) => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-qtAc', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
let failed = 0
const issues = []
const expect = (c, m) => { if (!c) throw new Error(m) }
const step = async (name, fn) => {
  try { await fn(); console.log('OK  ', name) } catch (e) { failed++; console.log('FAIL', name, '—', e.message.split('\n').slice(0, 3).join(' | ')) }
}
const until = async (fn, what) => {
  for (let i = 0; i < 80; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)) }
  throw new Error('не дождались: ' + what)
}
const as = (uid, q) => {
  try {
    return sql(`begin; set local role authenticated; do $x$ begin perform set_config('request.jwt.claims','{"sub":"${uid}","role":"authenticated"}',true); end $x$; ${q}; commit`)
  } catch (e) { return 'ERR ' + e.stderr.toString() }
}

// ---- заглушка Telegram ----
const tgLog = []
http.createServer((req, res) => {
  let b = ''
  req.on('data', (c) => (b += c)).on('end', () => {
    tgLog.push({ method: req.url.split('/').pop(), ...JSON.parse(b || '{}') })
    res.setHeader('content-type', 'application/json')
    res.end('{"ok":true,"result":{"message_id":1}}')
  })
}).listen(8899)

// ---- заглушка бота заявок (Apps Script): отвечает 302, данные на втором адресе ----
const now = (m) => { const d = new Date(Date.now() + 5 * 3600e3 - m * 60e3); const p = (x) => String(x).padStart(2, '0'); return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` }
let bot
const resetBot = () => {
  bot = {
    calls: [], down: false, tgFail: false, oldBot: false,
    texts: [{ key: 'welcome', title: 'Приветствие', hint: 'после /start', text: 'Здравствуйте! Я бот Alif Shop.' }, { key: 'hours', title: 'Часы работы', text: 'Отвечаем Пн–Сб 9–18' }],
    partners: [
      { id: 'p1', name: 'test shop', username: 'testshop', contact: '+992 900 00 00 00', connectedAt: now(60 * 24 * 30), lastMessageAt: now(90), tasks: 3, openTasks: 1, chatId: 777, secret: 'x' },
      { id: 'p2', name: '<i>Bunafsha</i>', username: '@bunafsha', connectedAt: now(60 * 24 * 400), lastMessageAt: now(140), tasks: 12, openTasks: 1 },
    ],
    questions: [
      { id: 'q12', taskNo: '69', partner: 'Bunafsha', title: 'Создавать карточку б/у ноутбука MSI Crosshair 18?', note: 'В подписи партнёра: «Б/у идеальное».', options: [{ label: 'Нет, пропустить', sub: 'Напишем партнёру, что б/у не заводим' }, { label: 'Да, создать', sub: 'Обычная карточка' }], rec: 0, status: 'open', createdAt: now(140), answer: '', by: '', answeredAt: '', pickedAt: '' },
      { id: 'q13', taskNo: '69', partner: 'Bunafsha', title: 'Удалить 2 фото со значком?', note: '', options: [], rec: null, status: 'open', createdAt: now(30), answer: '', by: '', answeredAt: '', pickedAt: '' },
      { id: 'q10', taskNo: '61', partner: 'test shop', title: 'Старый вопрос', note: '', options: [], rec: null, status: 'answered', createdAt: now(3000), answer: 'Да', by: 'Test Manager', answeredAt: now(2900), pickedAt: now(2890) },
    ],
    messages: [
      { row: 45, messageId: '1234', partner: 'test shop', author: '@name', text: 'Когда будут готовы карточки?\n<b>не жирный</b>', botReply: 'Передал вопрос команде.', status: 'new', createdAt: now(90), answer: '', by: '', answeredAt: '' },
    ],
    tasks: [
      { no: '69', partner: 'Bunafsha', type: 'Создать карточки', status: 'В работе', description: '13 товаров', materials: 50, folder: 'https://drive.google.com/x', createdAt: now(200), updatedAt: now(140), result: '' },
      { no: '70', partner: 'test shop', type: 'Создать карточки', status: 'Новая', description: 'Новая заявка', materials: 2, folder: '', createdAt: now(20), updatedAt: now(20), result: '' },
      { no: '50', partner: 'test shop', type: 'Другое', status: 'Готово', description: 'Старая', materials: 1, folder: '', createdAt: now(9000), updatedAt: now(8000), result: 'SKU отправлен' },
    ],
  }
}
resetBot()
const handle = (b) => {
  if (b.key !== KEY) return { ok: false, error: 'bad key' }
  if (bot.down) return { ok: false, error: 'Сбой' }
  bot.calls.push(b)
  const q = bot.questions.find((x) => x.id === b.id)
  const m = bot.messages.find((x) => x.row === b.row && x.messageId === b.messageId)
  const t = bot.tasks.find((x) => x.no === b.no)
  const done = { ok: true, result: { done: true } }
  const already = (who) => ({ ok: true, result: { done: false, reason: 'already', message: `Уже ответил ${who}` } })
  switch (b.op) {
    case 'panel': return { ok: true, result: { questions: bot.questions, messages: bot.messages, tasks: bot.tasks } }
    case 'answerQuestion':
      if (!q) return { ok: true, result: { done: false, reason: 'not_found', message: 'Вопрос не найден' } }
      if (q.status !== 'open') return already(q.by)
      Object.assign(q, { status: 'answered', answer: b.option !== undefined ? q.options[b.option].label : b.text, by: b.by, answeredAt: now(0) })
      return done
    case 'answerPartner':
      if (m.status !== 'new') return already(m.by)
      if (bot.tgFail) return { ok: true, result: { done: false, reason: 'telegram', message: 'Партнёр не получил сообщение: Telegram не ответил' } }
      Object.assign(m, { status: 'answered', answer: b.text, by: b.by, answeredAt: now(0) })
      return done
    case 'closeMessage': Object.assign(m, { status: 'closed', by: b.by, answeredAt: now(0) }); return done
    case 'messageToTask': Object.assign(m, { status: 'task', by: b.by, answeredAt: now(0) }); return done
    case 'takeTask': if (t.status !== 'Новая') return already(''); t.status = 'В работе'; return done
    case 'closeTask': t.status = 'Закрыта'; return done
    case 'task': return bot.oldBot ? { ok: false, error: 'unknown op' } : { ok: true, result: { task: { author: '@bunafsha', items: [{ name: 'MSI Crosshair 18', sku: 'MSI-18', status: 'добавлен', extra: 'x' }], log: [{ at: now(150), text: 'Взята в работу', by: 'Ivan Executor' }] } } }
    case 'renamePartner': { const p = bot.partners.find((x) => x.id === b.id); if (!p) return { ok: true, result: { done: false, reason: 'not_found', message: 'Партнёр не найден' } }; p.name = b.name; return done }
    case 'disconnectPartner': { const i = bot.partners.findIndex((x) => x.id === b.id); if (i < 0) return { ok: true, result: { done: false, reason: 'not_found', message: 'Партнёр не найден' } }; bot.lastOff = b.mode; if (b.mode !== 'unblock') bot.partners.splice(i, 1); return done }
    case 'sendToPartner': if (bot.oldBot) return { ok: false, error: 'unknown op' }; bot.sentTo = { id: b.id, text: b.text }; return done
    case 'broadcast': bot.broadcast = { ids: b.ids, text: b.text }; return { ok: true, result: { done: true, sent: b.ids.length, failed: 0 } }
    case 'partnerHistory': return { ok: true, result: { messages: [{ at: now(100), from: 'partner', text: 'Здравствуйте, <b>есть</b> заявка' }, { at: now(99), from: 'bot', text: 'Принял' }, { at: now(50), from: 'staff', text: 'Готовим', by: 'Test Manager' }] } }
    case 'texts': return { ok: true, result: { texts: bot.texts } }
    case 'setText': { const x = bot.texts.find((t) => t.key === b.textKey); if (!x) return { ok: true, result: { done: false, reason: 'not_found', message: 'Нет такого текста' } }; x.text = b.text; return done }
    case 'health': return { ok: true, result: { ok: true, version: 'v42', lastCheckAt: now(3), lastMessageAt: now(90), queue: 0, errors: [{ at: now(600), text: 'Gemini: превышен лимит' }] } }
    case 'setTaskStatus': if (!t) return { ok: true, result: { done: false, reason: 'not_found', message: 'Нет заявки' } }; if (b.status) t.status = b.status; bot.lastComment = b.comment || null; return done
    case 'partners': return bot.oldBot ? { ok: false, error: 'unknown op' } : { ok: true, result: { partners: bot.partners } }
    case 'askAgent': return bot.oldBot ? { ok: false, error: 'unknown op' } : { ok: true, result: { answer: `Агент: «${b.text}» — сообщение ${b.row || '-'}:${b.messageId || '-'}, вопрос ${b.questionId || '-'}` } }
  }
  return { ok: false, error: 'unknown op' }
}
http.createServer((req, res) => {
  let b = ''
  req.on('data', (c) => (b += c)).on('end', () => {
    if (req.url.startsWith('/exec')) {
      // как Apps Script: результат лежит по другому адресу, POST превращается в GET
      const id = Math.random().toString(36).slice(2)
      pending.set(id, JSON.parse(b || '{}'))
      res.writeHead(302, { location: `/echo?id=${id}` })
      return res.end()
    }
    const body = pending.get(new URL(req.url, 'http://x').searchParams.get('id'))
    const out = handle(body || {})
    setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out)) }, 300)
  })
}).listen(8898)
const pending = new Map()

const api = async (token, body, headers = {}) => {
  const r = await fetch(BASE + 'api/bot-panel', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify(body) })
  return { status: r.status, body: await r.json().catch(() => ({})), raw: r }
}
async function login(browser, email, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => issues.push(`[${email}] ${e.message}`))
  await page.goto(BASE)
  await page.fill('input[type=email]', email)
  await page.fill('input[type=password]', 'Test12345!')
  await page.click('button:has-text("Войти")')
  await page.waitForSelector('.layout')
  return page
}
const tokenOf = (page) => page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /auth-token/.test(x)); return JSON.parse(localStorage[k]).access_token })
const shot = async (p, n) => (await p.waitForTimeout(350), p.screenshot({ path: `${SHOTS}/${n}.png` }))
const press = async (chat, data, keyboard) => {
  tgLog.length = 0
  const r = await fetch(BASE + 'api/telegram', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'test-secret' },
    body: JSON.stringify({ callback_query: { id: 'c1', data, from: { id: chat }, message: { message_id: 7, chat: { id: chat }, reply_markup: keyboard } } }) })
  return r.status
}

;(async () => {
  const rows = Object.fromEntries(sql("select email||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const [boss, ex1, ex2, orp] = ['boss', 'exec1', 'exec2', 'orp'].map((x) => rows[`${x}@test.local`])
  sql(`delete from bot_access; delete from notifications where kind='bot'; update profiles set telegram_chat_id=null; update profiles set telegram_chat_id=201 where id='${ex1}'; update profiles set telegram_chat_id=202 where id='${ex2}'; update profiles set telegram_chat_id=203 where id='${boss}'`)
  const browser = await chromium.launch()
  const m = await login(browser, 'boss@test.local')
  const a = await login(browser, 'exec1@test.local')
  const tBoss = await tokenOf(m), tEx1 = await tokenOf(a)

  await step('Без отметки раздела нет ни у одной роли, функция отвечает 403', async () => {
    for (const p of [m, a]) expect(!(await p.locator('.nav a[href="#bot"]').count()), 'пункт меню виден без доступа')
    expect((await api(tBoss, { op: 'panel' })).status === 403, 'руководителю без отметки открыто')
    expect((await api(tEx1, { op: 'panel' })).status === 403, 'исполнителю без отметки открыто')
    expect((await api(null, { op: 'panel' })).status === 401, 'без входа не 401')
  })

  await step('База: исполнитель не выдаёт доступ себе, руководитель выдаёт', async () => {
    expect(/row-level security/.test(as(ex1, `insert into bot_access(user_id, level) values ('${ex1}','answer')`)), 'исполнитель выдал себе доступ')
    expect(as(ex1, `select count(*) from bot_access`) === '0', 'исполнитель видит чужие строки')
    expect(!/ERR/.test(as(boss, `insert into bot_access(user_id, level) values ('${ex2}','view')`)), 'руководитель не смог выдать')
    expect(as(ex2, `select level from bot_access`) === 'view', 'сотрудник не видит свою строку')
    sql('delete from bot_access')
  })

  await step('Руководитель выдаёт доступ в «Команда и настройки» общей кнопкой «Сохранить»', async () => {
    await m.goto(BASE + '#people')
    await m.waitForSelector('select.bot-sel')
    const rowOf = (name) => m.locator('tr', { hasText: name })
    await rowOf('exec1@test.local').locator('select.bot-sel').selectOption('answer')
    await rowOf('boss@test.local').locator('select.bot-sel').selectOption('answer')
    await rowOf('exec2@test.local').locator('select.bot-sel').selectOption('view')
    expect(sql('select count(*) from bot_access') === '0', 'сохранилось без кнопки')
    await m.click('.save-bar .btn.primary')
    await until(() => sql('select count(*) from bot_access') === '3', 'доступ записан')
    expect(sql(`select level from bot_access where user_id='${ex2}'`) === 'view', 'уровень не тот')
    await m.waitForSelector('.nav a[href="#bot"]')
  })

  await step('Раздел: вопросы сверху самые давние, текст партнёра без HTML, счётчик в меню', async () => {
    await a.reload(); await a.waitForSelector('.nav a[href="#bot"]')
    await a.click('.nav a[href="#bot"]')
    await a.waitForSelector('.bot-card')
    const titles = await a.locator('.bot-card .bot-title, .bot-card .bot-text').allInnerTexts()
    expect(titles[0].startsWith('Создавать карточку'), 'первым не самый давний: ' + titles[0])
    expect(await a.locator('.bot-text', { hasText: '<b>не жирный</b>' }).count() === 1, 'HTML партнёра не показан как текст')
    expect(await a.locator('.bot-opt.rec', { hasText: 'советуем' }).count() === 1, 'нет пометки «советуем»')
    expect((await a.locator('.nav a[href="#bot"] .badge').innerText()) === '3', 'счётчик в меню не 3')
    await shot(a, 'bot-questions')
  })

  await step('Обновление страницы на #bot оставляет в разделе', async () => {
    await a.reload()
    await a.waitForSelector('.bot-card')
    expect(a.url().endsWith('#bot'), 'перебросило: ' + a.url())
  })

  await step('Уровень «смотрит»: кнопок нет, любое действие 403', async () => {
    const b = await login(browser, 'exec2@test.local')
    await b.goto(BASE + '#bot'); await b.waitForSelector('.bot-card')
    expect(!(await b.locator('.bot-reply').count()), 'есть поле ответа')
    expect(await b.locator('.bot-opt:enabled').count() === 0, 'варианты нажимаются')
    const t = await tokenOf(b)
    expect((await api(t, { op: 'panel' })).status === 200, 'чтение не работает')
    for (const op of ['answerQuestion', 'answerPartner', 'closeMessage', 'messageToTask', 'takeTask', 'closeTask'])
      expect((await api(t, { op, id: 'q12', option: 0, row: 45, messageId: '1234', text: 'x', no: '70' })).status === 403, op + ' не 403')
    await b.context().close()
  })

  await step('Ответ вариантом записывается один раз, имя ставит сервер, второй видит «уже ответил»', async () => {
    bot.calls.length = 0
    await a.locator('.bot-card', { hasText: 'Создавать карточку' }).locator('.bot-opt', { hasText: 'Нет, пропустить' }).click()
    await until(async () => !(await a.locator('.bot-card', { hasText: 'Создавать карточку' }).count()), 'карточка ушла')
    const c = bot.calls.filter((x) => x.op === 'answerQuestion')
    expect(c.length === 1 && c[0].option === 0 && c[0].by === 'Ivan Executor', JSON.stringify(c))
    const spoof = await api(tBoss, { op: 'answerQuestion', id: 'q12', option: 1, by: 'Кто-то другой' })
    expect(spoof.body.done === false && /Уже ответил Ivan Executor/.test(spoof.body.message), JSON.stringify(spoof.body))
    expect(bot.calls.at(-1).by === 'Test Manager', 'by из браузера не заменён')
    await a.click('.views button:has-text("История")')
    await a.waitForSelector('.bot-hist-row:has-text("Создавать карточку")')
    expect(await a.locator('.bot-hist-row', { hasText: 'Старый вопрос' }).locator('text=Обработка приняла').count() === 1, 'нет «Обработка приняла»')
    await a.click('.views button:has-text("Вопросы")')
  })

  await step('Ответ своими словами; лишние поля и неизвестные действия не уходят боту', async () => {
    bot.calls.length = 0
    const r = await api(tEx1, { op: 'answerQuestion', id: 'q13', text: 'Да, удали', key: 'x', extra: 1 })
    expect(r.body.done === true, JSON.stringify(r.body))
    expect(JSON.stringify(Object.keys(bot.calls[0]).sort()) === JSON.stringify(['by', 'id', 'key', 'op', 'text']), 'ушли лишние поля: ' + Object.keys(bot.calls[0]))
    expect((await api(tEx1, { op: 'deleteAll' })).status === 400, 'неизвестное действие прошло')
    expect((await api(tEx1, { op: 'answerPartner', row: 45, messageId: '1234', text: 'x'.repeat(3501) })).status === 400, 'длинный текст прошёл')
  })

  await step('Дата у карточек; «Спросить агента»: ответ видит только спросивший, можно вставить в ответ', async () => {
    await a.click('.nav a[href="#bot"]'); await a.waitForSelector('.bot-card:has-text("Когда будут готовы")')
    const card = a.locator('.bot-card', { hasText: 'Когда будут готовы' })
    expect(/сегодня, \d\d:\d\d · ждёт/.test(await card.locator('.bot-when').innerText()), 'нет даты: ' + (await card.locator('.bot-when').innerText()))
    bot.oldBot = true
    await card.locator('button:has-text("Спросить агента")').click()
    await card.locator('.bot-agent textarea').fill('Что ответить?')
    await card.locator('.bot-agent button:has-text("Спросить")').click()
    await card.locator('.bot-agent-err:has-text("ещё не подключён")').waitFor()
    bot.oldBot = false; bot.calls.length = 0
    await card.locator('.bot-agent textarea').fill('Как ответить <b>партнёру</b>?')
    await card.locator('.bot-agent textarea').press('Control+Enter')
    await card.locator('.bot-agent-a').waitFor()
    const call = bot.calls.find((x) => x.op === 'askAgent')
    expect(call && call.row === 45 && call.messageId === '1234' && !!call.by, 'контекст: ' + JSON.stringify(call))
    expect(!(await card.locator('.bot-agent b:has-text("партнёру")').count()), 'вопрос агенту отрисован как HTML')
    await shot(a, 'bot-agent')
    await card.locator('button:has-text("Вставить в ответ партнёру")').click()
    expect((await card.locator('.bot-reply textarea').inputValue()).startsWith('Агент:'), 'ответ не вставился')
    expect(!bot.calls.some((x) => x.op === 'answerPartner'), 'партнёру ушло без нажатия')
    expect((await api(tEx1, { op: 'askAgent', text: 'x'.repeat(2001) })).status === 400, 'длинный вопрос прошёл')
    await card.locator('button[aria-label="Скрыть вопрос агенту"]').click()
    // рекомендация ответа: по кнопке через агента, а от бота — сразу, с пометкой «не по работе»
    await card.locator('.bot-reply textarea').fill('')
    await card.locator('button:has-text("Предложить ответ")').click()
    await card.locator('.bot-suggest .bot-text').waitFor()
    await card.locator('.bot-suggest button:has-text("Вставить в ответ партнёру")').click()
    expect((await card.locator('.bot-reply textarea').inputValue()).startsWith('Агент:'), 'рекомендация не вставилась')
    bot.messages.push({ row: 47, messageId: '55', partner: 'Sezar', author: '@sezartjk', text: 'Какая погода завтра?', botReply: '', status: 'new', createdAt: now(5), offTopic: true, suggestedReply: 'Здравствуйте! Я помогаю с заявками Alif Shop, про погоду подскажет прогноз.', answer: '', by: '', answeredAt: '' })
    await a.click('button[aria-label="Обновить"]')
    const off = a.locator('.bot-card', { hasText: 'Какая погода' })
    await off.locator('.pill:has-text("не по работе")').waitFor()
    expect(await off.locator('.bot-suggest:has-text("про погоду подскажет")').count() === 1, 'нет рекомендации от бота')
    await shot(a, 'bot-suggest')
    await off.locator('button:has-text("Закрыть без ответа")').click()
    await until(async () => !(await a.locator('.bot-card', { hasText: 'Какая погода' }).count()), 'карточка не закрылась')
    await card.locator('.bot-reply textarea').fill('')
  })

  await step('Вкладка «Партнёры»: список из бота, лишние поля не уходят в браузер, старый бот — понятное сообщение', async () => {
    bot.oldBot = true
    await a.click('.views button:has-text("Партнёры")')
    await a.waitForSelector('text=Список партнёров скоро появится')
    bot.oldBot = false
    await a.click('.views button:has-text("История")'); await a.click('.views button:has-text("Партнёры")')
    await a.waitForSelector('.bot-tbl td:has-text("@testshop")')
    expect(await a.locator('.bot-tbl tbody tr').count() === 2, 'не все партнёры')
    expect(!(await a.locator('.bot-tbl i').count()), 'имя партнёра отрисовано как HTML')
    const r = await api(tEx1, { op: 'partners' })
    expect(r.body.partners.length === 2 && !('chatId' in r.body.partners[0]) && !('secret' in r.body.partners[0]), 'лишние поля: ' + JSON.stringify(r.body.partners[0]))
    await a.fill('.search input', 'буна'); await a.fill('.search input', 'bunaf')
    expect(await a.locator('.bot-tbl tbody tr').count() === 1, 'поиск не работает')
    await shot(a, 'bot-partners')
    await a.click('.views button:has-text("Вопросы")')
  })

  await step('Заявка открывается по клику: поля, товары, ход работы, вопросы; партнёра можно переименовать', async () => {
    await a.click('.views button:has-text("Заявки")')
    await a.click('.bot-tbl tbody tr:has(td:first-child b:text-is("69")) td.bot-desc')
    await a.waitForSelector('.dialog:has-text("Заявка № 69")')
    await a.waitForSelector('.dialog .bot-items:has-text("MSI Crosshair 18")')
    expect(await a.locator('.dialog .bot-log:has-text("Взята в работу")').count() === 1, 'нет хода работы')
    expect(await a.locator('.dialog .bot-log:has-text("Создавать карточку")').count() === 1, 'нет вопросов по заявке')
    await shot(a, 'bot-task')
    await a.keyboard.press('Escape')
    expect(!(await a.locator('.dialog').count()), 'окно не закрылось')
    await a.focus('.bot-tbl tbody tr:has(td:first-child b:text-is("70"))'); await a.keyboard.press('Enter')
    await a.waitForSelector('.dialog:has-text("Заявка № 70")'); await a.keyboard.press('Escape')
    bot.calls.length = 0
    expect((await api(tEx1, { op: 'renamePartner', id: 'p1', name: 'x'.repeat(81) })).status === 400, 'длинное имя прошло')
    await a.click('.views button:has-text("Партнёры")')
    await a.click('button[aria-label="Переименовать test shop"]')
    await a.fill('.dialog input', 'Test Shop Душанбе')
    await a.click('.dialog button:has-text("Сохранить")')
    await a.waitForSelector('.bot-tbl td:has-text("Test Shop Душанбе")')
    const call = bot.calls.find((x) => x.op === 'renamePartner')
    expect(call && call.id === 'p1' && !!call.by, 'вызов: ' + JSON.stringify(call))
    bot.partners[0].name = 'test shop'
    expect((await api(tEx1, { op: 'disconnectPartner', id: 'p2', mode: 'delete' })).status === 400, 'неизвестный режим прошёл')
    const saved = bot.partners.slice()
    await a.click('button[aria-label="Отключить <i>Bunafsha</i> от бота"]')
    await a.click('.dialog .bot-mode:has-text("Заблокировать")')
    await shot(a, 'bot-disconnect')
    await a.click('.dialog button.danger')
    await until(async () => (await a.locator('.bot-tbl tbody tr').count()) === 1, 'партнёр не пропал')
    expect(bot.lastOff === 'block', 'режим: ' + bot.lastOff)
    bot.partners = saved
    bot.partners[1].status = 'blocked'
    await a.click('.views button:has-text("История")'); await a.click('.views button:has-text("Партнёры")')
    await a.click('.bot-tbl tr:has-text("заблокирован") button:has-text("Разблокировать")')
    await until(async () => bot.lastOff === 'unblock', 'не разблокировал')
    bot.partners[1].status = null
    await a.click('.views button:has-text("Вопросы")')
  })

  await step('Ответ партнёру: при ошибке Telegram карточка и текст остаются, двойное нажатие — одна отправка', async () => {
    await a.click('.nav a[href="#bot"]'); await a.waitForSelector('.bot-card:has-text("Когда будут готовы")')
    const card = a.locator('.bot-card', { hasText: 'Когда будут готовы' })
    bot.tgFail = true; bot.calls.length = 0
    await card.locator('.bot-reply textarea').fill('Заявка в работе')
    await card.locator('button:has-text("Отправить партнёру")').click()
    await a.waitForSelector('.toast.err:has-text("Партнёр не получил")')
    expect(await card.locator('.bot-reply textarea').inputValue() === 'Заявка в работе', 'текст пропал')
    bot.tgFail = false; bot.calls.length = 0
    await card.locator('button:has-text("Отправить партнёру")').dblclick()
    await until(async () => !(await a.locator('.bot-card', { hasText: 'Когда будут готовы' }).count()), 'карточка ушла после успеха')
    expect(bot.calls.filter((x) => x.op === 'answerPartner').length === 1, 'отправлено дважды')
    await a.waitForSelector('text=Всё разобрано')
    await shot(a, 'bot-empty')
  })

  await step('Заявки: «Взять» у новой, «Закрыть» с подтверждением, «Готово» не трогается', async () => {
    await a.click('.views button:has-text("Заявки")')
    await a.waitForSelector('.bot-tbl')
    const row = (no) => a.locator(`.bot-tbl tbody tr:has(td:first-child b:text-is("${no}"))`)
    expect(await row('50').locator('button').count() === 0, 'у готовой есть кнопки')
    expect(await row('69').locator('button:has-text("Взять")').count() === 0, 'у «В работе» есть «Взять»')
    await row('70').locator('button:has-text("Взять")').click()
    await until(() => bot.tasks.find((t) => t.no === '70').status === 'В работе', 'взяли')
    await row('69').locator('button:has-text("Закрыть")').click()
    await a.waitForSelector('.dialog:has-text("Партнёр получит сообщение, что заявка закрыта")')
    await a.click('.dialog .btn.danger')
    await until(() => bot.tasks.find((t) => t.no === '69').status === 'Закрыта', 'закрыли')
    await shot(a, 'bot-tasks')
  })

  await step('Заявки: лист на каждый статус, счётчики, поиск, пустой лист', async () => {
    const sheet = (n) => a.locator(`.bot-sheets button:has-text("${n}")`)
    const rows = a.locator('.bot-tbl tbody tr')
    const total = await rows.count()
    for (const [name, st] of [['Готовые', 'Готово'], ['Закрытые', 'Закрыта'], ['В работе', 'В работе']]) {
      const n = bot.tasks.filter((t) => t.status === st).length
      await sheet(name).click()
      expect(await rows.count() === n && n > 0, `${name}: строк ${await rows.count()} из ${n}`)
      expect((await sheet(name).locator('.count').textContent()) === String(n), `${name}: счётчик`)
      expect((await rows.locator('.pill').allTextContents()).every((x) => x === st), `${name}: чужой статус`)
    }
    await shot(a, 'bot-sheet')
    await sheet('Черновики').click(); await a.waitForSelector('text=На этом листе заявок нет')
    await sheet('Все').click(); expect(await rows.count() === total, 'общий лист неполный')
  })

  await step('События от бота: неверный ключ 403, уведомления в колокольчик и Telegram, повтор без дублей', async () => {
    expect((await api(null, { event: 'question', question: { id: 'q20' } }, { 'x-bot-key': 'wrong' })).status === 403, 'неверный ключ прошёл')
    const q = { id: 'q20', taskNo: '71', partner: 'test shop', title: 'Фото <плохое>?', note: 'пояснение', options: [{ label: 'Оставить как есть, ничего не менять в карточке товара', sub: '' }, { label: 'Убрать', sub: '' }], rec: 1, status: 'open', createdAt: now(0) }
    bot.questions.push({ ...q, answer: '', by: '', answeredAt: '', pickedAt: '' })
    tgLog.length = 0
    const r1 = await api(null, { event: 'question', question: q }, { 'x-bot-key': KEY })
    expect(r1.status === 200 && r1.body.sent === 2, 'sent не 2: ' + JSON.stringify(r1.body))
    const msgs = tgLog.filter((x) => x.method === 'sendMessage')
    expect(msgs.length === 2 && msgs.every((x) => [201, 203].includes(x.chat_id)), 'Telegram не тем: ' + msgs.map((x) => x.chat_id))
    expect(msgs[0].text.includes('&lt;плохое&gt;'), 'текст не экранирован')
    const kb = msgs[0].reply_markup.inline_keyboard
    expect(kb[0][0].callback_data === 'bq:q20:0' && kb[0][0].text.length <= 41 && kb[1][0].text.startsWith('⭐'), JSON.stringify(kb))
    expect(kb.at(-1)[0].url.endsWith('/#bot'), 'нет «Открыть на сайте»')
    expect(sql(`select count(*) from notifications where kind='bot' and ref='bq:q20'`) === '2', 'уведомлений не 2')
    tgLog.length = 0
    const r2 = await api(null, { event: 'question', question: q }, { 'x-bot-key': KEY })
    expect(r2.body.ok && sql(`select count(*) from notifications where kind='bot' and ref='bq:q20'`) === '2' && !tgLog.length, 'повтор создал дубль')
    const r3 = await api(null, { event: 'message', message: { row: 46, messageId: '99', partner: 'test shop', author: '@x', text: 'Привет', status: 'new' } }, { 'x-bot-key': KEY })
    expect(r3.body.sent === 2 && tgLog.at(-1).reply_markup.inline_keyboard[0][0].text === 'Ответить на сайте', JSON.stringify(r3.body))
    await a.reload(); await a.waitForSelector('.layout')
    await a.click('.bell-btn')
    await a.click('.notif-item:has-text("Бот заявок")')
    await until(() => a.url().endsWith('#bot'), 'колокольчик не открыл #bot')
  })

  await step('Кнопка в Telegram отвечает, вторая — «уже ответил», без права — отказ', async () => {
    const kb = { inline_keyboard: [[{ text: 'Оставить как есть', callback_data: 'bq:q20:0' }], [{ text: '⭐ Убрать', callback_data: 'bq:q20:1' }]] }
    bot.calls.length = 0
    expect(await press(201, 'bq:q20:1', kb) === 200, 'вебхук упал')
    const c = bot.calls.find((x) => x.op === 'answerQuestion')
    expect(c && c.option === 1 && c.by === 'Ivan Executor', JSON.stringify(bot.calls))
    expect(tgLog.find((x) => x.method === 'editMessageReplyMarkup')?.reply_markup.inline_keyboard[0][0].text === '✅ Ваш ответ: Убрать', JSON.stringify(tgLog))
    await press(203, 'bq:q20:0', kb)
    expect(/Уже ответил Ivan Executor/.test(tgLog.find((x) => x.method === 'answerCallbackQuery')?.text || ''), JSON.stringify(tgLog))
    bot.calls.length = 0
    await press(202, 'bq:q20:0', kb)
    expect(!bot.calls.length && /нет права/.test(tgLog[0].text), 'смотрящий ответил из Telegram')
  })

  await step('Снятие отметки: доступ и кнопки в Telegram пропадают без повторного входа', async () => {
    sql(`delete from bot_access where user_id='${ex1}'`)
    expect((await api(tEx1, { op: 'panel' })).status === 403, 'доступ остался')
    bot.calls.length = 0
    await press(201, 'bq:q12:0', { inline_keyboard: [] })
    expect(!bot.calls.length && /нет права/.test(tgLog[0].text), 'старая кнопка сработала')
    sql(`update profiles set active=false where id='${ex2}'`)
    sql(`insert into bot_access(user_id,level) values ('${ex1}','answer')`)
    sql(`update profiles set active=true where id='${ex2}'`)
  })

  bot.questions.push({ id: 'q30', taskNo: '72', partner: 'test shop', title: 'Длинный вопрос для проверки телефона: создавать ли карточку, если у товара нет фото на белом фоне?', note: 'Пояснение к вопросу.', options: [{ label: 'Да', sub: 'Создадим с тем, что есть' }, { label: 'Нет', sub: 'Попросим фото' }], rec: 0, status: 'open', createdAt: now(5), answer: '', by: '', answeredAt: '', pickedAt: '' })
  await step('Бот заявок недоступен: понятное сообщение, старые данные остаются', async () => {
    await a.goto(BASE + '#bot'); await a.reload(); await a.waitForSelector('.bot-card')
    bot.down = true
    await a.click('button[aria-label="Обновить"]')
    await a.waitForSelector('.bot-warn:has-text("Бот заявок не ответил")')
    expect(await a.locator('.bot-card').count() > 0, 'данные пропали')
    bot.down = false
  })

  await step('Заявки «Создать карточки» сразу становятся задачами на Content AI, статус идёт за заявкой, без дублей', async () => {
    sql(`insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-00000000ca1a', 'contentai@test.local', '{"full_name":"Content AI"}') on conflict do nothing; update profiles set role='executor', full_name='Content AI', active=true where id='00000000-0000-0000-0000-00000000ca1a'`)
    sql(`set session_replication_role = replica; delete from task_assignees where task_id in (select task_id from bot_task_links); delete from task_history where task_id in (select task_id from bot_task_links); delete from tasks where id in (select task_id from bot_task_links); delete from bot_task_links; delete from bot_log; delete from bot_partner_notes; delete from bot_templates where title = 'Праздники'`)
    bot.tasks.find((x) => x.no === '69').status = 'В работе'; bot.tasks.find((x) => x.no === '70').status = 'Новая'
    await Promise.all([api(tEx1, { op: 'panel' }), api(tEx1, { op: 'panel' }), api(tEx1, { op: 'panel' })])
    const rows = sql(`select l.bot_no || ':' || t.status || ':' || (select count(*) from task_assignees x where x.task_id = t.id and x.user_id = '00000000-0000-0000-0000-00000000ca1a') from bot_task_links l join tasks t on t.id = l.task_id order by l.bot_no`)
    expect(rows === '69:in_progress:1\n70:new:1', 'задачи: ' + JSON.stringify(rows))
    expect(sql(`select count(*) from bot_task_links where bot_no = '50'`) === '0', 'старая готовая заявка попала на доску')
    bot.tasks.find((x) => x.no === '70').status = 'Готово'
    const r = await api(tEx1, { op: 'panel' })
    expect(sql(`select t.status from bot_task_links l join tasks t on t.id = l.task_id where l.bot_no = '70'`) === 'done', 'статус не пошёл за заявкой')
    expect(r.body.panel.links['69'] > 0, 'нет связи в ответе')
    await a.reload(); await a.click('.views button:has-text("Заявки")')
    await a.click('.bot-tbl tbody tr:has(td:first-child b:text-is("69")) td.bot-desc')
    await a.click('.dialog button:has-text("Задача на доске")')
    await a.waitForSelector('.peek, .task-page')
    await a.goto(BASE + '#bot'); await a.waitForSelector('.views')
  })

  await step('Карточка заявки: смена статуса и комментарий партнёру', async () => {
    await a.goto(BASE + '#bot'); await a.click('.views button:has-text("Заявки")')
    await a.click('.bot-tbl tbody tr:has(td:first-child b:text-is("69")) td.bot-desc')
    const d = a.locator('.dialog')
    await d.locator('.seg button:has-text("Черновик")').click()
    await d.locator('textarea[aria-label="Комментарий партнёру"]').fill('Ждём фото без фона')
    bot.calls.length = 0
    await d.locator('button:has-text("Сохранить и отправить")').click()
    await a.waitForSelector('.toast:has-text("партнёр получил комментарий")')
    const c = bot.calls.find((x) => x.op === 'setTaskStatus')
    expect(c && c.status === 'Черновик' && c.comment === 'Ждём фото без фона' && !!c.by, 'вызов: ' + JSON.stringify(c))
    expect((await api(tEx1, { op: 'setTaskStatus', no: '69', status: 'Готово' })).status === 400, '«Готово» с сайта прошло')
    await a.keyboard.press('Escape'); await until(async () => !(await a.locator('.dialog').count()), 'окно не закрылось')
  })

  await step('Шаблоны ответов: руководитель добавляет, у поля ответа выбираются, «смотрит» не меняет', async () => {
    expect(sql(`select count(*) from bot_templates`) === '4', 'нет стартовых шаблонов')
    await a.click('.views button:has-text("Настройки")')
    await a.waitForSelector('.bot-set:has-text("Шаблоны ответов") li:has-text("Фото без фона")')
    await a.click('.bot-set:has-text("Шаблоны ответов") button:has-text("Шаблон")')
    await a.fill('.dialog input', 'Праздники'); await a.fill('.dialog textarea', 'В праздники отвечаем дольше.')
    await a.click('.dialog button:has-text("Сохранить")')
    await a.waitForSelector('.bot-tpls li:has-text("Праздники")')
    bot.questions.push({ id: 'q40', taskNo: '69', partner: 'Bunafsha', title: 'Шаблонный вопрос?', note: '', options: [], rec: null, status: 'open', createdAt: now(1), answer: '', by: '', answeredAt: '', pickedAt: '' })
    await a.click('.views button:has-text("Вопросы")'); await a.click('button[aria-label="Обновить"]')
    const card = a.locator('.bot-card', { hasText: 'Шаблонный вопрос' })
    await card.locator('button[aria-label="Вставить шаблон ответа"]').click()
    await a.click('.bot-tpl-pop button:has-text("Праздники")')
    expect(await card.locator('.bot-reply textarea').inputValue() === 'В праздники отвечаем дольше.', 'шаблон не вставился')
    await card.locator('.bot-reply textarea').fill('')
    sql(`insert into bot_access (user_id, level) select id, 'view' from profiles where email='exec2@test.local' on conflict (user_id) do update set level='view'`)
    const tEx2 = await tokenOf(await login(browser, 'exec2@test.local'))
    const r = await fetch(SB + 'rest/v1/bot_templates', { method: 'POST', headers: { apikey: ANON, authorization: `Bearer ${tEx2}`, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'x', body: 'y' }) })
    expect(r.status >= 400, '«смотрит» добавил шаблон: ' + r.status)
    sql(`delete from bot_access where user_id = (select id from profiles where email='exec2@test.local')`)
  })

  await step('Партнёр: карточка с заметкой и перепиской, написать первым, рассылка с проверкой', async () => {
    await a.click('.views button:has-text("Партнёры")')
    await a.click('.bot-tbl tbody tr:has-text("@testshop") td:nth-child(3)')
    const d = a.locator('.dialog')
    await d.locator('.bot-chat .bot-msg.staff:has-text("Готовим")').waitFor()
    expect(!(await d.locator('.bot-chat b:has-text("есть")').count()), 'переписка отрисована как HTML')
    await d.locator('textarea[aria-label="Заметка о партнёре"]').fill('Контакт — Фарход')
    await d.locator('button:has-text("Сохранить")').first().click()
    await a.waitForSelector('.toast:has-text("Заметка сохранена")')
    expect(sql(`select note from bot_partner_notes where partner_key='p1'`) === 'Контакт — Фарход', 'заметка не сохранилась')
    await d.locator('textarea[aria-label="Сообщение партнёру"]').fill('Напоминаем про фото')
    await d.locator('button:has-text("Отправить партнёру")').dblclick()
    await a.waitForSelector('.toast:has-text("Сообщение отправлено")')
    expect(bot.sentTo?.id === 'p1' && bot.sentTo.text === 'Напоминаем про фото', 'не ушло: ' + JSON.stringify(bot.sentTo))
    expect(bot.calls.filter((x) => x.op === 'sendToPartner').length === 1, 'ушло дважды')
    await shot(a, 'bot-partner-card')
    await a.keyboard.press('Escape')
    await a.check('input[aria-label="Выбрать test shop для рассылки"]')
    await a.click('button:has-text("Рассылка выбранным (1)")')
    await a.fill('.dialog textarea', 'С Новым годом!')
    await a.click('.dialog button:has-text("Дальше: проверить")')
    await a.waitForSelector('.dialog .bot-preview:has-text("С Новым годом!")')
    expect(!bot.broadcast, 'рассылка ушла до подтверждения')
    await shot(a, 'bot-broadcast')
    await a.click('.dialog button:has-text("Отправить 1")')
    await a.waitForSelector('.toast:has-text("Рассылка ушла")')
    expect(JSON.stringify(bot.broadcast) === JSON.stringify({ ids: ['p1'], text: 'С Новым годом!' }), 'рассылка: ' + JSON.stringify(bot.broadcast))
  })

  await step('Тексты бота и состояние бота в «Настройках», статистика, журнал действий', async () => {
    await a.click('.views button:has-text("Настройки")')
    await a.waitForSelector('.bot-health:has-text("Бот заявок отвечает")')
    expect(await a.locator('.bot-health:has-text("Gemini: превышен лимит")').count() === 1, 'нет ошибок бота')
    const f = a.locator('.bot-texts label:has-text("Часы работы") textarea')
    await f.fill('Отвечаем круглосуточно, проверяем каждые 10 минут')
    await a.click('.bot-texts label:has-text("Часы работы") button:has-text("Сохранить")')
    await a.waitForSelector('.toast:has-text("сохранён в боте")')
    expect(bot.texts[1].text === 'Отвечаем круглосуточно, проверяем каждые 10 минут', 'текст не сохранился')
    await shot(a, 'bot-settings')
    await a.click('.views button:has-text("Статистика")')
    await a.waitForSelector('.bot-kpis .kpi:has-text("Сообщений от партнёров")')
    await shot(a, 'bot-stats')
    await a.click('.views button:has-text("Журнал")')
    await a.waitForSelector('.bot-hist-row:has-text("сделал рассылку")')
    for (const w of ['написал партнёру', 'изменил текст бота', 'сменил статус заявки']) expect(await a.locator(`.bot-hist-row:has-text("${w}")`).count() > 0, 'нет в журнале: ' + w)
    await shot(a, 'bot-journal')
    expect((await fetch(SB + 'rest/v1/bot_log', { method: 'POST', headers: { apikey: ANON, authorization: `Bearer ${tEx1}`, 'content-type': 'application/json' }, body: JSON.stringify({ op: 'x' }) })).status >= 400, 'журнал можно подделать')
    await a.click('.views button:has-text("Вопросы")')
  })

  await step('Ключа нет в собранном dist', async () => {
    let found = ''
    try { found = execFileSync('grep', ['-rl', KEY, process.env.DIST || 'dist']).toString().trim() } catch (e) { if (e.status !== 1) throw e }
    expect(!found, 'ключ в сборке: ' + found)
  })
  await step('Ключа нет в ответах функции', async () => {
    for (const body of [{ op: 'panel' }, { op: 'access' }, { op: 'answerQuestion', id: 'nope', option: 0 }]) {
      const r = await api(tEx1, body)
      expect(!JSON.stringify(r.body).includes(KEY), 'ключ в ответе ' + body.op)
    }
  })

  await step('Все экраны раздела в разных темах, на компьютере и телефоне: без вылезаний за край', async () => {
    const dir = `${SHOTS}/bot-sweep`; fs.mkdirSync(dir, { recursive: true })
    const THEMES = [['', 'light'], ['', 'dark'], ['aurora', 'dark'], ['blueprint', 'dark'], ['neon', 'dark'], ['terminal', 'dark'], ['brutal', 'light'], ['notebook', 'light'], ['snow', 'light']]
    const phone = await login(browser, 'exec1@test.local', { viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true })
    const bad = []
    for (const [dev, p] of [['pc', a], ['phone', phone]]) {
      await p.goto(BASE + '#bot'); await p.waitForSelector('.views')
      const tab = async (name) => { await p.locator('.views button', { hasText: name }).click(); await p.waitForTimeout(600) }
      const check = async (label) => {
        const r = await p.evaluate((vw) => {
          // на телефоне широкое содержимое растягивает сам innerWidth, поэтому сравниваем с шириной экрана
          const W = Math.min(innerWidth, vw)
          const over = Math.max(document.documentElement.scrollWidth - innerWidth, innerWidth - vw)
          const wide = over > 1 ? [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > W + 1 && e.getBoundingClientRect().width > 0 && ![...e.children].some((c) => c.getBoundingClientRect().right > W + 1)).slice(0, 4).map((e) => `${e.tagName}.${e.className}`.slice(0, 80)) : []
          const d = document.querySelector('.dialog'); const dw = d ? d.getBoundingClientRect() : null
          const pop = document.querySelector('.pop.floating'); const pw = pop ? pop.getBoundingClientRect() : null
          return { over, wide, dialog: dw ? Math.round(dw.right - W) : 0, pop: pw ? Math.round(Math.max(pw.right - W, -pw.left, pw.bottom - innerHeight)) : 0 }
        }, p.viewportSize().width)
        if (r.over > 1 || r.dialog > 1 || r.pop > 1) bad.push(`${label}: ${JSON.stringify(r)}`)
      }
      for (const [skin, theme] of (process.env.SWEEP_QUICK ? THEMES.slice(1, 2) : THEMES)) {
        await p.evaluate(([s, t]) => { const r = document.documentElement; r.dataset.theme = t; if (s) r.dataset.skin = s; else delete r.dataset.skin }, [skin, theme])
        const n = `${dev}-${skin || 'base'}-${theme}`
        await tab('Вопросы'); await p.waitForSelector('.bot-card')
        const tb = p.locator('.bot-card button[aria-label="Вставить шаблон ответа"]').first()
        await tb.scrollIntoViewIfNeeded(); await tb.click(); await p.waitForSelector('.bot-tpl-pop'); await check(n + ' шаблоны')
        await p.screenshot({ path: `${dir}/${n}-1-questions.png` }); await p.keyboard.press('Escape'); await p.mouse.click(5, 300)
        await tab('Заявки'); await check(n + ' заявки'); await p.screenshot({ path: `${dir}/${n}-2-tasks.png` })
        await p.click('.bot-tbl tbody tr:has(td:first-child b:text-is("69")) td:nth-child(2)'); await p.waitForSelector('.dialog .bot-facts'); await p.waitForTimeout(400)
        await check(n + ' заявка'); await p.screenshot({ path: `${dir}/${n}-3-task.png` }); await p.keyboard.press('Escape')
        await tab('Партнёры'); await p.waitForSelector('.bot-tbl'); await check(n + ' партнёры'); await p.screenshot({ path: `${dir}/${n}-4-partners.png` })
        await p.click('.bot-tbl tbody tr:has-text("@testshop") td:nth-child(3)'); await p.waitForSelector('.dialog .bot-chat'); await p.waitForTimeout(500)
        await check(n + ' партнёр'); await p.screenshot({ path: `${dir}/${n}-5-partner.png` }); await p.keyboard.press('Escape')
        await tab('Статистика'); await check(n + ' статистика'); await p.screenshot({ path: `${dir}/${n}-6-stats.png` })
        await tab('Журнал'); await check(n + ' журнал'); await p.screenshot({ path: `${dir}/${n}-7-journal.png` })
        await tab('Настройки'); await p.waitForSelector('.bot-health'); await check(n + ' настройки'); await p.screenshot({ path: `${dir}/${n}-8-settings.png`, fullPage: dev === 'pc' })
      }
    }
    await phone.context().close()
    await a.evaluate(() => { const r = document.documentElement; r.dataset.theme = 'light'; delete r.dataset.skin })
    expect(!bad.length, 'вылезает за край: ' + bad.join('; '))
  })

  await step('Телефон 360 px и все темы: без горизонтальной прокрутки, снимки тем', async () => {
    const p = await login(browser, 'exec1@test.local', { viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true })
    await p.goto(BASE + '#bot'); await p.waitForSelector('.bot-card')
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(over <= 1, 'горизонтальная прокрутка ' + over)
    await shot(p, 'bot-phone')
    // у каждой темы свой режим (светлый или тёмный), как в src/skins.js
    const LIGHT = ['ocean', 'mountains', 'forest', 'sunset', 'notebook', 'brutal', 'samarkand', 'snow', 'aquarium']
    const DARK = ['saga', 'space', 'aurora', 'neon', 'terminal', 'blueprint', 'arcade', 'cosmos', 'aurora-live']
    const combos = [['', 'light'], ['', 'dark'], ...LIGHT.map((x) => [x, 'light']), ...DARK.map((x) => [x, 'dark'])]
    // контраст проверяется глазами: снимок раздела в каждой теме кладём в SHOTS/bot-skins
    fs.mkdirSync(`${SHOTS}/bot-skins`, { recursive: true })
    for (const [s, theme] of combos) {
      await p.evaluate(([s, theme]) => { const r = document.documentElement; r.dataset.theme = theme; if (s) r.dataset.skin = s; else delete r.dataset.skin }, [s, theme])
      await p.waitForTimeout(250)
      const over2 = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      expect(over2 <= 1, `${s || 'обычная'}/${theme}: горизонтальная прокрутка ${over2}`)
      await p.screenshot({ path: `${SHOTS}/bot-skins/${s || 'base'}-${theme}.png` })
    }
    await p.context().close()
  })

  await browser.close()
  sql(`delete from bot_access; delete from notifications where kind='bot'; set session_replication_role = replica; delete from task_assignees where task_id in (select task_id from bot_task_links); delete from task_history where task_id in (select task_id from bot_task_links); delete from tasks where id in (select task_id from bot_task_links); delete from bot_task_links; delete from bot_log; delete from bot_partner_notes; delete from bot_templates where title = 'Праздники'`)
  if (issues.length) { console.log('Ошибки на странице:'); issues.forEach((i) => console.log('  ', i)) }
  console.log(`\nШагов с ошибкой: ${failed}. Ошибок страницы: ${issues.length}`)
  process.exit(failed || issues.length ? 1 : 0)
})()
