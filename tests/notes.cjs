// Автотест раздела «Заметки» (та же локальная база и сайт, что в e2e.cjs; запускать не одновременно с ним).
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
  sql('truncate public.tasks, public.notes restart identity cascade')
  const id = Object.fromEntries(sql("select email||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const [boss, ex1, ex2, orp] = ['boss', 'exec1', 'exec2', 'orp'].map((x) => id[`${x}@test.local`])
  const type = sql('select id from task_types order by sort limit 1')
  const task = (title, by, who, status = 'in_progress') => {
    const t = sql(`insert into tasks(title,type_id,created_by,in_queue,status,closed_at) values('${title}',${type},'${by}',false,'${status}',${status === 'done' ? 'now()' : 'null'}) returning id`).split('\n')[0]
    if (who) sql(`insert into task_assignees(task_id,user_id) values(${t},'${who}')`)
    return t
  }
  const mine = task('Подключить партнёра Beauty Pro', boss, ex1)
  const photo = task('Загрузить фото Smart Store', boss, ex1)
  const closed = task('Новая категория', boss, ex1, 'done')
  const foreign = task('Чужая задача Ольги', boss, ex2)

  await step('База: чужие заметки не видны и не правятся, даже руководителю', async () => {
    sql(`insert into notes(user_id,title,task_id) values('${ex1}','секрет',${mine})`)
    const as = (u, q) => sql(`begin; set local role authenticated; select set_config('request.jwt.claims','{"sub":"${u}","role":"authenticated"}',true); ${q}; commit`).split('\n').slice(1).join('')
    const no = (u, q) => { try { as(u, q) } catch { return true } return false }
    expect(as(ex1, 'select count(*) from notes') === '1', 'автор не видит свою')
    for (const u of [boss, ex2, orp]) {
      expect(as(u, 'select count(*) from notes') === '0', 'видит чужую')
      as(u, "update notes set title='взлом'"); as(u, 'delete from notes')
    }
    expect(sql('select title from notes') === 'секрет', 'чужую изменили')
    expect(no(boss, `insert into notes(user_id,title) values('${ex1}','x')`), 'можно создать от чужого имени')
    expect(no(ex1, `update notes set user_id='${boss}'`), 'можно передать другому')
    expect(no(orp, `insert into notes(title,task_id) values('x',${foreign})`), 'привязка к невидимой задаче')
    expect(sql("select has_table_privilege('anon','notes','select')") === 'f', 'доступ без входа')
    sql('delete from notes')
  })

  const browser = await chromium.launch()
  const [p, b, r, m] = await Promise.all([
    login(browser, 'exec1@test.local'), login(browser, 'boss@test.local'), login(browser, 'orp@test.local'),
    login(browser, 'exec1@test.local', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }),
  ])
  const dlg = p.locator('.nt-dlg')

  await step('Пустой раздел и быстрая запись по Enter', async () => {
    await p.goto(BASE + '#notes'); await p.waitForSelector('text=Заметок пока нет')
    await p.fill('.nt-quick input', 'Спросить на планёрке про категории'); await p.keyboard.press('Enter')
    await p.waitForSelector('.note')
    expect((await p.inputValue('.nt-quick input')) === '', 'поле не очистилось')
  })
  await step('Новая заметка со списком, цветом, закреплением и задачей', async () => {
    await p.click('.nt-page .page-head .btn.primary')
    await dlg.locator('.nt-title').fill('Что спросить у Beauty Pro')
    await dlg.locator('.nt-text').fill('Созвон в среду в 15:00')
    await dlg.getByRole('button', { name: 'Список', exact: true }).click()
    await p.keyboard.type('Договор подписан?'); await p.keyboard.press('Enter')
    await p.keyboard.type('Кто пришлёт прайс'); await p.keyboard.press('Enter')
    await dlg.locator('.nt-ck input[type=checkbox]').first().check()
    await dlg.getByRole('button', { name: 'Жёлтый' }).click()
    await dlg.getByRole('button', { name: 'Закрепить' }).click()
    await dlg.getByRole('button', { name: 'К задаче' }).click()
    await p.waitForSelector('.nt-pick .pop-item')
    const list = await p.locator('.nt-pick').innerText()
    expect(list.includes('Beauty Pro') && list.includes('Новая категория') && !list.includes('Чужая'), 'в списке не те задачи: ' + list)
    await shot(p, 'notes-pick')
    await p.fill('.nt-pick input', 'beauty'); await p.waitForFunction(() => document.querySelectorAll('.nt-pick .pop-item').length === 1)
    await p.click('.nt-pick .pop-item')
    await shot(p, 'notes-edit')
    await dlg.getByRole('button', { name: 'Готово' }).click(); await dlg.waitFor({ state: 'detached' })
    expect(sql("select count(*) from notes where title like 'Что%'") === '1', 'задвоилась')
    expect(sql("select color||pinned||task_id||jsonb_array_length(items)||(items->0->>'done') from notes where title like 'Что%'") === `yellowtrue${mine}2true`, 'сохранилось не всё')
  })
  await step('Галочка на карточке, фильтры и поиск', async () => {
    await p.locator('.note .nt-ck input').nth(1).check()
    await until("select items->1->>'done' from notes where title like 'Что%'", 'true')
    expect(!(await dlg.count()), 'галочка открыла заметку')
    await p.click('.views button:has-text("Без задачи")'); expect((await p.locator('.note').count()) === 1, 'фильтр')
    await p.click('.views button:has-text("Все")')
    await p.fill('.nt-bar input', 'прайс'); expect((await p.locator('.note').count()) === 1, 'поиск по пунктам')
    await p.fill('.nt-bar input', '')
  })
  await step('Esc закрывает сначала выбор задачи, потом заметку; пустая не создаётся', async () => {
    const n = sql('select count(*) from notes')
    await p.click('.nt-quick button:has-text("К задаче")'); await p.waitForSelector('.nt-pick')
    await p.keyboard.press('Escape'); await p.waitForSelector('.nt-pick', { state: 'detached' })
    expect(await dlg.count(), 'закрылась вся заметка')
    await dlg.locator('.nt-title').click()
    await p.keyboard.press('Escape'); await dlg.waitFor({ state: 'detached' })
    expect(sql('select count(*) from notes') === n, 'создалась пустая')
  })
  await step('Сбой сети: окно не закрывается, текст не теряется', async () => {
    await p.route('**/rest/v1/notes*', (x) => (x.request().method() === 'POST' ? x.abort() : x.continue()))
    await p.click('.nt-page .page-head .btn.primary'); await dlg.locator('.nt-text').fill('Важный текст')
    await dlg.getByRole('button', { name: 'Готово' }).click()
    await p.waitForSelector('.toast.err')
    expect((await dlg.locator('.nt-text').inputValue()) === 'Важный текст', 'текст потерян')
    await p.unroute('**/rest/v1/notes*')
    await dlg.getByRole('button', { name: 'Готово' }).click(); await dlg.waitFor({ state: 'detached' })
    await until("select count(*) from notes where body='Важный текст'", '1')
  })
  await step('Удаление с подтверждением', async () => {
    await p.locator('.note:has-text("Важный текст")').click()
    await dlg.getByRole('button', { name: 'Удалить заметку' }).click()
    await p.click('.dialog button:has-text("Удалить")'); await dlg.waitFor({ state: 'detached' })
    await until("select count(*) from notes where body='Важный текст'", '0')
  })
  await step('Внутри задачи: видна автору, добавляется, руководителю не видна', async () => {
    await p.locator('.note .nt-task-main').first().click()
    await p.waitForSelector('.nt-mine .note:has-text("Что спросить")')
    await p.fill('.nt-mine .nt-quick input', 'Писать в Telegram'); await p.keyboard.press('Enter')
    await p.waitForSelector('.nt-mine .note:has-text("Писать в Telegram")')
    await until(`select count(*) from notes where task_id=${mine}`, '2')
    await p.locator('.nt-mine').scrollIntoViewIfNeeded(); await shot(p, 'notes-task')
    await p.locator('.nt-mine .nt-open').first().click(); await dlg.waitFor()
    await p.keyboard.press('Escape'); await dlg.waitFor({ state: 'detached' })
    expect(await p.locator('.peek').count(), 'вместе с заметкой закрылась задача')
    await b.goto(BASE + '#task/' + mine); await b.waitForSelector('.nt-mine'); await b.waitForTimeout(500)
    expect(!(await b.locator('.nt-mine .note').count()), 'руководитель видит чужую заметку')
  })
  await step('Потеря доступа и удаление задачи не ломают заметку', async () => {
    sql(`insert into notes(user_id,title,task_id) values('${orp}','Про чужую',${foreign})`)
    await r.goto(BASE + '#notes'); await r.waitForSelector('.note:has-text("Задача недоступна")')
    await r.locator('.note .nt-open').click()
    await r.locator('.nt-dlg .nt-text').fill('дописал'); await r.locator('.nt-dlg button:has-text("Готово")').click()
    await until("select body from notes where title='Про чужую'", 'дописал')
    sql(`delete from task_assignees where task_id=${foreign}`)
    // так же, как это делает сайт: в корзину и удалить навсегда
    sql(`begin; set local role authenticated; select set_config('request.jwt.claims','{"sub":"${boss}","role":"authenticated"}',true); select set_task_bin(${foreign},'trash'); select purge_task(${foreign}); commit`)
    expect(sql("select task_id is null from notes where title='Про чужую'") === 't', 'заметка пропала или осталась привязка')
    await r.goto(BASE + '#'); await r.waitForTimeout(300)
    expect((await r.locator('.nav a.active').innerText()).includes('Мои заявки'), 'у ОРП сменился первый раздел')
  })

  sql(`insert into notes(user_id,title,body,color,task_id,pinned) values
    ('${ex1}','Smart Store: чего не хватает','Нет фото у 6 моделей: чайники и блендеры. Обещали прислать до пятницы в общий чат.','blue',${photo},false),
    ('${ex1}','Ответ партнёру, когда нет фото','Здравствуйте! Товар добавим сразу, как получим 3–6 фото на светлом фоне. Можно прислать архивом или ссылкой на диск.','white',null,true),
    ('${ex1}','Идея для баннера','Диван крупно, цена слева.','pink',null,false),
    ('${ex1}','Как назвали категорию','Остановились на «Автокресла и бустеры».','green',${closed},false),
    ('${ex1}','ОченьДлинноеСловоБезПробелов${'абвгд'.repeat(12)}','${'строка '.repeat(150)}','violet',null,false)`)
  await step('Снимки: светлая и тёмная тема', async () => {
    await p.goto(BASE + '?x=1#notes'); await p.waitForSelector('.note'); await noOverflow(p); await shot(p, 'notes')
    await p.evaluate(() => localStorage.setItem('theme', 'dark')); await p.reload(); await p.waitForSelector('.note'); await shot(p, 'notes-dark')
    await p.locator('.note .nt-open').first().click(); await dlg.waitFor(); await shot(p, 'notes-dark-edit')
  })
  await step('Телефон: список, заметка на весь экран, шторка задач, блок в задаче', async () => {
    await m.goto(BASE + '#notes'); await m.waitForSelector('.note'); await noOverflow(m); await shot(m, 'mob-notes')
    await m.locator('.note:has-text("Идея для баннера")').click(); await m.waitForSelector('.nt-dlg'); await shot(m, 'mob-note')
    await m.locator('.nt-dlg button:has-text("К задаче")').click(); await m.waitForSelector('.nt-pick .pop-item'); await noOverflow(m); await shot(m, 'mob-pick')
    await m.locator('.nt-pick .pop-item').first().click(); await m.locator('.nt-dlg button:has-text("Назад")').click()
    await m.waitForSelector('.nt-dlg', { state: 'detached' })
    expect(sql("select task_id is not null from notes where title='Идея для баннера'") === 't', 'не привязалась')
    await m.goto(BASE + '#task/' + mine); await m.waitForSelector('.nt-mine .note'); await noOverflow(m)
    await m.locator('.nt-mine').scrollIntoViewIfNeeded(); await shot(m, 'mob-task-notes')
  })
  await browser.close()
  console.log(`\nШагов с ошибкой: ${failed}. Ошибок на странице: ${issues.length}`)
  issues.forEach((i) => console.log(' - ' + i))
  process.exit(failed || issues.length ? 1 : 0)
})()
