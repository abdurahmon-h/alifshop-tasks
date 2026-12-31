// Автотест «мои задачи» в боте: каждый видит и меняет только своё, новая задача текстом и голосом.
// Сервер на 8888 не нужен: вызывает функцию сайта напрямую. Telegram и расшифровка — заглушки внутри теста.
// Ключи локальной базы: SUPABASE_SERVICE_ROLE_KEY и SUPABASE_ANON_KEY (npx supabase status -o env).
const { execFileSync } = require('child_process')
const http = require('http')
const path = require('path')
const { pathToFileURL } = require('url')
const DB = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!/127\.0\.0\.1|localhost/.test(DB)) throw new Error('Только локальная база')
Object.assign(process.env, { SUPABASE_URL: 'http://127.0.0.1:54321', TELEGRAM_API_BASE: 'http://127.0.0.1:8897', TELEGRAM_BOT_TOKEN: 'test', TELEGRAM_WEBHOOK_SECRET: 'test-secret' })
const sql = (q) => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-qtAc', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
const expect = (c, m) => { if (!c) throw new Error(m) }
let failed = 0
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name) } catch (e) { failed++; console.log('FAIL', name, '—', e.message.split('\n').slice(0, 4).join(' | ')) } }

// Telegram: помнит кнопки сообщений и, как настоящий, отказывает, если кнопки не изменились
let log = [], nextId = 100
const shown = new Map()
const fake = http.createServer((q, r) => {
  const parts = []
  q.on('data', (c) => parts.push(c)).on('end', () => {
    const method = q.url.split('/').pop(), send = (o) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)) }
    if (q.url.startsWith('/file/')) return r.end('звук')
    const b = JSON.parse(Buffer.concat(parts).toString() || '{}')
    log.push({ method, ...b })
    if (method === 'getFile') return send({ ok: true, result: { file_path: 'voice/1.oga' } })
    const id = b.message_id || (method === 'sendMessage' ? nextId++ : 0)
    const keys = JSON.stringify(b.reply_markup?.inline_keyboard || [])
    if (method === 'editMessageReplyMarkup' && shown.get(id)?.keys === keys) return send({ ok: false, error_code: 400, description: 'message is not modified' })
    if (id && method !== 'answerCallbackQuery') shown.set(id, { keys, text: (b.text ?? shown.get(id)?.text ?? '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') })
    send({ ok: true, result: { message_id: id } })
  })
}).listen(8897)

