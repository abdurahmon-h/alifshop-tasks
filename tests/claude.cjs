// Автотест подключения Claude к задачам: разрешение на сайте, токены, отключение и действия (база и сайт — как в e2e.cjs).
// Сервер: npx wrangler pages dev dist --port 8888. Telegram заменяет заглушка внутри теста (порт 8899).
const { chromium } = require('playwright')
const { execFileSync } = require('child_process')
const { createHash, randomBytes } = require('crypto')
const http = require('http')
const fs = require('fs')
const BASE = (process.env.BASE || 'http://127.0.0.1:8888/').replace(/\/$/, '')
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const SHOTS = process.env.SHOTS || '/tmp/e2e-shots'
if (!/127\.0\.0\.1|localhost/.test(DB)) throw new Error('Только локальная база')
fs.mkdirSync(SHOTS, { recursive: true })
const sql = (q) => execFileSync('psql', [DB, '-qtAc', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
const expect = (c, m) => { if (!c) throw new Error(m) }
let failed = 0
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { failed++; console.log('FAIL', name, '—', e.message.split('\n').slice(0, 4).join(' | ')) } }
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

;(async () => {
  const tg = []
  const fake = http.createServer((q, r) => { let b = ''; q.on('data', (c) => (b += c)).on('end', () => { tg.push(JSON.parse(b || '{}')); r.setHeader('content-type', 'application/json'); r.end('{"ok":true,"result":{}}') }) }).listen(8899)
  sql('truncate public.tasks, public.notifications restart identity cascade')
  sql("update auth.users set raw_app_meta_data = raw_app_meta_data - 'claude'")
  sql("update profiles set role='manager', active=true, telegram_chat_id=1 where email='boss@test.local'")
  sql("update profiles set telegram_chat_id=2 where email='exec1@test.local'")
  const id = Object.fromEntries(sql("select email||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const boss = id['boss@test.local'], ex = id['exec1@test.local']

  const browser = await chromium.launch()
  const verifier = randomBytes(32).toString('base64url')
  const start = (over = {}) => `${BASE}/api/claude-authorize?` + new URLSearchParams({ response_type: 'code', client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', redirect_uri: CALLBACK, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'st&1', scope: 'tasks offline_access', resource: `${BASE}/api/claude`, ...over })
  const token = (o) => fetch(`${BASE}/api/claude-token`, { method: 'POST', body: new URLSearchParams(o) })
  const exchange = (code, over = {}) => token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', ...over })
  // вход на сайте + кнопка; возвращает адрес, на который сайт отправил бы обратно в Claude
  const consent = async (email, button, shot, opts) => {
    const c = await browser.newContext(opts), p = await c.newPage()
    p.setDefaultTimeout(10000)
    let back
    await c.route('https://claude.ai/**', (r) => { back = r.request().url(); r.fulfill({ body: 'ok' }) })
    await p.goto(start())
    await p.fill('input[type=email]', email); await p.fill('input[type=password]', 'Test12345!'); await p.click('button:has-text("Войти")')
    await p.waitForSelector('text=Подключить Claude к задачам?')
    if (shot) await p.screenshot({ path: `${SHOTS}/${shot}.png` })
    await p.click(`button:text-is("${button}")`)
    if (email.startsWith('boss')) await p.waitForURL('https://claude.ai/**')
    else await p.waitForSelector('.error')
    const err = back ? '' : await p.textContent('.error')
    await c.close()
    return back ? new URL(back) : err
  }
  let access, refresh, n = 0
  const raw = (method, params, tok = access) => fetch(`${BASE}/api/claude`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) })
  const rpc = async (method, params) => {
    const r = await raw(method, params), t = await r.text()
    const m = JSON.parse(t.startsWith('{') ? t : /^data: (\{.*)$/m.exec(t)[1])
    if (m.error) throw new Error(JSON.stringify(m.error))
    return m.result
  }
  const call = async (name, args = {}) => { const r = await rpc('tools/call', { name, arguments: args }); const text = r.content[0].text; if (r.isError) return { error: text }; return JSON.parse(text) }

  await step('Без входа: 401 и адреса для подключения', async () => {
    const r = await raw('initialize', {}, null)
    const meta = /resource_metadata="([^"]+)"/.exec(r.headers.get('www-authenticate') || '')?.[1]
    expect(r.status === 401 && meta, `${r.status}`)
    const res = await (await fetch(meta)).json()
    expect(res.resource === `${BASE}/api/claude`, JSON.stringify(res))
    const as = await (await fetch(`${res.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json()
    expect(as.issuer === BASE && as.code_challenge_methods_supported[0] === 'S256', JSON.stringify(as))
    expect((await raw('initialize', {}, 'x.y')).status === 401, 'поддельный токен')
  })
  await step('Чужой адрес возврата и запрос без PKCE отклоняются', async () => {
    for (const o of [{ redirect_uri: 'https://evil.example/cb' }, { redirect_uri: CALLBACK + '.evil.example' }, { code_challenge_method: 'plain' }, { code_challenge: '' }, { resource: 'https://other.example/api/claude' }])
      expect((await fetch(start(o), { redirect: 'manual' })).status === 400, JSON.stringify(o))
    const r = await fetch(`${BASE}/api/claude-register`, { method: 'POST', body: JSON.stringify({ redirect_uris: ['https://evil.example/cb'] }) })
    expect(r.status === 400, 'регистрация чужого')
  })
  await step('Отказ, исполнителю нельзя', async () => {
    const u = await consent('boss@test.local', 'Не разрешать')
    expect(u.searchParams.get('error') === 'access_denied' && u.searchParams.get('state') === 'st&1', u.href)
    expect(/только руководитель/.test(await consent('exec1@test.local', 'Разрешить')), 'исполнитель подключился')
  })
  await step('Разрешить → код → токен; код одноразовый и привязан к PKCE', async () => {
    const u = await consent('boss@test.local', 'Разрешить', 'claude-consent', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
    const code = u.searchParams.get('code')
    expect(code && u.searchParams.get('state') === 'st&1', u.href)
    expect((await exchange(code, { code_verifier: 'x'.repeat(43) })).status === 400, 'чужой verifier')
    const t = await (await exchange(code)).json()
    access = t.access_token; refresh = t.refresh_token
    expect(access && refresh && t.expires_in === 3600, JSON.stringify(t))
    const again = await exchange(code)
    expect(again.status === 400 && (await again.json()).error === 'invalid_grant', 'код сработал дважды')
    expect((await raw('initialize', {}, refresh)).status === 401, 'refresh принят как access')
  })
  await step('Обновление токена', async () => {
    const t = await (await token({ grant_type: 'refresh_token', refresh_token: refresh })).json()
    access = t.access_token
    expect(access && t.refresh_token, JSON.stringify(t))
    expect((await token({ grant_type: 'refresh_token', refresh_token: access })).status === 400, 'access принят как refresh')
  })
  await step('MCP: знакомство и список действий', async () => {
    const i = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    expect(i.serverInfo.name === 'shop-tasks' && /Alif Shop/.test(i.instructions), JSON.stringify(i))
    const { tools } = await rpc('tools/list', {})
    expect(tools.map((t) => t.name).join() === 'team_info,find_tasks,get_task,create_task,assign_task,update_task,archive_task,remind_me', tools.map((t) => t.name).join())
    expect(tools.every((t) => t.annotations.readOnlyHint !== undefined), 'нет пометок')
  })
  const names = Object.fromEntries(sql("select email||'='||full_name from profiles").split('\n').map((l) => l.split('=')))
  const B = names['boss@test.local'], E = names['exec1@test.local']
  await step('Создать и назначить: автор, история, колокольчик и Telegram коллеге', async () => {
    const info = await call('team_info')
    expect(info.me === B && info.people.includes(E) && info.task_types.includes('Встреча'), JSON.stringify(info))
    tg.length = 0
    const r = await call('create_task', { title: 'Фото JYSK', type: 'фото и видео', partner: 'JYSK', assignees: [E.toUpperCase()], due: '2027-01-15', priority: 'high' })
    expect(r.created?.assignees[0] === E && !r.warning, JSON.stringify(r))
    expect(sql("select created_by||'|'||in_queue||'|'||priority from tasks where id=1") === `${boss}|false|high`, 'строка задачи')
    expect(sql(`select count(*) from task_history where actor_id is distinct from '${boss}'`) === '0', 'автор в истории')
    expect(sql(`select kind from notifications where user_id='${ex}'`) === 'assigned' && tg.some((x) => x.chat_id === 2 && /Вам назначена задача/.test(x.text)), 'коллега не узнал')
    const m = await call('create_task', { title: '15:00 План', type: 'Встреча', assignees: [B, E], due: '2027-01-15' })
    expect(m.created.assignees.length === 2, JSON.stringify(m))
  })
  await step('Поиск и просмотр', async () => {
    expect((await call('find_tasks', { query: 'jysk,(%' })).tasks.length === 1, 'поиск')
    expect((await call('find_tasks', { assignee: B })).tasks.map((t) => t.id).join() === '2', 'по человеку')
    const t = await call('get_task', { id: 1 })
    expect(t.type === 'Фото и видео' && t.assignees[0] === E, JSON.stringify(t))
  })
  await step('Изменить, прокомментировать, снять, закрыть, в архив и обратно', async () => {
    await call('update_task', { id: 1, due: null, comment: 'Срочно' })
    expect(sql('select due_date is null from tasks where id=1') === 't' && sql('select author_id from task_comments where task_id=1') === boss, 'срок или комментарий')
    const a = await call('assign_task', { id: 2, remove: [E] })
    expect(a.updated.assignees.join() === B, JSON.stringify(a))
    await call('update_task', { id: 1, status: 'not_done', reason: 'Партнёр отказался' })
    expect(sql("select status||'|'||reason_comment from tasks where id=1") === 'not_done|Партнёр отказался', 'закрытие')
    await call('archive_task', { id: 1 }); expect(sql('select bin from tasks where id=1') === 'archive', 'архив')
    await call('archive_task', { id: 1, restore: true }); expect(sql('select bin is null from tasks where id=1') === 't', 'возврат')
  })
  await step('Напоминание себе: только в свой колокольчик, целиком, без повтора и без Telegram', async () => {
    tg.length = 0
    const text = 'План на сегодня:\n1. Оценочный лист\n2. Стиралка\n3. Встреча в 15:00'
    expect((await call('remind_me', { text })).shown && (await call('remind_me', { text })).repeated, 'повтор')
    expect((await call('remind_me', { text: 'Пора', task_id: 2 })).shown && (await call('remind_me', { text: 'x', task_id: 999 })).error, 'задача')
    expect(sql("select count(*)||':'||count(distinct user_id)||':'||min(user_id::text) from notifications where kind='remind'") === `2:1:${boss}`, 'получатель')
    await fetch(`${BASE}/api/reminders`, { method: 'POST' }); expect(!tg.length, 'ушло в Telegram')
    const see = async (email, opts) => { const c = await browser.newContext(opts), p = await c.newPage(); p.setDefaultTimeout(10000); await p.goto(BASE); await p.fill('input[type=email]', email); await p.fill('input[type=password]', 'Test12345!'); await p.click('button:has-text("Войти")'); await p.locator('.bell-btn:visible').click(); await p.waitForSelector('.notif-item'); return [c, p] }
    for (const [k, o] of [['pc', {}], ['mob', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]]) {
      const [c, p] = await see('boss@test.local', o); await p.locator('.notif-item:has-text("Стиралка")').waitFor(); await p.screenshot({ path: `${SHOTS}/remind-me-${k}.png` })
      if (k === 'mob') { await p.click('.notif-item:has-text("Пора")'); await p.locator('.peek:has-text("15:00 План")').waitFor() }
      await c.close()
    }
    const [c, p] = await see('exec1@test.local'); expect(!(await p.locator('.notif-item:has-text("Стиралка")').count()), 'видит коллега'); await c.close()
  })
  await step('Понятные ошибки, ничего лишнего не создаётся', async () => {
    const bad = [await call('create_task', { title: 'x', type: 'Другое', assignees: ['Никто'] }), await call('create_task', { title: 'x', type: 'Нет', assignees: [] }), await call('update_task', { id: 2, status: 'not_done' }), await call('get_task', { id: 999 }), await call('assign_task', { id: 2, remove: [B] })]
    expect(bad.every((x) => x.error) && sql('select count(*) from tasks') === '2', JSON.stringify(bad))
  })
  await step('Параллельные вызовы не мешают друг другу', async () => {
    for (let i = 0; i < 8; i++) {
      const r = await Promise.all([call('team_info'), call('find_tasks'), call('get_task', { id: 2 }), call('find_tasks', { state: 'closed' }), call('team_info')])
      expect(r.every((x) => !x.error), JSON.stringify(r.filter((x) => x.error)))
    }
  })
  await step('Сессии не копятся, другие входы сотрудника целы', async () => {
    const before = sql(`select count(*) from auth.sessions where user_id='${boss}'`)
    await call('team_info')
    expect(sql(`select count(*) from auth.sessions where user_id='${boss}'`) === before && before !== '0', 'сессии: ' + before)
  })
  await step('Перестал быть руководителем — доступа нет', async () => {
    sql(`update profiles set role='executor' where id='${boss}'`)
    const s = (await raw('tools/list', {})).status
    sql(`update profiles set role='manager' where id='${boss}'`)
    expect(s === 401 && (await raw('tools/list', {})).status === 200, String(s))
  })
  await step('«Отключить» в профиле сразу закрывает доступ', async () => {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage()
    await p.goto(`${BASE}/#profile`)
    await p.fill('input[type=email]', 'boss@test.local'); await p.fill('input[type=password]', 'Test12345!'); await p.click('button:has-text("Войти")')
    await p.click('button:has-text("Отключить")')
    await p.waitForSelector('code:has-text("/api/claude")')
    await p.locator('.card:has(code:has-text("/api/claude"))').screenshot({ path: `${SHOTS}/claude-profile.png` })
    expect((await raw('tools/list', {})).status === 401 && (await token({ grant_type: 'refresh_token', refresh_token: refresh })).status === 400, 'доступ остался')
  })
  await browser.close(); fake.close()
  console.log(failed ? `\nОшибок: ${failed}` : '\nВсё прошло')
  process.exit(failed ? 1 : 0)
})()
