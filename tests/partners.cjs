// Автотест выпадающего списка партнёров (та же локальная база и сайт, что в e2e.cjs; запускать не одновременно с ним).
const { chromium } = require('playwright')
const { execFileSync } = require('child_process')
const fs = require('fs')
const BASE = process.env.BASE || 'http://localhost:8888/'
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const SHOTS = process.env.SHOTS || '/tmp/e2e-shots'
fs.mkdirSync(SHOTS, { recursive: true })
const sql = (q) => execFileSync('psql', [DB, '-qtAc', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
let failed = 0
const issues = []
const expect = (c, m) => { if (!c) throw new Error(m) }
const step = async (name, fn) => {
  try { await fn(); console.log('OK  ', name) } catch (e) { failed++; console.log('FAIL', name, '—', e.message.split('\n').slice(0, 3).join(' | ')) }
}
// ждём, пока база придёт в нужное состояние
const until = async (q, want) => {
  let v
  for (let i = 0; i < 40; i++) { v = sql(q); if (v === want) return; await new Promise((r) => setTimeout(r, 100)) }
  throw new Error(`${q} → «${v}», ждали «${want}»`)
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
const noOverflow = async (p) => expect((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 2, 'горизонтальная прокрутка')

;(async () => {
  sql('truncate public.tasks restart identity cascade')
  const boss = sql("select id from profiles where email='boss@test.local'")
  sql(`delete from bot_access where user_id='${boss}'; insert into bot_access(user_id, level) values ('${boss}','answer')`)
  const kase = sql("select id from task_types where grp ilike '%жалоб%' or name='Жалоба клиента' order by id limit 1")
  const add = (title, partner) => sql(`insert into tasks(title,type_id,created_by,in_queue,status,partner) values('${title}',${kase},'${boss}',false,'in_progress',${partner ? `'${partner}'` : 'null'}) returning id`).split('\n')[0]
  const t = add('решить проблему', 'Mstore Khujand')
  add('Другая', 'Новый Магазин 77')
  const partner = `select coalesce(partner,'-') from tasks where id=${t}`
  const browser = await chromium.launch()
  const p = await login(browser, 'boss@test.local')
  const items = p.locator('.pop.combo .pop-item .grow')
  const field = p.locator('.peek .prop-val .combo-field input')
  const open = async () => { await p.goto(`${BASE}?task=${t}`); await field.waitFor(); await field.click(); await p.waitForSelector('.pop.combo') }

  await step('Карточка задачи: у выбранного партнёра открывается весь список, он отмечен и виден', async () => {
    await open()
    await p.waitForTimeout(700)
    expect(await items.count() > 1000, 'в списке ' + await items.count())
    expect(await p.locator('.pop.combo .pop-item.hl').innerText() === 'Mstore Khujand', 'не отмечен текущий')
    expect(await p.locator('.pop.combo .pop-item.hl').evaluate((e) => { const a = e.getBoundingClientRect(), b = e.parentElement.getBoundingClientRect(); return a.top >= b.top && a.bottom <= b.bottom }), 'текущий вне видимой части')
    expect((await items.allInnerTexts()).includes('Новый Магазин 77'), 'нет названия из другой задачи')
    await shot(p, 'partner-open')
  })
  await step('Поиск сужает список, выбор мышью сохраняется', async () => {
    await p.keyboard.type('jys')
    await p.waitForFunction(() => document.querySelectorAll('.pop.combo .pop-item').length < 20)
    await shot(p, 'partner-search')
    await items.first().click(); await until(partner, 'Jysk')
    expect(await p.locator('.pop.combo').count() === 0, 'список не закрылся')
  })
  await step('Стрелки и Enter, «Без партнёра», своё название, Tab без изменений', async () => {
    await open(); await p.keyboard.type('mstore'); await p.keyboard.press('Enter'); await until(partner, 'Mstore Khujand')
    await open(); await p.click('.pop.combo >> text=Без партнёра'); await until(partner, '-')
    await open(); await p.keyboard.type('Совсем новый 88'); await p.waitForSelector('text=В списке такого нет')
    await p.keyboard.press('Tab'); await until(partner, 'Совсем новый 88')
    await open(); await p.keyboard.press('Tab'); await p.waitForTimeout(400)
    expect(sql(partner) === 'Совсем новый 88', 'значение изменилось само')
  })
  await step('«Новая задача»: список открывается, Enter в пустом поле ничего не выбирает', async () => {
    await p.goto(BASE + '?a#home'); await p.click('button:has-text("Новая задача")')
    const f = p.locator('input[placeholder="Например, JYSK"]'); await f.click(); await p.waitForSelector('.pop.combo')
    await p.keyboard.press('Enter'); expect(await f.inputValue() === '', 'выбралось само: ' + await f.inputValue())
    await p.keyboard.type('hi-t'); await p.click('.pop.combo >> text="Hi-Tech"'); expect(await f.inputValue() === 'Hi-Tech', 'не выбралось')
    await p.keyboard.press('Escape')
  })
  await step('«Задача агенту»: тот же список', async () => {
    await p.goto(BASE + '?b#bot'); await p.locator('.views button', { hasText: 'Агент' }).click(); await p.locator('.bot-chips button', { hasText: 'Чат с агентом' }).click(); await p.click('button:has-text("Задача агенту")')
    const f = p.locator('.agent-task-form .combo-field input'); await f.click(); await p.waitForSelector('.pop.combo')
    await shot(p, 'partner-agent')
    await p.keyboard.type('mstore'); await p.click('.pop.combo >> text="Mstore Khujand"'); expect(await f.inputValue() === 'Mstore Khujand', 'не выбралось')
  })
  await step('Телефон: список открывается, страница не шире экрана', async () => {
    const m = await login(browser, 'boss@test.local', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await m.goto(`${BASE}?task=${t}`); await m.locator('.peek .combo-field input').tap(); await m.waitForSelector('.pop.combo'); await noOverflow(m)
    await shot(m, 'partner-phone')
  })
  await browser.close()
  console.log(`\nШагов с ошибкой: ${failed}. Ошибок страницы: ${issues.length}`); issues.forEach((i) => console.log(i))
  process.exit(failed || issues.length ? 1 : 0)
})()