;(async () => {
  const { onRequest } = await import(pathToFileURL(path.join(__dirname, '../functions/api/[fn].js')).href)
  let heard = 'Позвонить в Artel завтра.'
  const AI = { run: async () => { if (heard instanceof Error) throw heard; return { text: heard } } }
  const hook = async (body, env = { AI }) => {
    log = []
    const r = await onRequest({ params: { fn: 'telegram' }, env, request: new Request('https://site.test/api/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'test-secret' }, body: JSON.stringify(body) }) })
    expect(r.status === 200, 'ответ ' + r.status)
    return log
  }
  const write = (chat, text, type = 'private') => hook({ message: { chat: { id: chat, type }, text } })
  const voice = (chat, env, duration = 5) => hook({ message: { chat: { id: chat, type: 'private' }, voice: { file_id: 'f', duration } } }, env)
  const last = () => Math.max(...shown.keys())
  const press = (chat, data, id = last()) => hook({ callback_query: { id: 'q', data, from: { id: chat }, message: { message_id: id, chat: { id: chat }, text: shown.get(id)?.text, reply_markup: { inline_keyboard: JSON.parse(shown.get(id)?.keys || '[]') } } } })
  const said = (l, chat) => l.filter((x) => x.method === 'sendMessage' && (!chat || x.chat_id === chat)).map((x) => x.text).join('\n')

  sql('truncate public.tasks, public.notifications restart identity cascade')
  sql("update profiles set active=true, telegram_chat_id = case email when 'boss@test.local' then 1 when 'exec1@test.local' then 2 when 'exec2@test.local' then 3 when 'orp@test.local' then 4 end")
  const id = Object.fromEntries(sql("select split_part(email,'@',1)||'='||id from profiles").split('\n').map((l) => l.split('=')))
  const task = (title, who, status = 'new', due = 'null') => {
    const t = sql(`insert into tasks (title,status,due_date,created_by,in_queue) values ('${title}','new',${due},'${id.boss}',true) returning id`)
    if (who) sql(`insert into task_assignees (task_id,user_id,assigned_by) values (${t},'${id[who]}','${id.boss}')`)
    if (status !== 'new') sql(`update tasks set status='${status}' where id=${t}`)
    return t
  }
  const status = (t) => sql(`select status from tasks where id=${t}`)
  const a = task('Моя новая', 'exec1'), b = task('Моя в работе', 'exec1', 'in_progress', "current_date-3")
  const c = task('ЧУЖАЯ новая', 'exec2'), d = task('ЧУЖАЯ в работе', 'exec2', 'in_progress', "current_date-3"), q = task('ЧУЖАЯ в очереди')
  const bin = task('ЧУЖАЯ в архиве', 'exec1'); sql(`update tasks set bin='archive' where id=${bin}`)

  await step('списки показывают только свои задачи', async () => {
    for (const [who, chat] of [['исполнитель', 2], ['руководитель', 1], ['ОРП', 4]]) for (const k of ['🆕 Новые', '🔧 В работе', '⏰ Просроченные', '✅ Завершить']) {
      const l = await write(chat, k)
      expect(!JSON.stringify(l).includes('ЧУЖАЯ'), `${who}: в «${k}» чужая задача`)
      expect(l.every((x) => x.chat_id === chat), 'ушло в другой чат')
      if (chat === 2) expect(said(l).includes(k === '🆕 Новые' ? 'Моя новая' : 'Моя в работе'), `нет своей в «${k}»: ${said(l)}`)
      else expect(/нет/.test(said(l)) || /ничего/.test(said(l)), who + ': ' + said(l))
    }
    expect(said(await write(3, '🆕 Новые')).includes('ЧУЖАЯ новая'), 'второй исполнитель не видит своё')
  })
  await step('чужую задачу нельзя взять, завершить или вернуть, даже зная номер', async () => {
    for (const t of [c, d, q, bin, 99999]) for (const act of ['s', 'd', 'b']) {
      const before = t === 99999 ? '' : status(t)
      const l = await press(2, `my:${act}:${t}`)
      expect(l.some((x) => /у вас больше нет/.test(x.text)), 'нет отказа')
      expect(!JSON.stringify(l).includes('ЧУЖАЯ'), 'название чужой задачи видно')
      if (t !== 99999) expect(status(t) === before, 'чужая задача изменилась')
    }
    for (const bad of ['my:d:abc', 'my:d:-1', 'my:d', 'my:zz:1', 'my:c:9']) await press(2, bad)
  })
  await step('своя: взять → завершить → вернуть; в истории сам сотрудник, постановщику уходит сообщение', async () => {
    await write(2, '🆕 Новые')
    const list = last()
    await press(2, `my:s:${a}`, list); expect(status(a) === 'in_progress', 'не взята')
    expect(!shown.get(list).keys.includes(`my:s:${a}`), 'кнопка осталась')
    const l = await press(2, `my:d:${a}`); expect(status(a) === 'done', 'не завершена')
    expect(said(l, 1).includes('Моя новая'), 'постановщик не узнал')
    expect(!said(l, 3) && !said(l, 4), 'ушло посторонним')
    expect(sql(`select count(*) from task_history where task_id=${a} and action='status' and actor_id='${id.exec1}'`) === '2', 'в истории не он')
    await press(2, `my:b:${a}`); expect(status(a) === 'in_progress', 'не вернулась')
  })
  await step('новая задача текстом: сначала черновик, двойное нажатие не создаёт вторую', async () => {
    const n = () => Number(sql('select count(*) from tasks'))
    const was = n()
    await write(2, 'Сверить <цены> & остатки'); const draft = last()
    expect(n() === was, 'создалась без согласия')
    await press(2, 'my:c:1', draft); await press(2, 'my:c:1', draft)
    expect(n() === was + 1, `создано ${n() - was}`)
    const row = sql("select t.title||'|'||(t.due_date-(now() at time zone 'Asia/Dushanbe')::date)||'|'||t.in_queue||'|'||(t.created_by=a.user_id)||'|'||p.email from tasks t join task_assignees a on a.task_id=t.id join profiles p on p.id=a.user_id order by t.id desc limit 1")
    expect(row === 'Сверить <цены> & остатки|1|false|true|exec1@test.local', row)
    await write(2, 'Лишняя'); await press(2, 'my:x'); expect(n() === was + 1, 'отменённая создана')
    await write(2, 'Первая строка\n\nВторая часть\n\nТретья'); await press(2, 'my:c:n')
    expect(sql('select title from tasks order by id desc limit 1') === 'Первая строка…', 'название')
    expect(sql('select description from tasks order by id desc limit 1') === 'Первая строка\n\nВторая часть\n\nТретья', 'описание')
    expect(/Слишком длинно/.test(said(await write(2, 'а'.repeat(3500)))), 'длинный текст')
  })
  await step('голос → черновик → задача; сбои понятны', async () => {
    expect(said(await voice(2)).includes('Позвонить в Artel завтра.'), 'нет черновика')
    await press(2, 'my:c:n')
    expect(sql('select title from tasks order by id desc limit 1') === 'Позвонить в Artel завтра', 'не создана')
    heard = ''; expect(/Не расслышал/.test(said(await voice(2))), 'тишина')
    heard = new Error('used up your daily free allocation of 10,000 neurons'); expect(/лимит/.test(said(await voice(2))), 'лимит')
    expect(/длиннее/.test(said(await voice(2, { AI }, 600))), 'длинная запись')
    expect(/Напишите текстом/.test(said(await voice(2, {}))), 'без AI')
  })
  await step('«напомни» с датой: просьба уходит из названия, напоминание ставится себе и приходит в Telegram', async () => {
    const d = new Date(Date.now() + 5 * 36e5 + 5 * 864e5), when = d.toISOString().slice(0, 10), dm = `${d.getUTCDate()} ${['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'][d.getUTCMonth()]}`
    heard = `Мы заблокировали партнёра. Напомни ${dm} разблокировать обратно.`
    expect(said(await voice(2)).includes(`Напомню ${dm} в 9:00`), 'в черновике нет напоминания')
    const data = JSON.parse(shown.get(last()).keys)[0][0].callback_data
    expect(data.length <= 64, 'кнопка длиннее, чем разрешает Telegram')
    await press(2, data)
    expect(sql("select t.title||'|'||t.due_date||'|'||(r.at at time zone 'Asia/Dushanbe')||'|'||(r.user_id=t.created_by) from tasks t join reminders r on r.task_id=t.id") === `Мы заблокировали партнёра. Разблокировать обратно|${when}|${when} 09:00:00|true`, sql('select title from tasks order by id desc limit 1'))
    expect(shown.get(last()).text.includes(`Напомню ${dm}`), 'не подтвердил')
    sql("update reminders set at = now() - interval '1 minute'"); expect(sql('select fire_reminders()') === '1', 'не сработало')
    log = []; await onRequest({ params: { fn: 'reminders' }, env: {}, request: new Request('https://site.test/api/reminders', { method: 'POST' }) })
    expect(said(log, 2).includes('Разблокировать обратно') && log.length === 1, 'не пришло или ушло лишним')
    const n = sql('select count(*) from tasks')
    await write(2, 'Напомни позвонить партнёру'); expect(/Не понял, когда/.test(shown.get(last()).text), 'не предупредил')
    for (const bad of ['my:c:2027-01-05:abc', 'my:c:2027', "my:c:2027-01-05'"]) await press(2, bad)
    expect(sql('select count(*) from tasks') === n, 'испорченная кнопка создала задачу')
  })
  await step('ОРП: заявка в общую очередь, руководитель узнаёт', async () => {
    expect(/в общую очередь/.test(said(await write(4, 'Проверить кейс'))), 'не предупредил')
    const l = await press(4, 'my:c:n')
    expect(sql(`select in_queue||'|'||(created_by='${id.orp}') from tasks order by id desc limit 1`) === 'true|true', 'не в очереди')
    expect(said(l, 1).includes('Проверить кейс'), 'руководитель не узнал')
  })
  await step('посторонний, отключённый и группа ничего не получают', async () => {
    for (const [chat, type] of [[777, 'private'], [2, 'group']]) {
      const l = await write(chat, '🔧 В работе', type)
      expect(/Подключение — через/.test(said(l)) && !/Моя/.test(said(l)), said(l))
    }
    expect(!said(await voice(777)), 'голос постороннего')
    sql("update profiles set active=false where email='exec1@test.local'")
    expect(!/Моя/.test(said(await write(2, '🔧 В работе'))), 'отключённый видит')
    const l = await press(2, `my:d:${b}`); expect(l.some((x) => /не привязан/.test(x.text)) && status(b) === 'in_progress', 'отключённый изменил')
    sql("update profiles set active=true where email='exec1@test.local'")
  })
  await step('/start показывает кнопки, /stop убирает', async () => {
    expect((await write(2, '/start'))[0].reply_markup.keyboard, 'нет кнопок')
    const l = await write(2, '/stop'); expect(l[0].reply_markup.remove_keyboard, 'кнопки остались')
    const code = sql("update profiles set tg_link_code='abcdef0123456789' where email='exec1@test.local' returning tg_link_code")
    const s = await write(2, `/start ${code}`); expect(/Готово/.test(said(s)) && s[0].reply_markup.keyboard, 'привязка')
  })
  fake.close()
  console.log(failed ? `Упало: ${failed}` : 'Всё прошло')
  process.exit(failed ? 1 : 0)
})()
