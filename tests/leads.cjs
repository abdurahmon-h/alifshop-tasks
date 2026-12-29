// Автотест раздела «Будущие партнёры» (та же локальная база и сайт, что в e2e.cjs; запускать не одновременно с ним).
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
  sql('truncate public.tasks, public.leads, public.lead_lists restart identity cascade')
  const id = Object.fromEntries(sql("select email||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const [boss, ex1, ex2, orp] = ['boss', 'exec1', 'exec2', 'orp'].map((x) => id[`${x}@test.local`])
  const talk = sql("select id from task_types where name='Переговоры с партнёром'")
  const as = (u, q) => sql(`begin; set local role authenticated; select set_config('request.jwt.claims','{"sub":"${u}","role":"authenticated"}',true); ${q}; commit`).split('\n').slice(1).join('')
  const no = (u, q, re) => { try { as(u, q) } catch (e) { return re ? re.test(e.stderr) : true } return false }

  await step('База: права, занятый магазин, итог', async () => {
    const L = as(ex1, "insert into lead_lists(name) values('Тест') returning id")
    const M = as(ex1, `insert into leads(list_id,name,phone) values(${L},'Магазин А','+992 1') returning id`)
    expect(no(ex1, `insert into leads(list_id,name,created_by) values(${L},'x','${boss}')`), 'можно добавить от чужого имени')
    expect(no(ex2, `update leads set created_by='${ex2}'`), 'можно сменить автора')
    expect(no(boss, `delete from lead_lists where id=${L}`), 'удалился непустой лист')
    as(ex2, `delete from leads where id=${M}`)
    expect(sql('select count(*) from leads') === '1', 'чужой магазин удалил не руководитель')
    expect(sql("select has_table_privilege('anon','leads','select') or has_function_privilege('anon','lead_tasks()','execute')") === 'f', 'доступ без входа')
    expect(no(orp, `select take_lead(${M},'t',${talk},null,null,'${ex1}')`, /руководитель или исполнитель/), 'ОРП назначил другого')
    const T = as(orp, `select take_lead(${M},'Переговоры',${talk},null,'обсудить')`)
    expect(sql(`select in_queue||'|'||lead_id||'|'||partner||'|'||(select user_id from task_assignees where task_id=${T}) from tasks where id=${T}`) === `false|${M}|Магазин А|${orp}`, 'задача создана не так')
    expect(no(ex1, `select take_lead(${M},'ещё',${talk})`, /уже в работе/), 'магазин взяли дважды')
    expect(as(ex1, 'select count(*) from lead_tasks()') === '1', 'коллега не видит, что магазин занят')
    as(orp, `update tasks set status='done' where id=${T}`); as(ex1, `update leads set result='refused'`)
    as(ex1, `select take_lead(${M},'снова',${talk})`)
    expect(sql('select result is null from leads') === 't', 'итог «отказ» не сбросился')
    sql('delete from leads'); expect(sql('select count(*) from tasks where lead_id is null') === '2', 'задачи пропали вместе с магазином')
    sql('truncate public.tasks, public.leads, public.lead_lists restart identity cascade')
  })

  const browser = await chromium.launch()
  const [p, b, r, m] = await Promise.all([
    login(browser, 'exec1@test.local'), login(browser, 'boss@test.local'), login(browser, 'orp@test.local'),
    login(browser, 'exec1@test.local', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }),
  ])
  const dlg = (x) => x.locator('.dialog')
  const row = (x, t) => x.locator('.ld-page tbody tr', { hasText: t })
  const gone = (x) => dlg(x).waitFor({ state: 'detached' })

  await step('Пустой раздел, первый магазин в новом листе', async () => {
    await p.click('.nav a[href="#leads"]'); await p.waitForSelector('text=Магазинов пока нет'); await shot(p, 'leads-empty')
    await p.click('.page-head .btn.primary')
    await p.getByLabel('Название магазина').fill('Olami Bolo')
    await p.getByLabel('Название нового листа').fill('Детские товары')
    await p.getByLabel('Категория товаров').fill('Коляски, игрушки')
    await p.getByLabel('Адрес').fill('Душанбе, пр. Рудаки 70')
    await p.getByLabel('Контактное лицо').fill('Фаррух, директор')
    await p.getByLabel('Телефон').fill('+992 90 123 45 67')
    await p.getByLabel('Ссылка').fill('instagram.com/olamibolo')
    await dlg(p).locator('button.primary').click(); await gone(p)
    await row(p, 'Olami Bolo').waitFor()
    expect((await p.getAttribute('.ld-line a[href^=tel]', 'href')) === 'tel:+992901234567', 'телефон')
    expect((await p.getAttribute('.ld-line a[target]', 'href')) === 'https://instagram.com/olamibolo', 'ссылка')
  })
  await step('Вставка таблицы: заголовки в любом порядке, повторы и действующие партнёры', async () => {
    await p.click('button:has-text("Вставить таблицу")')
    await dlg(p).locator('select').selectOption('new'); await p.getByLabel('Название нового листа').fill('Электроника')
    await dlg(p).locator('textarea').fill('Категория товаров\tМагазин\tКонтактный телефон\tАдрес магазина\tСсылка\tКонтакт\nСмартфоны\tDemo Phone\t+992 91 000 11 22, 93 000 11 22\tХуджанд, ТЦ Анис\tjavascript:alert(1)\tЗафар\nТехника\tDemo Techno\t\tДушанбе, Корвон\t\t\nТехника\tdemo techno\t\t\t\t\nТехника\tJysk\t\t\t\t\nИгрушки\tOLAMI  bolo\t\t\t\t')
    await dlg(p).locator('text=Повторы пропустим: 2').waitFor(); await dlg(p).locator('text=действующих партнёров: 1').waitFor()
    await shot(p, 'leads-paste')
    await dlg(p).locator('button.primary').click(); await gone(p)
    expect(sql("select phone||'|'||address||'|'||person||'|'||goods from leads where name='Demo Phone'") === '+992 91 000 11 22, 93 000 11 22|Худжанд, ТЦ Анис|Зафар|Смартфоны', 'колонки перепутались')
    expect(sql('select count(*) from leads') === '4', 'не то число магазинов')
    expect(!(await row(p, 'Demo Phone').locator('a').count()), 'опасная или неверная ссылка кликается')
  })
  await step('Вставка без заголовков и список одних названий', async () => {
    await p.click('button:has-text("Вставить таблицу")')
    await dlg(p).locator('select').selectOption({ label: 'Электроника' })
    await dlg(p).locator('textarea').fill('Магазин 17\nСклад №3, левый берег')
    await dlg(p).locator('button.primary').waitFor()
    await dlg(p).locator('textarea').fill('Магазин у дома\tБохтар\tСаид\t907001122')
    await dlg(p).locator('button.primary:has-text("1")').click(); await gone(p)
    expect(sql("select address||person||phone from leads where name='Магазин у дома'") === 'БохтарСаид907001122', 'порядок колонок')
  })
  await step('Листы, поиск и фильтры', async () => {
    await p.click('.ld-lists button:has-text("Детские товары")'); expect((await p.locator('.ld-page tbody tr').count()) === 1, 'лист')
    await p.click('.ld-lists button:has-text("Все листы")')
    await p.fill('.ld-page .toolbar input', 'корвон'); expect((await p.locator('.ld-page tbody tr').count()) === 1, 'поиск по адресу')
    await p.fill('.ld-page .toolbar input', '')
  })
  await step('«Взять в задачи»: задача на доске, магазин занят для всех', async () => {
    await r.goto(BASE + '#leads'); await row(r, 'Olami Bolo').locator('button:has-text("Взять")').waitFor()
    await row(p, 'Olami Bolo').locator('button:has-text("Взять")').click()
    await p.getByLabel('Комментарий').fill('Обсудить рассрочку'); await shot(p, 'leads-take')
    await dlg(p).locator('button.primary').click(); await gone(p)
    await row(p, 'Olami Bolo').locator('text=В работе').waitFor()
    const d = sql('select description from tasks')
    expect(d.includes('Обсудить рассрочку') && d.includes('+992 90 123 45 67') && d.includes('Рудаки'), 'описание: ' + d)
    // у коллеги страница ещё старая — база не даёт взять второй раз
    await row(r, 'Olami Bolo').locator('button:has-text("Взять")').click(); await dlg(r).locator('button.primary').click()
    await dlg(r).locator('.error:has-text("уже в работе")').waitFor()
    await r.reload(); await row(r, 'Olami Bolo').locator('text=Анна Петрова').waitFor()
    expect(!(await row(r, 'Olami Bolo').locator('.ld-act button').count()), 'у ОРП кнопка на чужую задачу')
    await p.goto(BASE + '#board'); await p.locator('text=Переговоры: Olami Bolo').first().click()
    await p.click('text=Карточка будущего партнёра'); await dlg(p).locator('text=Задачи по магазину').waitFor()
    expect(!(await p.locator('.peek').count()), 'задача осталась поверх магазина')
    await shot(p, 'leads-card'); await p.keyboard.press('Escape'); await gone(p)
  })
  await step('ОРП берёт себе, руководитель назначает другому', async () => {
    await row(r, 'Demo Techno').locator('button:has-text("Взять")').click(); expect(!(await r.locator('.ld-whom').count()), 'ОРП видит выбор людей')
    await dlg(r).locator('button.primary').click(); await gone(r)
    await r.goto(BASE + '#mine'); await r.waitForSelector('text=Переговоры: Demo Techno')
    await b.goto(BASE + '#leads'); await row(b, 'Demo Phone').locator('button:has-text("Взять")').click()
    await b.locator('.ld-whom .link').click(); await b.locator('.pop .pop-item:has-text("Ольга")').click()
    await dlg(b).locator('button.primary').click(); await gone(b)
    expect(sql("select user_id from task_assignees a join tasks t on t.id=a.task_id where t.partner='Demo Phone'") === ex2, 'назначено не тому')
    expect(sql(`select count(*) from notifications where user_id='${ex2}' and kind='assigned'`) !== '0', 'нет уведомления')
  })
  await step('Итог переговоров, правка и удаление', async () => {
    sql("update tasks set status='done' where partner='Olami Bolo'")
    await p.goto(BASE + '?x=1#leads'); await row(p, 'Olami Bolo').locator('text=Задача закрыта').waitFor()
    await p.locator('.ld-name:has-text("Olami Bolo")').click()
    await dlg(p).locator('.views button:has-text("Договорились")').click(); await dlg(p).locator('button:has-text("Сохранить")').click(); await gone(p)
    expect(sql("select result from leads where name='Olami Bolo'") === 'agreed', 'итог не сохранился')
    await p.locator('.ld-name:has-text("Магазин у дома")').click(); await dlg(p).locator('[title="Удалить магазин"]').click()
    await dlg(p).locator('button.danger').click(); await gone(p)
    expect(sql("select count(*) from leads where name='Магазин у дома'") === '0', 'не удалился')
  })
  await step('Лист: переименовать; непустой не удаляется', async () => {
    await p.click('.ld-lists button:has-text("Электроника")'); await p.click('[title="Действия с листом"]'); await p.click('text=Переименовать лист')
    await dlg(p).locator('input').fill('детские товары'); await dlg(p).locator('button.primary').click(); await dlg(p).locator('text=уже есть').waitFor()
    await dlg(p).locator('input').fill('Телефоны и техника'); await dlg(p).locator('button.primary').click(); await gone(p)
    await p.click('[title="Действия с листом"]'); await p.click('text=Удалить лист'); await dlg(p).locator('button.danger').click()
    await dlg(p).locator('text=В листе есть магазины').waitFor(); await p.keyboard.press('Escape')
    await p.click('.ld-lists button:has-text("Все листы")')
  })
  await step('Снимки: компьютер, тёмная тема, телефон', async () => {
    await noOverflow(p); await p.waitForTimeout(2800); await shot(p, 'leads')
    await p.evaluate(() => localStorage.setItem('theme', 'dark')); await p.reload(); await row(p, 'Olami Bolo').waitFor(); await shot(p, 'leads-dark')
    await m.goto(BASE + '#leads'); await row(m, 'Olami Bolo').waitFor(); await noOverflow(m); await shot(m, 'mob-leads')
    await m.locator('.ld-name').first().click(); await dlg(m).waitFor(); await noOverflow(m); await shot(m, 'mob-lead')
  })
  await browser.close()
  console.log(`\nШагов с ошибкой: ${failed}. Ошибок на странице: ${issues.length}`)
  issues.forEach((i) => console.log(' - ' + i))
  process.exit(failed || issues.length ? 1 : 0)
})()
