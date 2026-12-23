// Сквозной автотест на локальном Supabase (см. tests/README.md).
// Запуск: node tests/e2e.cjs   (сайт должен работать на http://localhost:8888)
const { chromium } = require('playwright')
const { execSync } = require('child_process')
const BASE = process.env.BASE || 'http://localhost:8888/'
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const PASS = 'Test12345!'
const sql = (q) => execSync(`psql "${DB}" -tAc ${JSON.stringify(q)}`).toString().trim()
const issues = []
let failed = 0
const SHOTS = process.env.SHOTS || '/tmp/e2e-shots'
execSync(`mkdir -p ${SHOTS}`)

async function login(browser, email, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts })
  const page = await ctx.newPage()
  page.on('console', (m) => m.type() === 'error' && !/notify|Failed to load resource/.test(m.text()) && issues.push(`[${email}] console: ${m.text().slice(0, 300)}`))
  page.on('pageerror', (e) => issues.push(`[${email}] pageerror: ${e.message}`))
  page.on('response', (r) => r.status() >= 400 && issues.push(`[${email}] HTTP ${r.status()} ${r.request().method()} ${r.url().replace(/\?.*/, '').slice(0, 120)}`))
  page.on('dialog', (d) => (issues.push(`[${email}] native dialog: ${d.message()}`), d.dismiss()))
  await page.goto(BASE)
  await page.fill('input[type=email]', email)
  await page.fill('input[type=password]', PASS)
  await page.click('button:has-text("Войти")')
  await page.waitForSelector('.sidebar', { timeout: 10000 })
  return page
}
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/${n}.png` })
async function step(name, fn) {
  try {
    await fn()
    console.log('OK  ', name)
  } catch (e) {
    failed++
    console.log('FAIL', name, '—', e.message.split('\n')[0])
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg)
}
const wait = (p, ms = 700) => p.waitForTimeout(ms)
async function noOverflow(p, name) {
  const o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  if (o > 2) issues.push(`[mobile] горизонтальная прокрутка на «${name}»: +${o}px`)
}
async function pickPerson(p, scope, name) {
  await scope.locator('.pop-wrap .link').first().click()
  await p.locator('.pop .pop-item', { hasText: name }).first().click()
}

;(async () => {
  sql("truncate public.tasks restart identity cascade; delete from public.goals; delete from public.kudos; delete from auth.users where email='new@test.local'; delete from public.task_types where name='Тестовый тип'")
  const ids = Object.fromEntries(sql("select email||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const browser = await chromium.launch()

  // ---------- ОРП (пользователь) ----------
  const r = await login(browser, 'orp@test.local')
  await step('ОРП: видит только свои разделы', async () => {
    const nav = await r.locator('.sidebar .nav a').allInnerTexts()
    expect(!nav.some((n) => /Очередь|Доска|Команда/.test(n)), 'лишние разделы: ' + nav.join(','))
  })
  await step('ОРП: создаёт заявку с товарами', async () => {
    await r.goto(BASE + '#new'); await wait(r)
    await r.click('.chip-btn:has-text("Контент")')
    await r.click('.type-opt:has-text("Добавление товаров")')
    await r.fill('input[placeholder="Например, JYSK"]', 'JYSK'); await r.keyboard.press('Escape')
    await r.locator('label.field:has-text("Категория товара") input').fill('Мебель')
    await r.locator('label.field:has-text("Количество моделей") input').fill('3')
    await r.click('.btn.ghost:has-text("Товар")')
    await r.locator('.prod-table textarea[placeholder="Название товара"]').first().fill('Стул Тест')
    await r.locator('.prod-table input[placeholder="SKU"]').first().fill('SKU-1')
    await r.click('button:has-text("Отправить в очередь")'); await wait(r, 1200)
    await shot(r, 'r-done')
    expect(await r.locator('text=отправлена в очередь').count(), 'нет сообщения об успехе')
    expect(sql("select count(*) from tasks where in_queue and partner='JYSK'") === '1', 'задача не в базе')
    expect(sql('select count(*) from task_products') === '1', 'товар не сохранён')
  })
  await step('ОРП: правит свою заявку в очереди (товары, чек-лист)', async () => {
    await r.goto(BASE + '#mine'); await wait(r)
    await r.locator('.tbl tbody tr').first().click(); await r.waitForSelector('.peek'); await wait(r)
    await shot(r, 'r-panel')
    await r.click('.peek .btn.ghost:has-text("Товар")')
    await r.locator('.peek .prod-table textarea[placeholder="Название товара"]').last().fill('Стол Тест')
    await r.locator('.peek .prod-table input[placeholder="SKU"]').last().click(); await wait(r, 900)
    expect(sql('select count(*) from task_products') === '2', 'второй товар не сохранился: ' + sql('select count(*) from task_products'))
    await r.locator('.peek input[placeholder^="Добавить пункт"]').fill('Проверить фото')
    await r.keyboard.press('Enter'); await wait(r, 800)
    expect(sql('select count(*) from task_checklist') === '1', 'пункт чек-листа не сохранён')
    await r.keyboard.press('Escape'); await wait(r, 300)
    expect((await r.locator('.peek').count()) === 0, 'панель не закрылась по Esc')
  })
  await step('ОРП: не открывает чужие разделы', async () => {
    await r.goto(BASE + '#queue'); await wait(r)
    expect(!(await r.locator('h1:has-text("очередь")').count()), 'ОРП видит очередь')
  })

  // ---------- Руководитель ----------
  const m = await login(browser, 'boss@test.local')
  await step('Руководитель: очередь и назначение двух людей', async () => {
    await m.goto(BASE + '#queue'); await wait(m, 1000); await shot(m, 'm-queue')
    const row = m.locator('.tbl tbody tr').first()
    await row.locator('.chip-btn .link').click()
    await m.locator('.pop .pop-item', { hasText: 'Ivan' }).click()
    await m.locator('.pop .pop-item', { hasText: 'Olga' }).click()
    await m.mouse.click(5, 5)
    await row.locator('button:has-text("Назначить")').click(); await wait(m, 1200)
    expect(sql('select count(*) from task_assignees') === '2', 'назначение не сохранилось')
    expect(sql('select in_queue from tasks where id=1') === 'f', 'задача осталась в очереди')
  })
  await step('Руководитель: новая задача «Аналитика» сразу на исполнителя', async () => {
    await m.click('.side-new .btn'); await m.waitForSelector('.dialog')
    await m.click('.dialog .chip-btn:has-text("Аналитика")')
    await m.click('.dialog .type-opt:has-text("Отчёт или аналитика")')
    await m.fill('.dialog input[placeholder="Что нужно сделать?"]', 'Отчёт по продажам за неделю')
    await m.click('.dialog .chip-btn:has-text("Сразу назначить")')
    await pickPerson(m, m.locator('.dialog'), 'Ivan')
    await m.locator('.dialog h2').click()
    await m.click('.dialog button:has-text("Создать задачу")'); await wait(m, 1500)
    expect(sql("select count(*) from tasks where title='Отчёт по продажам за неделю' and not in_queue") === '1', 'задача не создана или в очереди')
    expect(await m.locator('.peek').count(), 'панель новой задачи не открылась')
  })
  await step('Руководитель: правит задачу в панели без кнопки «Сохранить»', async () => {
    await m.locator('.prop:has-text("Приоритет") .link').click()
    await m.locator('.pop .pop-item', { hasText: 'Высокий' }).click(); await wait(m, 800)
    expect(sql('select priority from tasks where id=2') === 'high', 'приоритет не сохранился')
    const title = m.locator('.peek .title-edit')
    await title.fill('Отчёт по продажам за неделю (декабрь)'); await m.locator('.peek .desc-edit').click()
    await m.locator('.peek .desc-edit').fill('Нужны данные по категориям'); await m.locator('.peek .page-icon').click(); await wait(m, 800)
    expect(sql('select title from tasks where id=2').includes('декабрь'), 'название не сохранилось')
    expect(sql('select description from tasks where id=2') === 'Нужны данные по категориям', 'описание не сохранилось')
    await m.locator('.peek input[placeholder^="Добавить пункт"]').fill('Выгрузить данные')
    await m.keyboard.press('Enter'); await wait(m, 700)
    await m.locator('.peek .check-item input[type=checkbox]').first().check(); await wait(m, 700)
    expect(sql('select count(*) from task_checklist where task_id=2 and done') === '1', 'чек-лист не отмечается')
    await m.locator('.peek .composer textarea').fill('Срок — пятница')
    await m.keyboard.press('Control+Enter'); await wait(m, 900)
    expect(sql('select count(*) from task_comments') === '1', 'комментарий не сохранился')
    await shot(m, 'm-panel')
    await m.keyboard.press('Escape')
  })
  await step('Руководитель: панель закрывается при переходе в другой раздел', async () => {
    await m.goto(BASE + '#queue'); await wait(m)
    await m.click('a[href="#tasks"]'); await wait(m)
    expect(!(await m.locator('.peek').count()), 'панель осталась открытой')
  })
  for (const v of ['По людям', 'По статусам', 'По типам', 'Таблица', 'Кто чем занят', 'Диаграммы'])
    await step('Руководитель: вид «' + v + '»', async () => {
      await m.goto(BASE + '#tasks'); await wait(m, 500)
      await m.click(`.views button:has-text("${v}")`); await wait(m, 1000)
      await shot(m, 'm-view-' + v.replace(/\s/g, '_'))
      if (v === 'По людям') expect((await m.locator('.col').count()) >= 3, 'нет колонок по людям')
      if (v === 'Таблица') expect((await m.locator('.tbl tbody tr').count()) === 2, 'в таблице не 2 задачи')
    })
  await step('Руководитель: перетаскивание меняет статус', async () => {
    await m.goto(BASE + '#tasks'); await m.click('.views button:has-text("По статусам")'); await wait(m, 900)
    await m.locator('.col').nth(0).locator('.tcard').first().dragTo(m.locator('.col').nth(1)); await wait(m, 1200)
    expect(sql("select count(*) from tasks where status='in_progress'") === '1', 'статус не изменился')
  })
  await step('Руководитель: группировка по приоритету', async () => {
    await m.locator('.sel-btn', { hasText: 'Группа:' }).click(); await m.locator('.sel-pop .pop-item', { hasText: 'Приоритет' }).click(); await wait(m, 500)
    expect((await m.locator('.col-head:has-text("Высокий")').count()) === 1, 'нет колонки «Высокий»')
  })
  await step('Руководитель: добавить сотрудника, тип задачи, команду', async () => {
    await m.goto(BASE + '#people'); await wait(m, 700); await shot(m, 'm-people')
    await m.fill('input[placeholder="Имя и фамилия"]', 'New Person')
    await m.fill('input[placeholder="Почта (логин)"]', 'NEW@test.local')
    await m.fill('input[placeholder^="Пароль"]', PASS)
    await m.click('button:has-text("Добавить")'); await wait(m, 1500)
    expect(sql("select count(*) from profiles where email='new@test.local'") === '1', 'сотрудник не создан')
    await m.click('.views button:has-text("Типы задач")'); await wait(m, 300)
    await m.fill('input[placeholder="Название"]', 'Тестовый тип'); await m.click('form button:has-text("Добавить")'); await wait(m, 900)
    expect(sql("select count(*) from task_types where name='Тестовый тип'") === '1', 'тип не создан')
    await shot(m, 'm-types')
  })
  await step('Руководитель: отчёты и импорт открываются', async () => {
    await m.goto(BASE + '#reports'); await wait(m, 1200); await shot(m, 'm-reports')
    await m.goto(BASE + '#import'); await wait(m, 600)
  })
  await step('Руководитель: главная и аналитика считают задачи и товары', async () => {
    await m.goto(BASE + '#home'); await wait(m, 1500); await shot(m, 'm-home')
    expect(await m.locator('.hero-card .hc-big').count(), 'нет главной цифры на главной')
    expect((await m.locator('.mini').count()) >= 4, 'нет KPI на главной')
    for (const per of ['Неделя', 'Квартал', 'Год', 'Месяц']) { await m.click(`.seg button:has-text("${per}")`); await wait(m, 300) }
    await m.goto(BASE + '#motivation'); await wait(m, 1500); await shot(m, 'm-motivation')
    expect(await m.locator('.rank tbody tr').count(), 'нет рейтинга в мотивации')
    await m.click('button:has-text("План")'); await wait(m, 300)
    await m.locator('.goals-grid input').first().fill('50'); await m.click('.dialog button:has-text("Сохранить")'); await wait(m, 900)
    expect(sql("select target from goals where user_id is null and metric='tasks'") === '50', 'план не сохранён')
    await m.click('button:has-text("Сказать спасибо")'); await wait(m, 300)
    await m.fill('.dialog textarea', 'за тест'); await m.click('.dialog button:has-text("Отправить")'); await wait(m, 900)
    expect(sql("select count(*) from kudos where text='за тест'") === '1', 'спасибо не сохранено')
    await m.goto(BASE + '#reports'); await wait(m, 1500)
    await m.click('button:has-text("Всё время")'); await wait(m, 800); await shot(m, 'm-analytics')
    const txt = await m.locator('.kpis').innerText()
    expect(/Товаров добавлено/i.test(txt), 'нет KPI товаров: ' + txt.slice(0, 200))
  })
  await step('Руководитель: меню профиля справа сверху и скрытие панели', async () => {
    expect(await m.locator('.header .me-btn').count(), 'нет кнопки профиля в шапке')
    await m.click('.header .me-btn'); await wait(m, 300)
    expect(await m.locator('.pop:has-text("Выйти")').count(), 'нет пункта «Выйти»')
    await m.keyboard.press('Escape'); await wait(m, 200)
    await m.click('.side-toggle', { force: true }); await wait(m, 400)
    expect(await m.locator('.sidebar.collapsed').count(), 'панель не скрылась')
    await shot(m, 'm-collapsed')
    await m.keyboard.press('['); await wait(m, 400)
    expect(!(await m.locator('.sidebar.collapsed').count()), 'панель не вернулась по [')
  })
  await step('Руководитель: задача на всю страницу и статус товара', async () => {
    const tid = sql('select task_id from task_products order by id limit 1')
    await m.goto(BASE + '#task/' + tid); await wait(m, 1200)
    await m.click('.peek-bar button[title="Открыть на всю страницу"]'); await wait(m, 400)
    expect(await m.locator('.peek.full').count(), 'не открылась на всю страницу')
    await m.locator('.peek .st-toggle').first().click(); await wait(m, 1200)
    expect(sql('select count(*) from task_products where added and added_at is not null and updated_by is not null') === '1', 'статус товара не сохранился: ' + sql('select count(*) from task_products where added'))
    await shot(m, 'm-fullpage')
    await m.click('.peek-bar button[title="Открыть сбоку"]'); await m.keyboard.press('Escape'); await wait(m, 300)
  })
  await step('Руководитель: ссылка на задачу открывает её', async () => {
    await m.goto(BASE + '#task/2'); await wait(m, 1200)
    expect(await m.locator('.peek .title-edit').count(), 'панель по ссылке не открылась')
  })

  // ---------- Исполнитель ----------
  const e = await login(browser, 'exec1@test.local')
  await step('Исполнитель: «Мои задачи» и смена статуса перетаскиванием', async () => {
    await e.goto(BASE + '#board'); await wait(e, 1000); await shot(e, 'e-board')
    expect((await e.locator('.tcard').count()) === 2, 'карточек не 2: ' + (await e.locator('.tcard').count()))
    const before = sql("select count(*) from tasks where status='in_progress'")
    await e.locator('.col').nth(0).locator('.tcard').first().dragTo(e.locator('.col').nth(1)); await wait(e, 1200)
    expect(sql("select count(*) from tasks where status='in_progress'") !== before, 'статус не изменился')
    await e.locator('.col').nth(1).locator('.tcard').first().dragTo(e.locator('.col').nth(3)); await wait(e, 500)
    expect(await e.locator('.dialog').count(), 'нет окна причины')
    await e.click('.dialog button:has-text("Сохранить")'); await wait(e, 1000)
    expect(sql("select count(*) from tasks where status='not_done' and reason is not null") === '1', 'не завершена без причины')
  })
  await step('Исполнитель: видит общую доску, но не может передавать задачи', async () => {
    await e.goto(BASE + '#tasks'); await e.click('.views button:has-text("По людям")'); await wait(e, 1000)
    expect((await e.locator('.tcard').count()) >= 3, 'не видит задачи коллег')
    await e.locator('.col').nth(0).locator('.tcard').first().dragTo(e.locator('.col').nth(2)); await wait(e, 600)
    expect(await e.locator('.toast.err').count(), 'нет предупреждения')
  })
  await step('Исполнитель: ставит задачу себе', async () => {
    await e.click('.side-new .btn'); await e.waitForSelector('.dialog')
    await e.fill('.dialog input[placeholder="Что нужно сделать?"]', 'Личная задача')
    await e.click('.dialog button:has-text("Создать задачу")'); await wait(e, 1500)
    expect(sql(`select count(*) from tasks t join task_assignees a on a.task_id=t.id where t.title='Личная задача' and a.user_id='${ids['exec1@test.local']}'`) === '1', 'не поставилась себе')
  })
  await step('Исполнитель: не видит управление', async () => {
    await e.goto(BASE + '#people'); await wait(e)
    expect(!(await e.locator('h1:has-text("Команда и настройки")').count()), 'видит настройки')
  })

  // ---------- Телефон ----------
  const mob = await login(browser, 'boss@test.local', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  for (const p of ['home', 'tasks', 'board', 'queue', 'mine', 'people', 'reports', 'profile'])
    await step('Телефон: ' + p, async () => {
      await mob.goto(BASE + '#' + p); await wait(mob, 1000); await shot(mob, 'mob-' + p); await noOverflow(mob, p)
    })
  await step('Телефон: панель задачи и новая задача', async () => {
    await mob.goto(BASE + '#task/2'); await wait(mob, 1200); await shot(mob, 'mob-panel'); await noOverflow(mob, 'панель')
    await mob.keyboard.press('Escape'); await wait(mob, 300)
    await mob.click('.bottom-nav .plus'); await wait(mob, 500); await shot(mob, 'mob-new'); await noOverflow(mob, 'новая задача')
  })
  const mr = await login(browser, 'orp@test.local', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await step('Телефон ОРП: новая заявка', async () => { await mr.goto(BASE + '#new'); await wait(mr, 800); await shot(mr, 'mob-orp-new'); await noOverflow(mr, 'ОРП новая') })

  await browser.close()
  const uniq = [...new Set(issues)]
  console.log(`\nШагов с ошибкой: ${failed}. Замечаний: ${uniq.length}`)
  uniq.forEach((i) => console.log(' - ' + i))
  process.exit(failed ? 1 : 0)
})()
