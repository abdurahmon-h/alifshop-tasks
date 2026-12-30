// Автотест раздела «Уведомления» и колокольчика (база и сайт — как в e2e.cjs).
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
  const id = Object.fromEntries(sql("select email||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const [ex1, ex2] = ['exec1', 'exec2'].map((x) => id[`${x}@test.local`])
  sql(`truncate public.tasks, public.notifications restart identity cascade;
    insert into notifications(user_id,kind,text,created_at,read_at) select '${ex1}','quest','Старое '||g, now()-g*interval '1 hour', now() from generate_series(1,60) g;
    insert into notifications(user_id,kind,text,created_at) values('${ex1}','quest','Новое А',now()-interval '1 minute'),('${ex1}','quest','Новое Б',now()-interval '2 minutes'),('${ex2}','quest','Чужое',now())`)
  const until = async (fn, what) => { for (let i = 0; i < 50; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)) } throw new Error('не дождались: ' + what) }
  const browser = await chromium.launch()
  const [p, m] = await Promise.all([login(browser, 'exec1@test.local'), login(browser, 'exec1@test.local', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })])
  const bell = p.locator('.header .bell-btn')

  await step('Колокольчик: только непрочитанные, открытое уходит, ссылка ведёт в раздел', async () => {
    await until(async () => (await p.locator('.header .bell-cnt').textContent()) === '2', 'счётчик 2')
    await bell.click(); await p.waitForSelector('.notif .notif-item'); await shot(p, 'nf-bell')
    expect(await p.locator('.notif .notif-item').count() === 2 && !(await p.locator('.notif:has-text("Старое")').count()), 'в колокольчике прочитанные')
    await p.click('.notif .notif-item:has-text("Новое Б")')
    await until(async () => (await p.locator('.header .bell-cnt').textContent()) === '1', 'счётчик 1')
    await bell.click(); await p.waitForSelector('.notif .notif-item'); expect(await p.locator('.notif .notif-item').count() === 1, 'прочитанное осталось')
    await p.click('.notif-all'); await p.waitForSelector('.notif-page')
  })
  await step('Раздел: новые, прочитанные, «Показать ещё», чужих нет', async () => {
    const items = p.locator('.notif-list .notif-item')
    await until(async () => await items.count() === 1, 'одно новое'); await shot(p, 'nf-new')
    await p.click('.notif-page .views button:has-text("Прочитанные")'); await until(async () => await items.count() === 50, '50 прочитанных'); await shot(p, 'nf-read')
    await p.click('.notif-list .notif-all:has-text("осталось 11")'); await until(async () => await items.count() === 61, 'все 61')
    expect(!(await p.locator('.notif-page:has-text("Чужое")').count()), 'видно чужое')
  })
  await step('«Прочитать все»: колокольчик пустеет, пришедшее позже остаётся новым', async () => {
    await p.click('.notif-page .views button:has-text("Новые")'); await p.waitForSelector('.notif-list .notif-item')
    sql(`insert into notifications(user_id,kind,text) values('${ex1}','quest','Позже')`)
    await p.click('.notif-page .page-head .btn'); await p.waitForSelector('.notif-list .notif-item:has-text("Позже")')
    expect(await p.locator('.notif-list .notif-item').count() === 1, 'прочитано не то')
    await p.click('.notif-page .page-head .btn'); await p.waitForSelector('text=Новых уведомлений нет')
    await until(async () => !(await p.locator('.header .bell-cnt').count()), 'счётчик пропал')
    await bell.click(); await p.waitForSelector('.notif-empty'); await shot(p, 'nf-empty')
    expect(sql(`select count(*) from notifications where user_id='${ex2}' and read_at is null`) === '1', 'прочитано чужое')
  })
  await step('Телефон', async () => {
    await m.goto(BASE + '#notifications'); await m.click('.notif-page .views button:has-text("Прочитанные")'); await m.waitForSelector('.notif-list'); await noOverflow(m); await shot(m, 'mob-nf')
  })
  await browser.close()
  console.log(`\nШагов с ошибкой: ${failed}. Ошибок на странице: ${issues.length}`)
  issues.forEach((i) => console.log(' - ' + i))
  process.exit(failed || issues.length ? 1 : 0)
})()
