import { createHash, timingSafeEqual } from 'node:crypto'
import { admin, tg, esc } from './shared.mjs'

// Раздел «Бот заявок»: связь с ботом заявок (Google Apps Script) по договору из ТЗ.
// Ключ BOT_PANEL_KEY и адрес BOT_PANEL_URL задаются в настройках Cloudflare и никуда не отдаются.

export const NOT_CONNECTED = 'Раздел ещё не подключён к боту заявок'
export const BOT_FAILED = 'Бот заявок не ответил, попробуйте ещё раз'
export const connected = () => Boolean(process.env.BOT_PANEL_URL && process.env.BOT_PANEL_KEY)

// Сравнение ключа за постоянное время (сравниваем хэши одинаковой длины)
export function keyMatches(given) {
  const key = process.env.BOT_PANEL_KEY
  if (!key || !given) return false
  const a = createHash('sha256').update(String(given)).digest()
  const b = createHash('sha256').update(key).digest()
  return timingSafeEqual(a, b)
}

// Запрос к боту заявок. Apps Script отвечает перенаправлением 302 — идём за ним.
// Результат смотрим в теле: { ok, result } или { ok: false, error }.
// бот заявок ещё не знает команду (новые op добавляются в боте отдельно)
export const unknownOp = (r) => r.failed && !r.lost && /unknown|неизвестн|not supported|bad_op/i.test(r.error || '')

export async function callBot(op, fields = {}, timeoutMs = 30000) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(process.env.BOT_PANEL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fields, key: process.env.BOT_PANEL_KEY, op }), // key и op не перезаписываются полями
      redirect: 'follow',
      signal: ctl.signal,
    })
    const text = await res.text()
    let body
    try { body = JSON.parse(text) } catch { body = null }
    if (!body || body.ok !== true) {
      // в журнал — без ключа и без тела запроса
      console.error(`bot-panel ${op}: HTTP ${res.status}`, body ? String(body.error || 'ok=false').slice(0, 300) : `не JSON: ${text.slice(0, 120)}`)
      return { failed: true, error: body ? String(body.error || '') : '' }
    }
    return { result: body.result }
  } catch (e) {
    console.error(`bot-panel ${op}:`, e.name === 'AbortError' ? 'нет ответа' : e.message)
    return { failed: true, lost: true }
  } finally {
    clearTimeout(timer)
  }
}

// Уровень доступа сотрудника: null — нет доступа. Отключённый или удалённый — тоже нет.
export async function accessOf(profile) {
  if (!profile?.active || profile.deleted_at) return null
  const { data } = await admin.from('bot_access').select('level').eq('user_id', profile.id).maybeSingle()
  return data?.level || null
}

const cut = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n - 1) + '…' : t
}
// id вопроса попадает в callback_data (до 64 байт), поэтому принимаем только короткие простые id
export const safeQid = (id) => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(id)

export function questionText(q) {
  const head = `❓ <b>Нужно решение${q.taskNo ? ` · заявка № ${esc(q.taskNo)}` : ''}</b>${q.partner ? `\nПартнёр: ${esc(q.partner)}` : ''}`
  return `${head}\n\n${esc(cut(q.title, 600))}${q.note ? `\n\n<i>${esc(cut(q.note, 900))}</i>` : ''}`
}
export function questionKeyboard(q, site) {
  const rows = []
  if (safeQid(q.id))
    (Array.isArray(q.options) ? q.options : []).slice(0, 8).forEach((o, i) => {
      rows.push([{ text: `${i === q.rec ? '⭐ ' : ''}${cut(o?.label, 40)}`, callback_data: `bq:${q.id}:${i}` }])
    })
  rows.push([{ text: 'Открыть на сайте', url: `${site}/#bot` }])
  return { inline_keyboard: rows }
}
export function messageText(m) {
  const who = [m.partner, m.author].filter(Boolean).map(esc).join(' · ')
  return `💬 <b>Сообщение партнёра</b>${who ? `\n${who}` : ''}\n\n${esc(cut(m.text, 1500))}`
}
export const messageKeyboard = (site) => ({ inline_keyboard: [[{ text: 'Ответить на сайте', url: `${site}/#bot` }]] })

