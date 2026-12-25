// Автотест «задача коллеге как запрос»: права в базе, сайт, кнопки в боте (вместо Telegram — заглушка в этом же файле).
// Сайту нужны TELEGRAM_API_BASE=http://127.0.0.1:8899, TELEGRAM_BOT_TOKEN=test, TELEGRAM_WEBHOOK_SECRET=test-secret.
const { chromium } = require('playwright')
const { execFileSync } = require('child_process')
const http = require('http')
const fs = require('fs')
const BASE = process.env.BASE || 'http://localhost:8888/'
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const SHOTS = process.env.SHOTS || '/tmp/e2e-shots'
fs.mkdirSync(SHOTS, { recursive: true })
const sql = (q) => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-qtAc', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
let failed = 0
const issues = []
const expect = (c, m) => { if (!c) throw new Error(m) }
const step = async (name, fn) => {
  try { await fn(); console.log('OK  ', name) } catch (e) { failed++; console.log('FAIL', name, '—', e.message.split('\n').slice(0, 3).join(' | ')) }
}
const until = async (fn, what) => {
  for (let i = 0; i < 50; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)) }
  throw new Error('не дождались: ' + what)
}
// от имени сотрудника; ошибка базы → её текст
const as = (uid, q) => {
  try {
    return sql(`begin; set local role authenticated; do $x$ begin perform set_config('request.jwt.claims','{"sub":"${uid}","role":"authenticated"}',true); end $x$; ${q}; commit`)
  } catch (e) { return 'ERR ' + e.stderr.toString() }
}
const tgLog = []
const fake = http.createServer((req, res) => {
  let b = ''
  req.on('data', (c) => (b += c)).on('end', () => {
    tgLog.push({ method: req.url.split('/').pop(), ...JSON.parse(b || '{}') })
    res.setHeader('content-type', 'application/json')
    res.end('{"ok":true,"result":{}}')
  })
}).listen(8899)
const press = async (chat, data, secret = 'test-secret') => {
  tgLog.length = 0
  const r = await fetch(BASE + 'api/telegram', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify({ callback_query: { id: 'q1', data, from: { id: chat }, message: { message_id: 7, chat: { id: chat } } } }) })
  return r.status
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
const shot = async (p, n) => (await p.waitForTimeout(350), p.screenshot({ path: `${SHOTS}/${n}.png` }))

