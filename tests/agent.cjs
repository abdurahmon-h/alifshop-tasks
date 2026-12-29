// Автотест вкладки «Агент» в «Боте заявок»: права, запрос на изменение, решение руководителя, уведомления, вид в темах.
// Нужны: локальный Supabase с миграцией 019 и сайт на 8888. Тексты навыков тест кладёт сам (короткие заглушки).
const { chromium } = require('playwright')
const { execFileSync } = require('child_process')
const fs = require('fs')
const BASE = process.env.BASE || 'http://localhost:8888/'
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const SHOTS = (process.env.SHOTS || '/tmp/e2e-shots') + '/agent'
fs.mkdirSync(SHOTS, { recursive: true })
const sql = (q) => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-qtAc', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
const as = (uid, q) => {
  try { return sql(`begin; set local role authenticated; do $x$ begin perform set_config('request.jwt.claims','{"sub":"${uid}","role":"authenticated"}',true); end $x$; ${q}; commit`) } catch (e) { return 'ERR ' + e.stderr.toString() }
}
let failed = 0
const issues = []
const expect = (c, m) => { if (!c) throw new Error(m) }
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { failed++; console.log('FAIL', name, '—', e.message.split('\n').slice(0, 3).join(' | ')) } }
const until = async (fn, what) => { for (let i = 0; i < 80; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)) } throw new Error('не дождались: ' + what) }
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
const BODY = '# Тестовый навык\n\n## Когда\nКогда нужна карточка.\n\n## Шаги\n1. Найти дубли\n2. Собрать **данные** из `ek.ua`\n   - официальный сайт\n   - маркетплейс\n\n| Поле | Пример |\n|---|---|\n| Название | Ноутбук MSI |\n\n```\nконсоль: пример\n```\n'
const openAgent = async (p) => { await p.goto(BASE + '#bot'); await p.locator('.views button', { hasText: 'Агент' }).click(); await p.waitForSelector('.agent-tab') }

