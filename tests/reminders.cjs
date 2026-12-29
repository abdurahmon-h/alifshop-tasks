// Автотест таймеров, напоминаний и уведомления автору о выполненной задаче (база и сайт — как в e2e.cjs).
// Telegram заменяет заглушка внутри теста: сайту нужны TELEGRAM_API_BASE=http://127.0.0.1:8899, TELEGRAM_BOT_TOKEN=test.
const { chromium } = require('playwright')
const { execFileSync } = require('child_process')
const fs = require('fs')
const http = require('http')
const BASE = process.env.BASE || 'http://localhost:8888/'
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const SHOTS = process.env.SHOTS || '/tmp/e2e-shots'
fs.mkdirSync(SHOTS, { recursive: true })
const sql = (q) => execFileSync('psql', [DB, '-qtAc', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
let failed = 0
const issues = []
const expect = (c, m) => { if (!c) throw new Error(m) }
const step = async (name, fn) => {
  try { await fn(); console.log('OK  ', name) } catch (e) { failed++; console.log('FAIL', name, '—', e.message.split('\n').slice(0, 4).join(' | ')) }
}
async function login(browser, email, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, ...opts })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => issues.push(`[${email}] ${e.message}`))
  await page.goto(BASE)
  await page.fill('input[type=email]', email)
  await page.fill('input[type=password]', 'Test12345!')
  await page.click('button:has-text("Войти")')
  await page.waitForSelector('.layout')
  return page
}
const shot = async (p, n) => (await p.waitForTimeout(400), p.screenshot({ path: `${SHOTS}/${n}.png` }))
const noOverflow = async (p) => expect((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 2, 'горизонтальная прокрутка')

;(async () => {
  const tg = []
  let tgFail = false
  const fake = http.createServer((q, r) => { let b = ''; q.on('data', (c) => (b += c)).on('end', () => { r.setHeader('content-type', 'application/json'); if (tgFail) return r.end('{"ok":false,"error_code":500}'); tg.push(JSON.parse(b || '{}')); r.end('{"ok":true,"result":{}}') }) }).listen(8899)
  const cron = async () => { sql('select fire_reminders()'); return (await fetch(BASE + 'api/reminders', { method: 'POST' })).json() }
  const until = async (fn, what) => { for (let i = 0; i < 50; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)) } throw new Error('не дождались: ' + what) }

  sql('truncate public.tasks, public.leads, public.lead_lists, public.notifications restart identity cascade')
  const id = Object.fromEntries(sql("select email||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const [boss, ex1, ex2, orp] = ['boss', 'exec1', 'exec2', 'orp'].map((x) => id[`${x}@test.local`])
  sql(`update profiles set telegram_chat_id = case email when 'boss@test.local' then 1 when 'exec1@test.local' then 2 when 'exec2@test.local' then 3 else 4 end where email like '%@test.local'`)
  const type = (n) => sql(`select id from task_types where name='${n}'`)
  const as = (u, q) => sql(`begin; set local role authenticated; select set_config('request.jwt.claims','{"sub":"${u}","role":"authenticated"}',true); ${q}; commit`).split('\n').slice(1).join('')
  const no = (u, q) => { try { as(u, q) } catch { return true } return false }
  sql(`insert into lead_lists(name) values('Мебель'); insert into leads(list_id,name,phone,created_by) values(1,'Пример: Уютный дом','+992 90 000 00 03','${ex1}'),(1,'Пример: Диван','','${ex1}')`)
  const mk = (title, t, by, who) => { const x = sql(`insert into tasks(title,type_id,created_by) values('${title}',${t},'${by}') returning id`).split('\n')[0]; if (who) sql(`insert into task_assignees(task_id,user_id) values(${x},'${who}')`); return x }
  const kase = mk('Клиенту не привезли заказ', type('Жалоба клиента'), orp, ex1)
  const hidden = mk('Внутренняя задача', type('Другое'), boss, ex2)

  await step('База: права и один таймер на объект', async () => {
    const T = as(ex1, "insert into reminders(kind,lead_id,at) values('timer',1,now()+interval '2 days') returning id")
    expect(no(ex2, "insert into reminders(kind,lead_id,at) values('timer',1,now())"), 'второй таймер')
    expect(no(ex1, `insert into reminders(kind,lead_id,at,created_by) values('remind',1,now(),'${boss}')`), 'от чужого имени')
    expect(no(orp, `insert into reminders(kind,task_id,at) values('remind',${hidden},now())`), 'к невидимой задаче')
    expect(no(ex1, `update reminders set fired_at=now()`) && no(ex1, 'select fire_reminders()'), 'служебное доступно')
    as(orp, `update reminders set done_at=now() where id=${T}`)
    expect(sql('select done_at is null from reminders') === 't', 'чужой таймер снял посторонний')
    as(boss, `update reminders set done_at=now() where id=${T}`)
    expect(sql('select done_at is null from reminders') === 'f', 'руководитель не снял')
    sql('delete from reminders')
  })
  await step('Срабатывание: кому, один раз, перенос, закрытые молчат, повтор при сбое Telegram', async () => {
    sql(`insert into tasks(title,type_id,created_by,lead_id) values('Переговоры',${type('Переговоры с партнёром')},'${ex2}',1); insert into task_assignees(task_id,user_id) values(currval(pg_get_serial_sequence('tasks','id')),'${ex2}')`)
    sql(`delete from notifications; insert into reminders(kind,lead_id,user_id,at,text,created_by) values
      ('timer',1,'${ex1}',now()-interval '1 minute','','${ex1}'),('remind',1,'${ex1}',now()-interval '1 minute','Позвонить <директору>','${ex1}'),
      ('remind',1,'${ex1}',now()+interval '1 hour','рано','${ex1}')`)
    tgFail = true; expect((await cron()).sent === 0, 'сбой посчитан отправкой'); tgFail = false
    expect((await cron()).sent === 3, 'не дошло после сбоя')
    expect(tg.filter((m) => m.text.includes('Таймер')).map((m) => m.chat_id).sort().join() === '2,3', 'таймер не тем')
    expect(tg.some((m) => m.text.includes('Позвонить &lt;директору&gt;') && m.text.includes('#leads/1')), 'текст или ссылка')
    expect((await cron()).sent === 0, 'пришло дважды')
    sql("update reminders set at=now()-interval '1 second' where text like 'Позвонить%'"); expect((await cron()).sent === 1, 'после переноса не сработало')
    sql(`update tasks set status='done' where id=${kase}; insert into reminders(kind,task_id,user_id,at) values('timer',${kase},'${ex1}',now()-interval '1 minute'); update leads set result='agreed' where id=2; insert into reminders(kind,lead_id,user_id,at) values('timer',2,'${ex1}',now()-interval '1 minute')`)
    const n = sql("select count(*) from notifications where kind='timer'"); await cron()
    expect(sql("select count(*) from notifications where kind='timer'") === n, 'таймер закрытого сработал')
    sql(`delete from reminders; delete from notifications; update tasks set lead_id=null where lead_id is not null; update leads set result=null; update tasks set status='in_progress' where id=${kase}`); tg.length = 0
  })

  const browser = await chromium.launch()
  const [p, r, m] = await Promise.all([login(browser, 'exec1@test.local'), login(browser, 'orp@test.local'),
    login(browser, 'exec1@test.local', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })])
  const row = (x, t) => x.locator('.page tbody tr', { hasText: t })

  await step('Магазин: таймер на 3 дня и «Позвонить» через 2 дня', async () => {
    await p.goto(BASE + '#leads/1'); await p.click('text=Поставить таймер'); await p.click('.pop .pop-item:has-text("3 дня")')
    await p.locator('.rm-row:has-text("Осталось")').waitFor()
    await p.click('.rm-add'); await p.click('.rm-form .chip-btn:has-text("Через 2 дня")'); await shot(p, 'rm-add')
    await p.click('.rm-form .btn.primary'); await p.locator('.rm-row:has-text("Позвонить")').waitFor(); await shot(p, 'rm-lead')
    expect(sql("select round(extract(epoch from at-now())/86400) from reminders where kind='timer'") === '3', 'срок таймера')
    expect(sql("select extract(hour from at at time zone '" + Intl.DateTimeFormat().resolvedOptions().timeZone + "') from reminders where kind='remind'") === '10', 'час напоминания')
    await p.click('.rm-row button:has-text("Изменить")'); await p.fill('.rm-own input', '5'); await p.click('.rm-own .btn')
    await until(() => sql("select round(extract(epoch from at-now())/86400) from reminders where kind='timer' and done_at is null") === '5', 'свой срок')
    await p.keyboard.press('Escape'); await row(p, 'Уютный дом').locator('.rm-tag').first().waitFor()
  })
  await step('Истёкший таймер: «Пора связаться», колокольчик открывает магазин', async () => {
    sql("update reminders set at=now()-interval '3 hours'"); await cron()
    await p.goto(BASE + '?b#leads'); await p.click('.views button:has-text("Пора связаться")')
    await row(p, 'Уютный дом').locator('.rm-tag.late').first().waitFor(); await shot(p, 'rm-list')
    await p.locator('.header .bell-btn').click(); await p.click('.notif-item:has-text("Таймер закончился")')
    await p.locator('.dialog h2:has-text("Уютный дом")').waitFor()
    await p.click('[title="Снять таймер"]'); await p.locator('text=Таймер не стоит').waitFor()
    await p.click('.rm-row [title="Готово"]'); await until(() => sql('select count(*) from reminders where done_at is null') === '0', 'готово')
  })
  await step('Кейс: таймер и напоминание, видны в списке; у обычной задачи блока нет', async () => {
    await r.goto(BASE + '#task/' + kase); await r.click('text=Поставить таймер'); await r.click('.pop .pop-item:has-text("2 дня")')
    await r.click('.rm-add'); await r.fill('.rm-form > input', 'Перезвонить клиенту'); await r.click('.rm-form .btn.primary')
    await r.locator('.rm-row:has-text("Перезвонить")').waitFor(); await shot(r, 'rm-case')
    await r.goto(BASE + '?c#cases'); await row(r, 'не привезли').locator('.rm-tag').nth(1).waitFor(); await shot(r, 'rm-cases')
    await p.goto(BASE + '#task/' + hidden); await p.locator('.peek .nt-mine').waitFor(); expect(!(await p.locator('.peek .rm').count()), 'блок у обычной задачи')
  })
  await step('Автору: «задача, которую вы поставили, выполнена», из очереди и с другим ответственным', async () => {
    const add = mk('Добавить товары JYSK', type('Добавление товаров'), orp, ex1)
    sql(`insert into task_products(task_id,name,added) values(${add},'Стол',true),(${add},'Стул',false)`); tg.length = 0
    await p.goto(BASE + '#task/' + add); await p.locator('.prop:has-text("Статус") .prop-val button').click(); await p.click('.pop .pop-item:has-text("Завершена") >> nth=0')
    await until(() => tg.some((m) => m.chat_id === 4), 'Telegram автору')
    await p.waitForTimeout(500)
    const mine = tg.filter((m) => m.chat_id === 4)
    expect(mine.length === 1 && mine[0].text.includes('которую вы поставили, выполнена') && mine[0].text.includes('1 из 2'), 'автору: ' + JSON.stringify(mine))
    expect(tg.filter((m) => m.chat_id === 1).length === 1, 'руководителю не одно сообщение')
    expect((await cron()).sent === 0, 'автору второй раз')
    await r.goto(BASE + '?d#mine'); await r.locator('.header .bell-btn').click(); await r.locator('.notif-item:has-text("JYSK"):has-text("выполнена")').waitFor(); await shot(r, 'rm-bell')
    // статус сменили мимо сайта — досылает расписание
    tg.length = 0; const q = mk('Добавить товары из очереди', type('Добавление товаров'), orp, null); sql(`update tasks set status='done' where id=${q}`)
    expect((await cron()).sent === 1 && tg[0].chat_id === 4, 'запасная отправка')
    const own = mk('Своя', type('Другое'), ex1, ex1); as(ex1, `update tasks set status='done' where id=${own}`)
    expect(sql(`select count(*) from notifications where task_id=${own} and kind='task_done'`) === '0', 'себе о своём')
  })
  await step('Телефон', async () => {
    sql(`insert into reminders(kind,lead_id,user_id,at,text,created_by) values('timer',1,'${ex1}',now()+interval '51 hours','','${ex1}'),('remind',1,'${ex2}',now()+interval '1 day','Позвонить, когда директор вернётся из поездки','${ex1}')`)
    await m.goto(BASE + '#leads'); await row(m, 'Уютный дом').locator('.rm-tag').first().waitFor(); await noOverflow(m)
    await m.goto(BASE + '#leads/1'); await m.locator('.rm-row').nth(1).waitFor(); await m.click('.rm-add'); await noOverflow(m); await shot(m, 'mob-rm')
  })
  await browser.close(); fake.close()
  sql('update profiles set telegram_chat_id=null')
  console.log(`\nШагов с ошибкой: ${failed}. Ошибок на странице: ${issues.length}`)
  issues.forEach((i) => console.log(' - ' + i))
  process.exit(failed || issues.length ? 1 : 0)
})()
