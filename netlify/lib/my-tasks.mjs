import { Buffer } from 'node:buffer'
import { admin, tg, esc } from './shared.mjs'
import { signInAs } from './act-as.mjs'
import { readReminder, sayWhen } from './when.mjs'
import notify from '../functions/notify.mjs'

// «Мои задачи» в боте: сотрудник видит и меняет только то, где он сам ответственный.
// Черновик новой задачи хранится прямо в сообщении бота, поэтому таблиц для этого нет.
const MENU = { new: '🆕 Новые', work: '🔧 В работе', late: '⏰ Просроченные', done: '✅ Завершить', add: '➕ Новая задача' }
export const menuKeyboard = { keyboard: [[{ text: MENU.new }, { text: MENU.work }], [{ text: MENU.late }, { text: MENU.done }], [{ text: MENU.add }]], resize_keyboard: true, is_persistent: true, input_field_placeholder: 'Новая задача: текст или голос' }
const LISTS = {
  new: { title: '🆕 Ваши новые задачи', empty: 'Новых задач у вас нет.', act: 's', filter: (q) => q.eq('status', 'new') },
  work: { title: '🔧 Ваши задачи в работе', empty: 'В работе у вас ничего нет.', act: 'd', filter: (q) => q.eq('status', 'in_progress') },
  late: { title: '⏰ Ваши просроченные задачи', empty: 'Просроченных задач у вас нет 👍', act: 'd', filter: (q) => q.not('status', 'in', '(done,not_done)').lt('due_date', day(0)) },
  done: { title: '✅ Какую задачу завершить?', empty: 'Открытых задач у вас нет.', act: 'd', filter: (q) => q.not('status', 'in', '(done,not_done)') },
}
const ACTS = {
  s: { to: 'in_progress', button: '▶️ Взять', said: '🔧 Взята в работу', undo: { text: '✅ Завершить', act: 'd' } },
  d: { to: 'done', button: '✅ Завершить', said: '✅ Завершена', undo: { text: '↩️ Вернуть в работу', act: 'b' } },
  b: { to: 'in_progress', said: '↩️ Снова в работе', undo: { text: '✅ Завершить', act: 'd' } },
}
const SHOWN = 10, TEXT_MAX = 3000, VOICE_SEC = 180
const day = (plus) => new Date(Date.now() + 5 * 36e5 + plus * 864e5).toISOString().slice(0, 10) // Душанбе, UTC+5
const ru = (d) => d.split('-').reverse().slice(0, 2).join('.')
const must = ({ data, error, count }) => { if (error) throw error; return count == null ? data : { rows: data, count } }
const say = (chat, text, extra) => tg('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra })
const same = (a, b) => a.replace(/\uFE0F/g, '').trim() === b.replace(/\uFE0F/g, '') // телефоны по-разному шлют значки

export async function linkedPerson(chatId) {
  return must(await admin.from('profiles').select('id,full_name,email,role').eq('telegram_chat_id', chatId).eq('active', true).is('deleted_at', null).maybeSingle())
}

// Только задачи, где человек ответственный. Любой запрос к задачам в этом файле начинается отсюда.
const mine = (me, fields, opts) => admin.from('tasks').select(`${fields},mine:task_assignees!inner(user_id)`, opts).eq('mine.user_id', me.id).is('bin', null)

async function sendList(chat, me, key, site) {
  const l = LISTS[key]
  const [{ rows, count }, asks] = await Promise.all([
    l.filter(mine(me, 'id,title,partner,due_date,status', { count: 'exact' })).order('due_date', { ascending: true, nullsFirst: false }).order('id', { ascending: false }).limit(SHOWN).then(must),
    key === 'new' ? admin.from('tasks').select('id,title').eq('request_to', me.id).eq('request_state', 'pending').is('bin', null).order('id').limit(SHOWN).then(must) : [],
  ])
  const line = (t) => `<a href="${site}/#task/${t.id}">№${t.id}</a> ${esc(t.title.slice(0, 200))}${t.partner ? ` · ${esc(t.partner.slice(0, 60))}` : ''}${t.due_date ? ` · ${t.due_date < day(0) ? '⏰ ' : ''}до ${ru(t.due_date)}` : ''}`
  const text = [
    rows.length ? `<b>${l.title}: ${count}</b>\n\n${rows.map(line).join('\n\n')}` : l.empty,
    count > rows.length && `Показаны первые ${rows.length}, остальные <a href="${site}/#home">на сайте</a>.`,
    asks.length && `<b>🤝 Вам предлагают, ответьте на сайте:</b>\n${asks.map(line).join('\n')}`,
  ].filter(Boolean).join('\n\n')
  // новую задачу сначала берут в работу, остальные завершают
  const buttons = rows.map((t) => ({ text: `${ACTS[l.act].button} №${t.id}`, callback_data: `my:${l.act}:${t.id}` }))
  const inline_keyboard = []
  while (buttons.length) inline_keyboard.push(buttons.splice(0, 2))
  await say(chat, text, { reply_markup: rows.length ? { inline_keyboard } : menuKeyboard })
}

const draftKeyboard = (r) => ({ inline_keyboard: r ? [
  // время напоминания (в минутах) и срок лежат в самой кнопке
  [{ text: `Создать, срок ${ru(r.due)}`, callback_data: `my:c:${r.due}:${r.at / 6e4 | 0}` }],
  [{ text: 'Создать без срока', callback_data: `my:c:n:${r.at / 6e4 | 0}` }],
  [{ text: '✖️ Не создавать', callback_data: 'my:x' }],
] : [
  [{ text: 'Срок сегодня', callback_data: 'my:c:0' }, { text: 'Срок завтра', callback_data: 'my:c:1' }],
  [{ text: 'Создать без срока', callback_data: 'my:c:n' }],
  [{ text: '✖️ Не создавать', callback_data: 'my:x' }],
] })
// ОРП не ставит задачи себе: его заявка, как и на сайте, идёт в общую очередь
const sendDraft = (chat, me, text) => {
  if (text.length > TEXT_MAX) return say(chat, 'Слишком длинно для одной задачи. Сократите текст или создайте её на сайте.')
  const r = readReminder(text)
  const note = r?.at ? `🔔 Напомню ${sayWhen(r.at)}\n` : r ? '🔔 Не понял, когда напомнить. Можно прислать ещё раз с датой, например: «напомни 4 января в 10».\n' : ''
  return say(chat, `<b>${me.role === 'requester' ? '📝 Новая заявка в общую очередь' : '📝 Новая задача для вас'}</b>\n\n${esc(r?.text || text)}\n\n${note}Создать?`, { reply_markup: draftKeyboard(r?.at && r) })
}
const draftText = (s) => { const a = s.indexOf('\n\n'), b = s.lastIndexOf('\n\n'); return a >= 0 && b > a ? s.slice(a + 2, b).trim() : '' }

async function hear(chat, voice, ai) {
  if (!ai) return say(chat, 'Голосовые пока не работают. Напишите текстом.')
  if (voice.duration > VOICE_SEC) return say(chat, `Запись длиннее ${VOICE_SEC / 60} минут. Запишите короче или напишите текстом.`)
  tg('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {})
  try {
    const f = await tg('getFile', { file_id: voice.file_id })
    if (!f.ok) throw new Error(f.description || 'getFile')
    const r = await fetch(`${process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${f.result.file_path}`)
    if (!r.ok) throw new Error(`файл не скачался: ${r.status}`)
    const out = await ai.run('@cf/openai/whisper-large-v3-turbo', { audio: Buffer.from(await r.arrayBuffer()).toString('base64'), language: 'ru', vad_filter: true })
    const text = (out.text || '').trim()
    if (text) return text
    await say(chat, 'Не расслышал слов. Запишите ещё раз или напишите текстом.')
  } catch (e) {
    console.error('voice:', e.message)
    await say(chat, /neuron|allocation/i.test(e.message) ? 'Бесплатный лимит голосовых на сегодня закончился, обновится в 5:00. Напишите текстом.' : 'Не смог расшифровать голосовое. Запишите ещё раз или напишите текстом.')
  }
}

// Сообщение привязанного сотрудника: кнопка меню, текст или голос
export async function onMyMessage(msg, me, site, ai) {
  const chat = msg.chat.id
  try {
    const voice = msg.voice || msg.audio
    if (voice) {
      const text = await hear(chat, voice, ai)
      if (typeof text === 'string') await sendDraft(chat, me, text)
      return
    }
    const text = (msg.text || '').trim()
    if (!text) return
    const key = Object.keys(MENU).find((k) => same(text, MENU[k]))
    if (key === 'add') await say(chat, 'Напишите или надиктуйте задачу одним сообщением. Перед созданием я покажу текст и спрошу срок.\n\nНужно напоминание? Добавьте, например: «напомни 4 января в 10».', { reply_markup: menuKeyboard })
    else if (key) await sendList(chat, me, key, site)
    else if (text.startsWith('/')) await say(chat, `${esc(me.full_name)}, здесь только ваши задачи. Выберите кнопку внизу или пришлите текст либо голосовое, чтобы создать задачу.\n\nОтключить уведомления: /stop`, { reply_markup: menuKeyboard })
    else await sendDraft(chat, me, text)
  } catch (e) {
    console.error('my message:', e.message)
    await say(chat, 'Не получилось, попробуйте ещё раз.')
  }
}

// Действие входом самого сотрудника; коллегам уходят те же уведомления, что и с сайта
async function asPerson(me, site, run) {
  const s = await signInAs(me)
  const tell = async (event, taskId) => {
    const r = await notify(new Request(`${site}/api/notify`, { method: 'POST', headers: { Authorization: `Bearer ${s.token}` }, body: JSON.stringify({ event, taskId }) })).catch((e) => ({ status: e.message }))
    if (!r.ok) console.error('my notify:', event, r.status)
  }
  try { return await run(s.db, tell) } finally { await s.db.auth.signOut({ scope: 'local' }).catch(() => {}) }
}

// Кнопки: my:s|d|b:<id> — взять, завершить, вернуть; my:c:<0|1|n|дата>[:минуты] — создать со сроком и напоминанием; my:x — отменить черновик
export async function onMyButton(cb, site) {
  const [, act, arg, bell] = cb.data.split(':')
  const m = cb.message
  const pop = (text, alert) => tg('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text, show_alert: !!alert } : {}) })
  const keys = (inline_keyboard) => tg('editMessageReplyMarkup', { chat_id: m.chat.id, message_id: m.message_id, reply_markup: { inline_keyboard } })
  const rewrite = (text, inline_keyboard = []) => tg('editMessageText', { chat_id: m.chat.id, message_id: m.message_id, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard } })
  if (!m) return pop()
  try {
    const me = await linkedPerson(m.chat.id)
    if (!me) return await pop('Этот чат не привязан к сотруднику', true)
    if (act === 'x') { await pop(); return await rewrite('Не создаю.') }
    if (act === 'c') return await create(me)
    if (ACTS[act]) return await change(me, ACTS[act], Number(arg))
    await pop()
  } catch (e) {
    console.error('my button:', e.message)
    await pop('Не получилось, попробуйте ещё раз', true)
  }

  async function change(me, a, id) {
    const t = Number.isSafeInteger(id) && id > 0 ? must(await mine(me, 'id,title,status').eq('id', id).maybeSingle()) : null
    const left = (m.reply_markup?.inline_keyboard || []).map((r) => r.filter((b) => b.callback_data !== cb.data)).filter((r) => r.length)
    if (!t) { await pop('Этой задачи у вас больше нет', true); return keys(left) }
    if (t.status !== a.to) {
      await asPerson(me, site, async (db, tell) => {
        if (!must(await db.from('tasks').update({ status: a.to, reason: null, reason_comment: null }).eq('id', id).select('id')).length) throw new Error('база не дала изменить')
        if (a.to === 'done') await tell('closed', id)
      })
    }
    await pop(a.said)
    await keys(left)
    await say(m.chat.id, `${a.said}\n<a href="${site}/#task/${id}">№${id}</a> ${esc(t.title)}`, { reply_markup: { inline_keyboard: [[{ text: a.undo.text, callback_data: `my:${a.undo.act}:${id}` }]] } })
  }

  async function create(me) {
    const text = draftText(m.text || '')
    if (!text || !/^([01n]|\d{4}-\d\d-\d\d)$/.test(arg || '') || !/^\d{0,9}$/.test(bell || '')) return pop('Черновик устарел, пришлите задачу ещё раз', true)
    // Убрать кнопки у Telegram получается только раз, поэтому двойное нажатие не создаст две задачи
    if (!(await keys([])).ok) return pop()
    const due = arg === 'n' ? null : arg.length > 1 ? arg : day(Number(arg))
    const at = bell ? new Date(Number(bell) * 6e4) : null
    let rang = !at
    const queue = me.role === 'requester'
    const short = text.length <= 150 && !text.includes('\n')
    const title = short ? text.replace(/\.$/, '') : `${text.split('\n')[0].slice(0, 150).trim()}…`
    let id
    try {
      await asPerson(me, site, async (db, tell) => {
        const type = must(await db.from('task_types').select('id').eq('name', 'Другое').eq('active', true).maybeSingle())
        id = must(await db.from('tasks').insert({ title, description: short ? null : text, type_id: type?.id || null, due_date: due, created_by: me.id, in_queue: true }).select('id').single()).id
        if (queue) await tell('created', id)
        else must(await db.from('task_assignees').insert({ task_id: id, user_id: me.id, assigned_by: me.id }))
        if (at) {
          const { error } = await db.from('reminders').insert({ kind: 'remind', task_id: id, user_id: me.id, created_by: me.id, text: title.slice(0, 300), at: at.toISOString() })
          if (error) console.error('my remind:', error.message)
          else rang = true
        }
      })
    } catch (e) {
      console.error('my create:', e.message)
      if (!id) { await keys(m.reply_markup?.inline_keyboard || draftKeyboard().inline_keyboard); return pop('Не получилось, попробуйте ещё раз', true) }
      await pop()
      return rewrite(`Задача №${id} создана, но осталась в общей очереди. Проверьте её на сайте: ${site}/#task/${id}`)
    }
    await pop('Создано')
    await rewrite(`✅ ${queue ? 'Заявка отправлена в общую очередь' : 'Задача создана'}\n<a href="${site}/#task/${id}">№${id}</a> ${esc(title)}${due ? `\nСрок: ${ru(due)}` : ''}${at ? (rang ? `\n🔔 Напомню ${sayWhen(at)}` : '\n⚠️ Напоминание не поставилось, создайте его ещё раз.') : ''}`, queue ? [] : [[{ text: ACTS.s.button, callback_data: `my:s:${id}` }]])
  }
}