;(async () => {
  sql('truncate public.tasks restart identity cascade')
  const rows = Object.fromEntries(sql("select email||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const [boss, ex1, ex2, orp] = ['boss', 'exec1', 'exec2', 'orp'].map((x) => rows[`${x}@test.local`])
  const name = (id) => sql(`select full_name from profiles where id='${id}'`)
  sql(`update profiles set telegram_chat_id=null; update profiles set telegram_chat_id=101 where id='${ex1}'; update profiles set telegram_chat_id=102 where id='${ex2}'; update profiles set telegram_chat_id=103 where id='${orp}'`)
  const type = sql("select id from task_types where grp is distinct from 'Жалобы' and not has_products order by sort limit 1")
  const mk = (by, title) => sql(`insert into tasks(title,type_id,created_by) values ('${title}',${type},'${by}') returning id`)
  const state = (id) => sql(`select coalesce(request_state,'-')||','||in_queue||','||(select count(*) from task_assignees where task_id=${id}) from tasks where id=${id}`)
  const browser = await chromium.launch()

  await step('База: чужую задачу не отправить, поля запроса и ответ за другого закрыты', async () => {
    const t = mk(ex1, 'Права')
    expect(/автор/.test(as(ex2, `select send_task_request(${t},'${orp}')`)), 'чужую отправили')
    expect(/не себя/.test(as(ex1, `select send_task_request(${t},'${ex1}')`)), 'отправили себе')
    expect(!/ERR/.test(as(ex1, `select send_task_request(${t},'${orp}')`)), 'автор не смог')
    expect(state(t) === 'pending,false,0', state(t))
    expect(/отозван/.test(as(ex2, `select answer_task_request(${t},true)`)), 'ответил посторонний')
    expect(/только кнопками/.test(as(boss, `update tasks set request_state=null where id=${t}`)), 'поле запроса меняется напрямую')
    expect(/row-level security/.test(as(ex1, `insert into tasks(title,created_by,request_to,request_state) values ('x','${ex1}','${ex2}','pending')`)), 'вставили готовый запрос')
    expect(/permission denied/.test(as(ex2, `select answer_task_request_as('${orp}',${t},true)`)), 'доступна серверная функция')
    expect(as(orp, `select count(*) from tasks where id=${t}`) === '1', 'получатель не видит задачу')
    expect(!/ERR/.test(as(orp, `select answer_task_request(${t},true)`)), 'получатель не смог принять')
    expect(state(t) === '-,false,1', state(t))
    expect(/уже приняли/.test(as(orp, `select answer_task_request(${t},false)`)), 'ответили дважды')
    expect(!/ERR/.test(as(orp, `update tasks set status='in_progress' where id=${t}`)) && sql(`select status from tasks where id=${t}`) === 'in_progress', 'ОРП не ведёт принятую задачу')
    const u = mk(ex1, 'Назначили напрямую'); as(ex1, `select send_task_request(${u},'${ex2}')`)
    as(boss, `insert into task_assignees(task_id,user_id) values (${u},'${ex1}')`)
    expect(state(u) === '-,false,1', 'запрос не снялся при назначении')
    const w = mk(orp, 'Отзыв'); as(orp, `select send_task_request(${w},'${ex2}')`); as(orp, `select cancel_task_request(${w})`)
    expect(state(w) === '-,true,0' && /отозван/.test(as(ex2, `select answer_task_request(${w},true)`)), 'отзыв не работает')
    sql('truncate public.tasks restart identity cascade')
  })

  const a = await login(browser, 'exec1@test.local')
  await step('Исполнитель отправляет задачу коллеге с сайта, в бот уходит запрос с кнопками', async () => {
    await a.click('.side-new .btn')
    await a.fill('label:has-text("Название") input', 'Согласовать баннер')
    await a.click('.chip-btn:has-text("Сотруднику")')
    await a.click('button:has-text("Отправить запрос")')
    await a.waitForSelector('.error:has-text("Выберите, кому")')
    await a.click('.rq-to .link'); await shot(a, 'rq-pick')
    expect(!(await a.locator('.pop .pop-item', { hasText: name(ex1) }).count()), 'в списке есть я сам')
    await a.locator('.pop .pop-item', { hasText: name(ex2) }).click()
    await a.locator('.rq-to').scrollIntoViewIfNeeded(); await shot(a, 'rq-new')
    await a.click('button:has-text("Отправить запрос")')
    await until(() => sql("select count(*) from tasks where title='Согласовать баннер' and request_state='pending' and not in_queue") === '1', 'запрос в базе')
    const m = await until(() => tgLog.find((x) => x.method === 'sendMessage'), 'сообщение в бот')
    expect(m.chat_id === 102 && m.reply_markup.inline_keyboard[0].length === 2, JSON.stringify(m))
    expect(tgLog.filter((x) => x.method === 'sendMessage').length === 1, 'лишние сообщения')
  })
  const t1 = () => sql("select id from tasks where title='Согласовать баннер'")

  const b = await login(browser, 'exec2@test.local')
  await step('Получатель видит запрос, отклоняет с причиной, автор это видит', async () => {
    await b.waitForSelector('.rq-inbox:has-text("Согласовать баннер")')
    await b.goto(BASE + '#board'); await b.waitForSelector('.rq-inbox .rq-row'); await shot(b, 'rq-inbox')
    expect(await b.locator('.nav a[href="#board"] .badge').innerText() === '1', 'нет счётчика')
    await b.click('.bell-btn >> visible=true'); await b.waitForSelector('.notif:has-text("предлагает вам задачу")'); await b.keyboard.press('Escape'); await b.mouse.click(700, 880)
    await b.click('.rq-row button:has-text("Отклонить")'); await b.fill('.dialog textarea', 'Нет времени'); await shot(b, 'rq-decline')
    expect(!(await b.locator('.peek').count()), 'клик в окне открыл задачу')
    tgLog.length = 0
    await b.click('.dialog .btn.primary')
    await until(() => state(t1()) === 'declined,false,0', 'отказ в базе')
    const m = await until(() => tgLog.find((x) => x.method === 'sendMessage'), 'ответ автору')
    expect(m.chat_id === 101 && /отклонил/.test(m.text) && /Нет времени/.test(m.text), m.text)
    await b.waitForSelector('.rq-inbox', { state: 'detached' })
    await a.goto(BASE + '#mine'); await a.reload()
    await a.waitForSelector('tr:has-text("Согласовать баннер") .st-declined'); await a.waitForSelector('tr:has-text("Нет времени")'); await shot(a, 'rq-mine')
  })
  await step('Автор отправляет другому, сотрудник ОРП принимает на телефоне и видит задачу у себя', async () => {
    await a.click('tr:has-text("Согласовать баннер")'); await a.waitForSelector('.rq-banner:has-text("Отклонено")'); await shot(a, 'rq-banner')
    await a.click('.rq-banner .chip-btn .link'); await a.locator('.pop .pop-item', { hasText: name(orp) }).click()
    await a.waitForSelector('.rq-banner:has-text("Ждём ответа")')
    const o = await login(browser, 'orp@test.local', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await o.waitForSelector('.rq-inbox'); await shot(o, 'rq-mob')
    expect((await o.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 2, 'горизонтальная прокрутка')
    await o.click('.rq-title'); await o.waitForSelector('.rq-banner button:has-text("Принять")'); await shot(o, 'rq-mob-task')
    tgLog.length = 0
    await o.click('.rq-banner button:has-text("Принять")')
    await until(() => state(t1()) === '-,false,1', 'принятие')
    expect(sql(`select user_id from task_assignees where task_id=${t1()}`) === orp, 'ответственный не тот')
    const m = await until(() => tgLog.find((x) => x.method === 'sendMessage'), 'ответ автору'); expect(m.chat_id === 101 && /принял/.test(m.text), m.text)
    await o.waitForSelector('.rq-banner', { state: 'detached' })
    await o.goto(BASE + '#mine'); await o.reload(); await o.waitForSelector('.rq-inbox:has-text("Вы выполняете")')
  })
  await step('Бот: причина, отказ, принятие, повторное нажатие, чужой чат и чужой секрет', async () => {
    const x = mk(orp, 'Из бота'); as(orp, `select send_task_request(${x},'${ex2}')`)
    expect((await press(102, `tr:a:${x}`, 'bad')) === 403, 'чужой секрет принят')
    await press(999, `tr:a:${x}`); expect(/не привязан/.test(tgLog[0].text), 'непривязанный чат')
    await press(101, `tr:a:${x}`); expect(/отозван|другому/.test(tgLog[0].text) && state(x) === 'pending,false,0', 'ответил не тот')
    await press(102, `tr:d:${x}`)
    expect(state(x) === 'pending,false,0' && tgLog.find((m) => m.method === 'editMessageReplyMarkup').reply_markup.inline_keyboard.length === 4, 'нет выбора причины')
    await press(102, `tr:n:${x}:0`)
    expect(state(x) === 'declined,false,0' && sql(`select request_comment from tasks where id=${x}`) === 'Не успею', 'отказ: ' + state(x))
    const m = tgLog.find((q) => q.method === 'sendMessage'); expect(m?.chat_id === 103 && /Не успею/.test(m.text), 'автору не написали')
    const y = mk(orp, 'Принять из бота'); as(orp, `select send_task_request(${y},'${ex2}')`)
    await press(102, `tr:a:${y}`)
    expect(state(y) === '-,false,1' && sql(`select actor_id from task_history where task_id=${y} and action='request_yes'`) === ex2, 'принятие: ' + state(y))
    expect(sql(`select kind from notifications where task_id=${y} and user_id='${orp}'`) === 'request_yes', 'нет уведомления на сайте')
    await press(102, `tr:a:${y}`); expect(/уже приняли/.test(tgLog[0].text), 'повторное нажатие')
  })
  await step('Непринятый запрос не попадает в очередь и на доску', async () => {
    const z = mk(ex1, 'Невидимая до ответа'); as(ex1, `select send_task_request(${z},'${ex2}')`)
    const m = await login(browser, 'boss@test.local')
    for (const h of ['#queue', '#tasks']) { await m.goto(BASE + h); await m.reload(); await m.waitForTimeout(900); expect(!(await m.locator('.page:has-text("Невидимая до ответа")').count()), 'видно в ' + h) }
    await m.click('.side-new .btn'); expect((await m.locator('.dialog .chip-btn:has-text("Сразу назначить")').count()) && (await m.locator('.dialog .chip-btn:has-text("Сотруднику")').count()), 'нет выбора у руководителя')
  })

  await browser.close(); fake.close()
  sql('update profiles set telegram_chat_id=null')
  console.log(`\nШагов с ошибкой: ${failed}. Ошибок на странице: ${issues.length}`)
  issues.forEach((i) => console.log(' -', i))
  process.exit(failed || issues.length ? 1 : 0)
})()