// Событие от бота заявок → колокольчик и Telegram тем, кто отвечает. Повтор события не дублирует уведомление.
export async function onBotEvent(body, site) {
  const ev = body?.event
  const item = ev === 'question' ? body.question : ev === 'message' ? body.message : null
  if (!item || typeof item !== 'object') return { status: 400, body: { ok: false, error: 'bad_request' } }
  const ref = ev === 'question' ? `bq:${String(item.id ?? '')}` : `bm:${String(item.row ?? '')}:${String(item.messageId ?? '')}`
  if (ref.length > 120 || (ev === 'question' && !item.id) || (ev === 'message' && item.row == null)) return { status: 400, body: { ok: false, error: 'bad_request' } }

  const { data: acc } = await admin.from('bot_access').select('user_id, profiles!bot_access_user_id_fkey(id, active, deleted_at, telegram_chat_id)').eq('level', 'answer')
  const people = (acc || []).map((a) => a.profiles).filter((p) => p && p.active && !p.deleted_at)
  if (!people.length) return { status: 200, body: { ok: true, sent: 0 } }

  const text = ev === 'question'
    ? cut(`${item.taskNo ? `Заявка № ${item.taskNo}: ` : ''}${item.title || 'Вопрос по заявке'}`, 300)
    : cut(`${item.partner ? `${item.partner}: ` : ''}${item.text || 'Сообщение партнёра'}`, 300)
  const { data: fresh, error } = await admin.from('notifications')
    .upsert(people.map((p) => ({ user_id: p.id, kind: 'bot', text, ref })), { onConflict: 'user_id,ref', ignoreDuplicates: true })
    .select('user_id')
  if (error) throw error
  const newIds = new Set((fresh || []).map((r) => r.user_id))
  // повтор события: Telegram уже ушёл раньше; считаем, скольким он ушёл, чтобы бот не дублировал в командные чаты
  if (!newIds.size) return { status: 200, body: { ok: true, sent: people.filter((p) => p.telegram_chat_id).length, duplicate: true } }

  let sent = 0
  for (const p of people) {
    if (!newIds.has(p.id) || !p.telegram_chat_id) continue
    const r = await tg('sendMessage', {
      chat_id: p.telegram_chat_id,
      text: ev === 'question' ? questionText(item) : messageText(item),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: ev === 'question' ? questionKeyboard(item, site) : messageKeyboard(site),
    })
    if (r.ok) sent++
    else console.error('bot-panel tg:', r.description)
  }
  return { status: 200, body: { ok: true, sent } }
}

// Кнопка варианта под вопросом в Telegram: bq:<id>:<номер>
export async function onBotQuestionButton(cb) {
  const m = /^bq:([A-Za-z0-9_.-]{1,40}):(\d{1,2})$/.exec(cb.data || '')
  const say = (text, alert) => tg('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text: cut(text, 190), show_alert: !!alert } : {}) })
  const keyboard = (reply_markup) => cb.message && tg('editMessageReplyMarkup', { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup })
  if (!m) return say()
  const { data: me } = await admin.from('profiles').select('id, full_name, active, deleted_at').eq('telegram_chat_id', cb.message?.chat?.id ?? cb.from.id).eq('active', true).maybeSingle()
  if (!me) return say('Этот чат не привязан к сотруднику', true)
  if ((await accessOf(me)) !== 'answer') return say('У вас нет права отвечать в разделе «Бот заявок»', true)
  if (!connected()) return say(NOT_CONNECTED, true)
  const option = Number(m[2])
  // название варианта берём из самой кнопки, которую нажали
  const btn = cb.message?.reply_markup?.inline_keyboard?.flat().find((b) => b.callback_data === cb.data)
  const label = cut(String(btn?.text || `вариант ${option + 1}`).replace(/^⭐\s*/, ''), 60)
  const r = await callBot('answerQuestion', { id: m[1], option, by: me.full_name })
  if (r.failed) return say(BOT_FAILED, true)
  const res = r.result || {}
  if (res.done) {
    await say('Ответ передан в обработку')
    return keyboard({ inline_keyboard: [[{ text: `✅ Ваш ответ: ${label}`, callback_data: 'noop' }]] })
  }
  const msg = res.message || 'Не получилось ответить'
  await say(msg, true)
  if (res.reason === 'already' || res.reason === 'not_found') return keyboard({ inline_keyboard: [[{ text: cut(msg, 60), callback_data: 'noop' }]] })
}
