import { json, currentProfile, safe } from '../lib/shared.mjs'
import { syncTasks, logAction } from '../lib/botsync.mjs'
import { NOT_CONNECTED, BOT_FAILED, connected, keyMatches, callBot, accessOf, onBotEvent, unknownOp } from '../lib/botpanel.mjs'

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
  sendToPartner: { id: str(60), text },
  broadcast: { ids: (v) => (Array.isArray(v) && v.length >= 1 && v.length <= 500 && v.every((x) => str(60)(x)) ? [...new Set(v.map(String))] : undefined), text },
  setTaskStatus: { no: str(20), status: (v) => (['Новая', 'В работе', 'Черновик'].includes(v) ? v : undefined), comment: (v) => (typeof v === 'string' && v.trim() && v.length <= 1500 ? v.trim() : undefined) },
  setText: { textKey: str(60), text },
  disconnectPartner: { id: str(60), mode: (v) => (['disconnect', 'block', 'unblock'].includes(v) ? v : undefined) },
  renamePartner: { id: str(60), name: (v) => (typeof v === 'string' && v.trim() && v.trim().length <= 80 ? v.trim() : undefined) },
  closeTask: { no: str(20) },
}
const REQUIRED = {
  answerQuestion: ['id'],
  answerPartner: ['row', 'messageId', 'text'],
  closeMessage: ['row', 'messageId'],
  messageToTask: ['row', 'messageId'],
  takeTask: ['no'],
  renamePartner: ['id', 'name'],
  disconnectPartner: ['id', 'mode'],
  sendToPartner: ['id', 'text'],
  broadcast: ['ids', 'text'],
  setTaskStatus: ['no'],
  setText: ['textKey', 'text'],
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
    let links = {}
    try { links = await syncTasks(p.tasks) } catch (e) { console.error('bot sync', e.message) }
    return json({ level, panel: { questions: p.questions || [], messages: p.messages || [], tasks: p.tasks || [], links } })
  }

  // Партнёры, подключённые к боту: только чтение, доступно и уровню «смотрит»
  if (op === 'partners') {
    const r = await callBot('partners')
    if (unknownOp(r)) return json({ partners: null, unsupported: true })
    if (r.failed) return json({ error: BOT_FAILED }, 502)
    const s = (v, n = 200) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, n))
    const n = (v) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : null)
    const list = Array.isArray(r.result?.partners) ? r.result.partners.slice(0, 2000) : []
    return json({
      partners: list.map((p) => ({
        id: s(p.id, 60), name: s(p.name), username: s(p.username, 64), contact: s(p.contact), connectedAt: s(p.connectedAt, 40),
        lastMessageAt: s(p.lastMessageAt, 40), tasks: n(p.tasks), openTasks: n(p.openTasks), status: s(p.status, 40),
      })),
    })
  }

  // Подробности заявки: товары и ход работы. Только чтение. Старый бот не знает команду — отдаём пусто.
  if (op === 'task') {
    const no = str(20)(body.no)
    if (!no) return json({ error: 'Нет номера заявки' }, 400)
    const r = await callBot('task', { no })
    if (r.failed) return json({ task: null, unsupported: unknownOp(r) })
    const t = r.result?.task || {}
    const s = (v, n = 500) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, n))
    const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : [])
    return json({
      task: {
        author: s(t.author, 120),
        items: arr(t.items, 300).map((x) => ({ name: s(x?.name, 300), sku: s(x?.sku, 80), status: s(x?.status, 60), note: s(x?.note, 500) })),
        log: arr(t.log, 200).map((x) => ({ at: s(x?.at, 40), text: s(x?.text, 1000), by: s(x?.by, 120) })),
      },
    })
  }

  // Только чтение: переписка с партнёром, тексты бота, состояние бота
  const sv = (v, n = 500) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, n))
  if (op === 'partnerHistory') {
    const id = str(60)(body.id)
    if (!id) return json({ error: 'Нет партнёра' }, 400)
    const r = await callBot('partnerHistory', { id })
    if (unknownOp(r)) return json({ messages: null, unsupported: true })
    if (r.failed) return json({ error: BOT_FAILED }, 502)
    const list = Array.isArray(r.result?.messages) ? r.result.messages.slice(-300) : []
    return json({ messages: list.map((m) => ({ at: sv(m?.at, 40), from: ['partner', 'bot', 'staff'].includes(m?.from) ? m.from : 'partner', text: sv(m?.text, 4000), by: sv(m?.by, 120) })) })
  }
  if (op === 'texts') {
    const r = await callBot('texts')
    if (unknownOp(r)) return json({ texts: null, unsupported: true })
    if (r.failed) return json({ error: BOT_FAILED }, 502)
    const list = Array.isArray(r.result?.texts) ? r.result.texts.slice(0, 50) : []
    return json({ texts: list.map((t) => ({ key: sv(t?.key, 60), title: sv(t?.title, 120), hint: sv(t?.hint, 300), text: sv(t?.text, 3500) || '' })).filter((t) => t.key) })
  }
  if (op === 'health') {
    const started = Date.now()
    const r = await callBot('health', {}, 15000)
    const ms = Date.now() - started
    if (unknownOp(r)) return json({ reachable: true, ms, unsupported: true })
    if (r.failed) return json({ reachable: false, ms, error: r.lost ? 'Бот заявок не ответил за 15 секунд' : BOT_FAILED })
    const h = r.result || {}
    return json({
      reachable: true, ms, ok: h.ok !== false, version: sv(h.version, 60), lastCheckAt: sv(h.lastCheckAt, 40), lastMessageAt: sv(h.lastMessageAt, 40),
      queue: Number.isFinite(Number(h.queue)) ? Number(h.queue) : null,
      errors: (Array.isArray(h.errors) ? h.errors.slice(0, 20) : []).map((e) => ({ at: sv(e?.at, 40), text: sv(e?.text, 500) })),
    })
  }

  // Вопрос агенту бота заявок: ответ видит только спросивший, ничего не меняется и партнёру не уходит
  if (op === 'askAgent') {
    const q = typeof body.text === 'string' && body.text.trim() && body.text.length <= 2000 ? body.text.trim() : undefined
    if (!q) return json({ error: 'Напишите вопрос агенту (до 2000 символов)' }, 400)
    const ctx = { text: q, by: me.full_name }
    if (row(body.row) && str(60)(body.messageId)) Object.assign(ctx, { row: row(body.row), messageId: str(60)(body.messageId) })
    if (str(60)(body.questionId)) ctx.questionId = str(60)(body.questionId)
    if (str(20)(body.taskNo)) ctx.taskNo = str(20)(body.taskNo)
    const r = await callBot('askAgent', ctx, 60000)
    if (unknownOp(r)) return json({ error: 'Агент в боте заявок ещё не подключён к сайту', unsupported: true }, 501)
    if (r.failed) return json({ error: r.lost ? 'Агент не ответил вовремя, спросите ещё раз' : BOT_FAILED }, 502)
    const answer = typeof r.result?.answer === 'string' ? r.result.answer.slice(0, 8000) : ''
    if (!answer) return json({ error: r.result?.message ? String(r.result.message).slice(0, 300) : 'Агент не дал ответа' }, 502)
    return json({ answer })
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
  if (op === 'setTaskStatus' && fields.status === undefined && fields.comment === undefined) return json({ error: 'Выберите статус или напишите комментарий' }, 400)
  fields.by = me.full_name

  // действие не повторяем: при обрыве сообщение партнёру могло уже уйти — пусть сайт перечитает список
  const r = await callBot(op, fields)
  if (unknownOp(r)) return json({ done: false, reason: 'unsupported', message: 'Бот заявок пока не умеет это делать' })
  if (r.failed) return json({ error: r.lost ? 'Бот заявок не ответил. Проверьте список: действие могло выполниться.' : BOT_FAILED, reload: true }, 502)
  const res = r.result || {}
  if (res.done) {
    const target = fields.no || fields.id || fields.textKey || (fields.row ? `${fields.row}:${fields.messageId}` : null) || (fields.ids ? `${fields.ids.length} партнёров` : null)
    const details = {}
    for (const k of ['option', 'text', 'name', 'mode', 'status', 'comment']) if (fields[k] !== undefined) details[k] = typeof fields[k] === 'string' ? fields[k].slice(0, 300) : fields[k]
    // подпись для журнала (название партнёра или текста бота): боту не уходит
    if (typeof body.label === 'string' && body.label.trim()) details.label = body.label.trim().slice(0, 120)
    if (op === 'broadcast') Object.assign(details, { sent: Number(res.sent) || 0, failed: Number(res.failed) || 0 })
    await logAction(me, op, target, details)
  }
  return json({ done: !!res.done, reason: res.reason || null, message: res.message || null, sent: res.sent ?? null, failed: res.failed ?? null })
})