;(async () => {
  const rows = Object.fromEntries(sql("select email||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const [boss, ex1, ex2] = ['boss', 'exec1', 'exec2'].map((x) => rows[`${x}@test.local`])
  sql(`delete from agent_changes; delete from agent_items; delete from notifications where kind='agent';
    delete from bot_access; insert into bot_access(user_id, level) values ('${ex1}','answer'),('${boss}','answer');
    insert into agent_items(kind, slug, title, description, body, sort) values
      ('doc','overview','Как работает агент','','# Агент карточек\n\nОписание конвейера.\n\n## Навыки\n- Создание карточки', 1),
      ('skill','alifshop-card-creator','Создание карточки','Создаёт карточку товара для Alif Shop', $b$${BODY}$b$, 10),
      ('skill','alifshop-card-reviewer','Проверка карточки','Проверяет карточку', '# Проверка\n\nЧек-лист.', 20)`)
  const id = (slug) => sql(`select id from agent_items where slug='${slug}'`)

  await step('Права: без доступа к разделу навыки не видны, писать в таблицы напрямую нельзя', async () => {
    expect(as(ex2, 'select count(*) from agent_items') === '0', 'без доступа видит навыки')
    expect(as(ex1, 'select count(*) from agent_items') === '3', 'с доступом не видит')
    as(ex1, `update agent_items set body='x'`); as(ex1, `delete from agent_items`)
    expect(/ERR/.test(as(ex1, `insert into agent_items(kind,slug,title) values ('skill','zz','z')`)), 'сотрудник добавил навык напрямую')
    expect(sql(`select count(*) from agent_items where body='x'`) === '0' && sql('select count(*) from agent_items') === '3', 'сотрудник правит навык напрямую')
    expect(/ERR/.test(as(ex2, `select agent_propose(null,'create','skill','x-y','X','','b','r')`)), 'без доступа отправил запрос')
    expect(/только руководитель/i.test(as(ex1, `select agent_review(1, true, null)`)), 'сотрудник принимает запросы')
  })

  const browser = await chromium.launch()
  const a = await login(browser, 'exec1@test.local')
  const m = await login(browser, 'boss@test.local')

  await step('Сотрудник видит описание агента и полный текст навыка', async () => {
    await openAgent(a)
    await a.waitForSelector('.agent-md h2:text("Агент карточек")')
    await a.locator('.bot-chips button', { hasText: 'Навыки' }).click()
    await a.click('.agent-skill:has-text("Создание карточки")')
    await a.waitForSelector('.agent-md table td:text("Ноутбук MSI")')
    expect(await a.locator('.agent-md pre code').count() === 1, 'нет блока кода')
    expect(await a.locator('.agent-md .md-li').count() === 4, 'список не разобран')
    await a.screenshot({ path: `${SHOTS}/pc-skill.png` })
  })

  await step('Сотрудник предлагает правку: «Что изменится», причина обязательна, текст навыка не меняется', async () => {
    await a.click('button:has-text("Предложить изменение")')
    const ta = a.locator('textarea.agent-body')
    await ta.fill(BODY.replace('2. Собрать', '2. Проверить цену\n3. Собрать'))
    expect(await a.locator('button:has-text("Отправить запрос")').isDisabled(), 'отправка без причины')
    await a.locator('.agent-mode button', { hasText: 'Что изменится' }).click()
    await a.waitForSelector('.agent-ln.add:has-text("Проверить цену")')
    await a.screenshot({ path: `${SHOTS}/pc-diff.png` })
    await a.fill('textarea[placeholder^="Например: агент путает"]', 'Агент забывает сверять цену')
    await a.click('button:has-text("Отправить запрос")')
    await a.waitForSelector('.agent-item h2:has-text("ждёт решения")')
    expect(!sql(`select body from agent_items where slug='alifshop-card-creator'`).includes('Проверить цену'), 'текст поменялся до решения')
    expect(sql(`select count(*) from notifications where kind='agent' and user_id='${boss}'`) === '1', 'руководитель не получил уведомление')
    expect(sql(`select count(*) from notifications where kind='agent' and user_id='${ex1}'`) === '0', 'уведомление ушло автору')
  })

  await step('Новый навык: адрес латиницей, занятый адрес нельзя', async () => {
    await openAgent(a)
    await a.locator('.bot-chips button', { hasText: 'Навыки' }).click()
    await a.click('button:has-text("Предложить новый навык")')
    await a.fill('input[placeholder="Например: Проверка цены"]', 'Проверка цены')
    await a.fill('input[placeholder="alifshop-price-check"]', 'alifshop-card-reviewer')
    await a.waitForSelector('text=Такой адрес уже есть')
    await a.fill('input[placeholder="alifshop-price-check"]', 'Alifshop Price Check')
    expect(await a.inputValue('input[placeholder="alifshop-price-check"]') === 'alifshop-price-check', 'адрес не приведён к латинице')
    await a.fill('textarea[placeholder^="Одно предложение"]', 'Сверяет цену с маркетплейсами')
    await a.fill('textarea[placeholder^="Например: агент путает"]', 'Нужен отдельный шаг')
    await a.click('button:has-text("Отправить запрос")')
    await a.waitForSelector('.agent-item h2:has-text("новый")')
    expect(sql(`select count(*) from agent_changes where status='pending'`) === '2', 'запросов не 2')
  })

  await step('Руководитель: уведомление ведёт во вкладку, принимает правку, отклоняет новый навык с комментарием', async () => {
    await m.goto(BASE + '#home'); await m.reload(); await m.waitForSelector('.layout')
    await m.click('.bell-btn')
    await m.click('.notif-item:has-text("предлагает изменить агента") >> nth=0')
    await m.waitForSelector('.agent-tab')
    await m.locator('.bot-chips button', { hasText: 'Запросы' }).click()
    await m.waitForSelector('.agent-ch')
    expect(await m.locator('.agent-ch').count() === 2, 'не 2 запроса в «Ждут решения»')
    await m.screenshot({ path: `${SHOTS}/pc-requests.png` })
    await m.click('.agent-ch:has-text("Создание карточки")')
    await m.waitForSelector('.agent-ln.add:has-text("Проверить цену")')
    await m.click('button:has-text("Принять")'); await m.click('.dialog button:text-is("Принять")')
    await m.waitForSelector('.agent-item h2:has-text("принято")')
    expect(sql(`select body like '%Проверить цену%' and version=2 from agent_items where slug='alifshop-card-creator'`) === 't', 'текст не стал текущим')
    await m.waitForSelector('text=в агента ещё не внесено')
    await m.waitForSelector('.agent-ln.add:has-text("Проверить цену")')
    await m.screenshot({ path: `${SHOTS}/pc-approved.png` })
    await m.click('button:has-text("Внесено в агента")')
    await m.waitForSelector('text=Внесено в агента ·')
    expect(sql(`select applied_at is not null from agent_changes where item_id=${id('alifshop-card-creator')}`) === 't', 'отметка не сохранилась')
    await m.click('button[aria-label="Назад к запросам"]')
    await m.click('.agent-ch:has-text("Проверка цены")')
    await m.fill('textarea[placeholder^="Необязательно"]', 'Цену проверяет менеджер, не агент')
    await m.click('button:has-text("Отклонить")'); await m.click('.dialog button:text-is("Отклонить")')
    await m.waitForSelector('.agent-item h2:has-text("отклонено")')
    expect(sql(`select count(*) from agent_items where slug='alifshop-price-check'`) === '0', 'отклонённый навык создан')
    expect(sql(`select count(*) from notifications where kind='agent' and user_id='${ex1}'`) === '2', 'автор не получил два решения')
  })

  await step('Автор видит решение и комментарий; может отозвать свой запрос, пока не рассмотрен', async () => {
    await a.reload(); await a.waitForSelector('.layout'); await a.click('.bell-btn')
    await a.waitForSelector('.notif-item:has-text("решение по вашему запросу")')
    await a.click('.notif-item:has-text("Отклонено") >> nth=0')
    await a.locator('.bot-chips button', { hasText: 'Запросы' }).click()
    await a.locator('.bot-chips button', { hasText: 'Отклонённые' }).click()
    await a.click('.agent-ch:has-text("Проверка цены")')
    await a.waitForSelector('text=Цену проверяет менеджер')
    const cid = as(ex1, `select agent_propose(${id('alifshop-card-reviewer')},'archive','skill',null,'Проверка карточки','','','Устарел')`)
    expect(/^\d+$/.test(cid), 'не создался запрос: ' + cid)
    expect(!/ERR/.test(as(ex1, `select agent_withdraw(${cid})`)), 'не отозвался')
    expect(sql(`select status from agent_changes where id=${cid}`) === 'withdrawn', 'статус не «отозвано»')
    expect(/ERR/.test(as(ex2, `select agent_withdraw(${cid})`)), 'чужой отозвал')
  })

  await step('Руководитель «Сохранить сразу»: текст меняется без ожидания, история видна', async () => {
    await openAgent(m)
    await m.locator('.bot-chips button', { hasText: 'Навыки' }).click()
    await m.click('.agent-skill:has-text("Проверка карточки")')
    await m.click('button:has-text("Изменить")')
    await m.locator('textarea.agent-body').fill('# Проверка\n\nЧек-лист.\n\nНовое правило.')
    await m.fill('textarea[placeholder^="Например: агент путает"]', 'Уточнение')
    await m.click('button:has-text("Сохранить сразу")')
    await m.waitForSelector('.agent-md p:text("Новое правило.")')
    await m.click('.agent-item-h button[aria-expanded]')
    await m.waitForSelector('.agent-hist li')
  })

  await step('SKILL.md скачивается с именем и описанием в шапке', async () => {
    await openAgent(m)
    await m.locator('.bot-chips button', { hasText: 'Навыки' }).click()
    await m.click('.agent-skill:has-text("Создание карточки")')
    const [dl] = await Promise.all([m.waitForEvent('download'), m.click('button:has-text("SKILL.md")')])
    const txt = fs.readFileSync(await dl.path(), 'utf8')
    expect(dl.suggestedFilename() === 'alifshop-card-creator.md', 'имя файла ' + dl.suggestedFilename())
    expect(txt.startsWith('---\nname: "alifshop-card-creator"\ndescription: "Создаёт карточку'), 'шапка: ' + txt.slice(0, 80))
    expect(txt.includes('Проверить цену'), 'нет принятой правки')
  })

  await step('Темы и телефон: вкладка не вылезает за край', async () => {
    const phone = await login(browser, 'exec1@test.local', { viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true })
    const bad = []
    for (const [dev, p] of [['pc', a], ['phone', phone]]) {
      for (const [skin, theme] of [['', 'light'], ['', 'dark'], ['aurora', 'dark'], ['terminal', 'dark'], ['brutal', 'light'], ['notebook', 'light']]) {
        await openAgent(p)
        await p.evaluate(([s, t]) => { const r = document.documentElement; r.dataset.theme = t; if (s) r.dataset.skin = s; else delete r.dataset.skin }, [skin, theme])
        const n = `${dev}-${skin || 'base'}-${theme}`
        const chk = async (what) => {
          const o = await p.evaluate((vw) => Math.max(document.documentElement.scrollWidth - innerWidth, innerWidth - vw), p.viewportSize().width)
          if (o > 1) bad.push(`${n} ${what}: ${o}`)
        }
        await chk('обзор'); await p.screenshot({ path: `${SHOTS}/${n}-1-doc.png` })
        await p.locator('.bot-chips button', { hasText: 'Навыки' }).click(); await chk('навыки'); await p.screenshot({ path: `${SHOTS}/${n}-2-skills.png` })
        await p.click('.agent-skill:has-text("Создание карточки")'); await p.waitForSelector('.agent-md table'); await chk('навык'); await p.screenshot({ path: `${SHOTS}/${n}-3-skill.png` })
        await p.click('button:has-text("Предложить изменение")'); await p.locator('textarea.agent-body').fill(BODY + '\nЕщё строка'); await p.locator('.agent-mode button', { hasText: 'Что изменится' }).click()
        await chk('правка'); await p.screenshot({ path: `${SHOTS}/${n}-4-edit.png` })
        await p.click('button[aria-label="Отмена"]')
        await p.locator('.bot-chips button', { hasText: 'Запросы' }).click(); await p.locator('.bot-chips button', { hasText: 'Все' }).click(); await chk('запросы'); await p.screenshot({ path: `${SHOTS}/${n}-5-requests.png` })
      }
    }
    await phone.context().close()
    expect(!bad.length, 'вылезает: ' + bad.join('; '))
  })

  await browser.close()
  sql(`delete from agent_changes; delete from agent_items; delete from notifications where kind='agent'`)
  console.log(`\nШагов с ошибкой: ${failed}. Ошибок страницы: ${issues.length}`)
  issues.forEach((x) => console.log('  ', x))
  process.exit(failed || issues.length ? 1 : 0)
})()
