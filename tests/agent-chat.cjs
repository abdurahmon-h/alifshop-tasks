// Автотест чата с AI Content Manager и песочницы во вкладке «Агент».
// Нужны: локальный Supabase с миграциями 019–020 и сайт на 8888.
const { chromium } = require('playwright')
const { execFileSync } = require('child_process')
const fs = require('fs')
const BASE = process.env.BASE || 'http://localhost:8888/'
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const SHOTS = (process.env.SHOTS || '/tmp/e2e-shots') + '/agent-chat'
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
  const [boss, ex1, ex2, ai] = ['boss', 'exec1', 'exec2', 'contentai'].map((x) => rows[`${x}@test.local`])
  const clean = () => sql(`delete from agent_threads; delete from agent_changes; delete from agent_items; delete from notifications where kind='agent';
    delete from task_assignees where task_id in (select id from tasks where description like '%из чата с агентом%'); delete from task_history where task_id in (select id from tasks where description like '%из чата с агентом%'); delete from task_files where task_id in (select id from tasks where description like '%из чата с агентом%'); delete from tasks where description like '%из чата с агентом%'`)
  clean()
  sql(`delete from bot_access; insert into bot_access(user_id, level) values ('${ex1}','answer'),('${boss}','answer');
    insert into agent_items(kind, slug, title, description, body, sort) values
      ('doc','overview','Как работает агент','','# Агент карточек', 1),
      ('skill','alifshop-card-creator','Создание карточки','Создаёт карточку', $b$${BODY}$b$, 10)`)
  const skill = sql(`select id from agent_items where slug='alifshop-card-creator'`)

  await step('Права: чужие разговоры не видны, без доступа писать нельзя, от имени агента — только агент или руководитель', async () => {
    const t = as(ex1, `select agent_chat_start('chat','Вопрос','Как назвать категорию?',null,null,null)`)
    expect(/^\d+$/.test(t), 'не создан: ' + t)
    expect(as(ex2, 'select count(*) from agent_threads') === '0', 'чужой видит разговор')
    expect(/ERR/.test(as(ex2, `select agent_chat_start('chat','x','y',null,null,null)`)), 'без доступа создал')
    expect(/ERR/.test(as(ex1, `select agent_chat_post(${t},'я агент',true)`)), 'сотрудник ответил как агент')
    expect(/ERR/.test(as(ex1, `insert into agent_messages(thread_id, body) values (${t}, 'x')`)), 'вставка напрямую')
    expect(/ERR/.test(as(ex1, 'select agent_inbox()')), 'сотрудник читает входящие агента')
    const inbox = as(ai, 'select agent_inbox()')
    expect(inbox.includes('Как назвать категорию?') && inbox.includes('Ivan Executor'), 'агент не видит вопрос: ' + inbox.slice(0, 200))
    expect(/^\d+$/.test(as(ai, `select agent_chat_post(${t},'Назовите «Аэрогрили»',true)`)), 'агент не ответил')
    expect(sql(`select status from agent_threads where id=${t}`) === 'answered', 'статус не «есть ответ»')
    expect(as(ai, 'select agent_inbox()') === '[]', 'отвеченный остался во входящих')
    expect(sql(`select count(*) from notifications where user_id='${ex1}' and ref like 'agent-c:${t}:%'`) === '1', 'нет уведомления автору')
    sql(`delete from agent_threads; delete from notifications where kind='agent'`)
  })

  const browser = await chromium.launch()
  const a = await login(browser, 'exec1@test.local')
  const m = await login(browser, 'boss@test.local')
  let tid

  await step('Сотрудник пишет агенту из вкладки, разговор ждёт ответа', async () => {
    await openAgent(a)
    await a.locator('.bot-chips button', { hasText: 'Чат с агентом' }).click()
    await a.waitForSelector('.agent-chat-top:has-text("каждые 10 минут")')
    await a.click('button:has-text("Новый вопрос")')
    await a.fill('input[placeholder^="Например: Как назвать"]', 'Категория для аэрогрилей')
    await a.fill('textarea[placeholder^="Опишите вопрос"]', 'В какую категорию заводить аэрогрили Tefal?')
    await a.click('button:has-text("Отправить агенту")')
    await a.waitForSelector('.agent-msg.me:has-text("аэрогрили Tefal")')
    await a.waitForSelector('.agent-msg.wait')
    tid = sql(`select id from agent_threads where title='Категория для аэрогрилей'`)
    expect(tid, 'нет в базе')
  })

  await step('Агент отвечает (как по расписанию), сотрудник видит ответ и уведомление ведёт в разговор', async () => {
    as(ai, `select agent_chat_post(${tid}, $t$Заводите в **Кухонная техника → Аэрогрили**.\n\n- Tefal EY501\n- Tefal EY505$t$, true)`)
    await a.reload(); await a.waitForSelector('.layout')
    await a.click('.bell-btn, button[aria-label*="ведомлен"]')
    await a.click('text=AI Content Manager ответил')
    await a.waitForSelector('.agent-msg.ai b:text("Кухонная техника → Аэрогрили")')
    expect(await a.locator('.agent-msg.ai .md-li').count() === 2, 'markdown в ответе не разобран')
    await a.fill('textarea[aria-label="Сообщение"]', 'Спасибо, а модели EY801?')
    await a.click('.agent-compose button:has-text("Отправить")')
    await a.waitForSelector('.agent-msg.me:has-text("EY801")')
    expect(sql(`select status from agent_threads where id=${tid}`) === 'waiting', 'после нового вопроса не ждёт агента')
    await a.screenshot({ path: `${SHOTS}/pc-chat.png` })
  })

  await step('Задача агенту из разговора: на доске, ответственный Content AI, в чате запись', async () => {
    await a.click('button:has-text("Поставить задачу")')
    await a.fill('input[placeholder^="Например: Завести"]', 'Завести 3 аэрогриля Tefal')
    await a.fill('input[placeholder="Выберите магазин"]', 'Tefal Store')
    await a.fill('input[placeholder="Смартфоны"]', 'Аэрогрили')
    await a.locator('.agent-task-form input[type=number]').fill('3')
    await a.screenshot({ path: `${SHOTS}/pc-task.png` })
    await a.click('.agent-task-form button:has-text("Поставить задачу")')
    await a.waitForSelector('.agent-msg.sys:has-text("Завести 3 аэрогриля Tefal")')
    const task = sql(`select id||'|'||status||'|'||in_queue||'|'||coalesce(partner,'')||'|'||coalesce(models_count,0) from tasks where title='Завести 3 аэрогриля Tefal'`)
    expect(/\|new\|false\|Tefal Store\|3$/.test(task), 'задача: ' + task)
    const id = task.split('|')[0]
    expect(sql(`select user_id from task_assignees where task_id=${id}`) === ai, 'ответственный не Content AI')
    expect(sql(`select task_id from agent_threads where id=${tid}`) === id, 'разговор не связан с задачей')
    await a.click(`button:has-text("Задача № ${id}")`)
    await a.waitForSelector('text=Завести 3 аэрогриля Tefal')
    await a.keyboard.press('Escape')
    const inbox = as(ai, 'select agent_inbox()')
    expect(inbox.includes('"task"') && inbox.includes('Tefal Store'), 'агент не видит задачу во входящих')
  })

  await step('«Задача агенту» без разговора создаёт новый разговор', async () => {
    await openAgent(a)
    await a.locator('.bot-chips button', { hasText: 'Чат с агентом' }).click()
    await a.click('button:has-text("Задача агенту")')
    await a.fill('input[placeholder^="Например: Завести"]', 'Создать категорию Робот-пылесосы')
    await a.click('.agent-task-form button:has-text("Поставить задачу")')
    await a.waitForSelector('.agent-msg.sys:has-text("Робот-пылесосы")')
  })

  await step('Песочница: черновик из редактора уходит агенту, текст навыка и запросы не меняются', async () => {
    await openAgent(a)
    await a.locator('.bot-chips button', { hasText: 'Навыки' }).click()
    await a.click('.agent-skill:has-text("Создание карточки")')
    await a.click('button:has-text("Предложить изменение")')
    await a.locator('textarea.agent-body').fill(BODY + '\n## Цена\nСверять цену с ek.ua')
    await a.click('button:has-text("Проверить в песочнице")')
    await a.waitForSelector('text=ваш черновик')
    await a.fill('textarea[placeholder^="Дайте агенту товар"]', 'Фен Dyson HD15: проверь, что цена сверена')
    await a.click('button:has-text("Отправить агенту")')
    await a.waitForSelector('.agent-msg.me:has-text("Dyson HD15")')
    const inbox = as(ai, 'select agent_inbox()')
    expect(inbox.includes('Сверять цену с ek.ua') && inbox.includes('"kind": "test"'), 'агент не получил черновик')
    expect(!sql(`select body from agent_items where id=${skill}`).includes('Сверять цену'), 'навык изменился')
    expect(sql('select count(*) from agent_changes') === '0', 'появился запрос')
  })

  await step('Песочница: проверка отправленного запроса берёт его текст', async () => {
    const cid = as(ex1, `select agent_propose(${skill},'edit','skill',null,'Создание карточки','Создаёт карточку',$b$${BODY}\nНовое правило про вес$b$,'Добавил вес')`)
    await a.reload(); await a.waitForSelector('.layout')
    await openAgent(a)
    await a.locator('.bot-chips button', { hasText: 'Запросы' }).click()
    await a.click('.agent-ch:has-text("Создание карточки")')
    await a.click('button:has-text("Проверить в песочнице")')
    await a.waitForSelector(`text=запрос № ${cid}`)
    await a.fill('textarea[placeholder^="Дайте агенту товар"]', 'Гантели 5 кг')
    await a.click('button:has-text("Отправить агенту")')
    await a.waitForSelector('.agent-msg.me:has-text("Гантели")')
    expect(as(ai, 'select agent_inbox()').includes('Новое правило про вес'), 'нет текста запроса')
    await a.locator('.bot-chips button', { hasText: 'Песочница' }).click()
    await a.waitForSelector('.agent-thread:has-text("Проверка запроса")')
    await a.screenshot({ path: `${SHOTS}/pc-sandbox.png` })
  })

  await step('Руководитель видит все разговоры, «Ждут агента», отвечает от имени агента', async () => {
    await openAgent(m)
    await m.locator('.bot-chips button', { hasText: 'Чат с агентом' }).click()
    await m.locator('.bot-chips button', { hasText: 'Ждут агента' }).click()
    await m.click('.agent-thread:has-text("Категория для аэрогрилей")')
    await m.check('text=Ответить от имени агента')
    await m.fill('textarea[aria-label="Сообщение"]', 'EY801 тоже туда.')
    await m.click('.agent-compose button:has-text("Отправить")')
    await m.waitForSelector('.agent-msg.ai:has-text("EY801 тоже туда")')
    expect(sql(`select status from agent_threads where id=${tid}`) === 'answered', 'статус')
    await m.click('button:has-text("Закрыть")')
    await m.waitForSelector('button:has-text("Открыть снова")')
  })

  await step('Закрытый разговор с непрочитанным ответом: счётчик и список совпадают, после чтения уходит в «Закрытые»', async () => {
    const mid = sql("select id from profiles where email='boss@test.local'")
    sql(`update notifications set read_at=now() where user_id='${mid}' and kind='agent'; insert into notifications(user_id,kind,text,ref) values('${mid}','agent','Категория для аэрогрилей','agent-c:${tid}:999')`)
    await m.reload(); await m.waitForSelector('.layout'); await openAgent(m)
    const chats = m.locator('.agent-tab > .bot-chips button', { hasText: 'Чат с агентом' }), row = m.locator('.agent-thread:has-text("Категория для аэрогрилей")')
    await until(async () => await chats.locator('.count.hot').count() === 1, 'счётчик'); await chats.click()
    await row.locator('.pill:has-text("новый ответ")').waitFor(); await m.screenshot({ path: `${SHOTS}/closed-new.png` })
    await row.click(); await m.waitForSelector('button:has-text("Открыть снова")')
    await until(async () => !(await chats.locator('.count.hot').count()), 'счётчик не ушёл')
    await chats.click(); await m.waitForSelector('.agent-chat'); await m.waitForTimeout(500); expect(!(await row.count()), 'остался во «Все»')
  })

  await step('Агент сам спрашивает руководителя: варианты ответа кнопками, счётчики, ответ уходит агенту', async () => {
    await m.reload(); await m.waitForSelector('.layout')
    const th = await m.evaluate(() => window.shopAgent.ask('Карточка 76930', 'В категории уже есть карточка 76930 (SKU 100075201). Что сделать?', ['Оставить как есть', 'Скрыть карточку', '  ']))
    expect(th, 'не создан')
    expect(/ERR/.test(as(ex1, `select agent_ask('x','y',null,null)`)), 'сотрудник спросил от имени агента')
    await m.reload(); await m.waitForSelector('.layout')
    await until(async () => (await m.locator('a[href="#bot"] .badge').count()) > 0, 'счётчик в меню')
    await openAgent(m)
    await m.waitForSelector('.views button:has-text("Агент") .count.hot')
    await m.waitForSelector('.bot-chips button:has-text("Чат с агентом") .count.hot')
    await m.locator('.bot-chips button', { hasText: 'Чат с агентом' }).click()
    await m.click('.agent-thread:has-text("Карточка 76930")')
    await m.waitForSelector('.pill:has-text("агент ждёт вашего ответа")')
    expect(await m.locator('.agent-opts button').count() === 2, 'не 2 варианта')
    await m.screenshot({ path: `${SHOTS}/pc-ask.png` })
    await m.click('.agent-opts button:has-text("Скрыть карточку")')
    await m.waitForSelector('.agent-msg.me:has-text("Скрыть карточку")')
    await m.waitForSelector('.agent-opts button.primary:has-text("Скрыть карточку")')
    expect(await m.locator('.agent-opts button:not([disabled])').count() === 0, 'кнопки остались активными')
    const inbox = as(ai, 'select agent_inbox()')
    expect(inbox.includes('Скрыть карточку') && inbox.includes('"kind": "ask"') && inbox.includes('"options": ["Оставить как есть"'), 'ответ не дошёл агенту: ' + inbox.slice(0, 300))
    await until(async () => (await m.locator('.bot-chips button:has-text("Чат с агентом") .count.hot').count()) === 0, 'счётчик не сбросился')
    await m.goto(BASE + `?agent=${th}#bot`); await m.waitForSelector('.agent-msg.ai:has-text("76930")')
  })

  await step('Общие разговоры: сотрудник с доступом видит вопрос агента руководителю, отвечает, видно его имя, агент получает автора', async () => {
    const th = await m.evaluate(() => window.shopAgent.ask('Ветка № 0076', 'Добавить новые значения характеристик?', ['Да, добавить', 'Нет']))
    expect(sql(`select count(*) from notifications where user_id='${ex1}' and ref like 'agent-c:${th}:%'`) === '1', 'сотруднику с доступом нет уведомления')
    expect(sql(`select count(*) from notifications where user_id='${ex2}' and ref like 'agent-c:${th}:%'`) === '0', 'без доступа пришло уведомление')
    await a.reload(); await a.waitForSelector('.layout')
    await openAgent(a)
    await a.locator('.bot-chips button', { hasText: 'Чат с агентом' }).click()
    await a.locator('.bot-chips button', { hasText: 'Агент ждёт ответа' }).click()
    await a.click('.agent-thread:has-text("Ветка № 0076")')
    await a.waitForSelector('text=Ответ уйдёт агенту от вашего имени: Ivan Executor')
    await a.click('.agent-opts button:has-text("Да, добавить")')
    await a.waitForSelector('.agent-msg.me:has-text("Да, добавить") .agent-msg-h:has-text("Ivan Executor")')
    const inbox = as(ai, 'select agent_inbox()')
    expect(inbox.includes('"by": "Ivan Executor"'), 'агент не видит, кто ответил')
    expect(sql(`select count(*) from notifications where user_id='${boss}' and ref like 'agent-c:${th}:%' and read_at is null`) === '0', 'у руководителя осталось уведомление после ответа')
    expect(/ERR/.test(as(ex2, `select agent_chat_post(${th},'x',false,null)`)), 'без доступа ответил')
    await a.screenshot({ path: `${SHOTS}/pc-shared.png` })
  })

  await step('Файлы: фото и документ в сообщении и в задаче агенту, агент видит их во входящих', async () => {
    const png = '/tmp/agent-test.png', txt = '/tmp/agent-test.txt'
    fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
    fs.writeFileSync(txt, 'Список моделей: EY501, EY505')
    await openAgent(a)
    await a.locator('.bot-chips button', { hasText: 'Чат с агентом' }).click()
    await a.click('button:has-text("Новый вопрос")')
    await a.fill('input[placeholder^="Например: Как назвать"]', 'Фото товара')
    await a.fill('textarea[placeholder^="Опишите вопрос"]', 'Подойдёт ли это фото?')
    await a.locator('.agent-files-pick input[type=file]').setInputFiles([png, txt])
    await a.waitForSelector('.agent-file-chip:has-text("agent-test.txt")')
    await a.click('button:has-text("Отправить агенту")')
    await a.waitForSelector('.agent-msg.me .agent-thumb img')
    await a.waitForSelector('.agent-msg.me .agent-file-chip:has-text("agent-test.txt")')
    const th = sql(`select id from agent_threads where title='Фото товара'`)
    const inbox = as(ai, 'select agent_inbox()')
    expect(inbox.includes(`${th}/`) && inbox.includes('agent-test.txt') && inbox.includes('agent-files'), 'агент не видит файлы')
    expect(/ERR|^0$/.test(as(ex2, `select count(*) from storage.objects where bucket_id='agent-files'`)), 'чужой видит файлы чата')
    await a.fill('textarea[aria-label="Сообщение"]', '')
    await a.locator('.agent-compose input[type=file]').setInputFiles([txt])
    await a.click('.agent-compose button:has-text("Отправить")')
    await until(async () => (await a.locator('.agent-msg.me .agent-file-chip').count()) === 2, 'второй файл')
    await a.click('button:has-text("Поставить задачу")')
    await a.fill('input[placeholder^="Например: Завести"]', 'Обработать фото')
    await a.locator('.agent-task-form input[type=file]').setInputFiles([png])
    await a.click('.agent-task-form button:has-text("Поставить задачу")')
    await a.waitForSelector('.agent-msg.sys:has-text("Файлы задачи") .agent-thumb img')
    const tk = sql(`select task_id from agent_threads where id=${th}`)
    expect(sql(`select count(*) from task_files where task_id=${tk}`) === '1', 'файл не в задаче')
    expect(as(ai, 'select agent_inbox()').includes('task-files'), 'агент не видит файл задачи')
    await a.screenshot({ path: `${SHOTS}/pc-files.png` })
  })

  await step('Темы и телефон: чат и песочница не вылезают за край', async () => {
    sql("update notifications set read_at=now() where kind='agent'") // закрытый с непрочитанным ответом виден во «Все», проверяем обычный закрытый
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
        await p.locator('.bot-chips button', { hasText: 'Чат с агентом' }).click(); await p.waitForSelector('.agent-thread'); await chk('список'); await p.screenshot({ path: `${SHOTS}/${n}-1-list.png` })
        if (await p.locator('.agent-thread:has-text("Категория для аэрогрилей")').count()) throw new Error('закрытый разговор виден во «Все»')
        await p.locator('.agent-chat .bot-chips button', { hasText: 'Закрытые' }).click()
        await p.click('.agent-thread:has-text("Категория для аэрогрилей")'); await p.waitForSelector('.agent-msg.ai'); await chk('разговор'); await p.screenshot({ path: `${SHOTS}/${n}-2-thread.png`, fullPage: true })
        await p.locator('.bot-chips button', { hasText: 'Песочница' }).click(); await p.click('button:has-text("Новая проверка")'); await chk('новая проверка'); await p.screenshot({ path: `${SHOTS}/${n}-3-test.png` })
      }
    }
    await phone.context().close()
    expect(!bad.length, 'вылезает: ' + bad.join('; '))
  })

  await browser.close()
  clean()
  console.log(`\nШагов с ошибкой: ${failed}. Ошибок страницы: ${issues.length}`)
  issues.forEach((x) => console.log('  ', x))
  process.exit(failed || issues.length ? 1 : 0)
})()
