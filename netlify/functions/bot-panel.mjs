import { json, currentProfile, safe } from '../lib/shared.mjs'
import { NOT_CONNECTED, BOT_FAILED, connected, keyMatches, callBot, accessOf, onBotEvent } from '../lib/botpanel.mjs'

// Что браузер может попросить у бота заявок и какие поля для этого нужны. by подставляет сервер.
const str = (max) => (v) => (typeof v === 'string' || typeof v === 'number') && String(v).trim() !== '' && String(v).length <= max ? String(v) : undefined
const row = (v) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined)
const text = (v) => (typeof v === 'string' && v.trim() && v.length <= 3500 ? v.trim() : undefined)
const option = (v) => (Number.isInteger(v) && v >= 0 && v < 50 ? v : undefined)
const OPS = {
  answerQuestion: { id: str(60), option, text },
  answerPartner: { row, messageId: str(60), text },
  closeMessage: { row, messageId: str(60) },
  messageToTask: { row, messageId: str(60) },
  takeTask: { no: str(20) },
  closeTask: { no: str(20) },
}
const REQUIRED = {
  answerQuestion: ['id'],
  answerPartner: ['row', 'messageId', 'text'],
  closeMessage: ['row', 'messageId'],
  messageToTask: ['row', 'messageId'],
  takeTask: ['no'],
  closeTask: ['no'],
}

export default safe(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  // 1. Событие от бота заявок (вопрос или сообщение партнёра)
  const botKey = req.headers.get('x-bot-key')
  if (botKey !== null) {
    if (!keyMatches(botKey)) return json({ ok: false, error: 'forbidden' }, 403)
    const body = await req.json().catch(() => null)
    const r = await onBotEvent(body, new URL(req.url).origin)
    return json(r.body, r.status)
  }

  // 2. Сотрудник из раздела «Бот заявок»
  const me = await currentProfile(req)
  if (!me) return json({ error: 'Нужен вход' }, 401)
  const level = await accessOf(me)
  if (!level) return json({ error: 'Нет доступа к разделу «Бот заявок»' }, 403)
  const body = await req.json().catch(() => ({}))
  const op = body?.op

  if (op === 'access') return json({ level, connected: connected() })
  if (!connected()) return json({ error: NOT_CONNECTED, notConnected: true }, 503)

  if (op === 'panel') {
    const r = await callBot('panel')
    if (r.failed) return json({ error: BOT_FAILED }, 502)
    const p = r.result || {}
    return json({ level, panel: { questions: p.questions || [], messages: p.messages || [], tasks: p.tasks || [] } })
  }

  const spec = OPS[op]
  if (!spec) return json({ error: 'Неизвестное действие' }, 400)
  if (level !== 'answer') return json({ error: 'У вас доступ только на просмотр' }, 403)
  const fields = {}
  for (const [k, check] of Object.entries(spec)) {
    const v = check(body[k])
    if (v !== undefined) fields[k] = v
  }
  if (REQUIRED[op].some((k) => fields[k] === undefined)) return json({ error: 'Не хватает данных для действия' }, 400)
  if (op === 'answerQuestion' && (fields.option === undefined) === (fields.text === undefined)) return json({ error: 'Выберите вариант или напишите ответ' }, 400)
  fields.by = me.full_name

  // действие не повторяем: при обрыве сообщение партнёру могло уже уйти — пусть сайт перечитает список
  const r = await callBot(op, fields)
  if (r.failed) return json({ error: r.lost ? 'Бот заявок не ответил. Проверьте список: действие могло выполниться.' : BOT_FAILED, reload: true }, 502)
  const res = r.result || {}
  return json({ done: !!res.done, reason: res.reason || null, message: res.message || null })
})
