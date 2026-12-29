import { admin, json, currentProfile, tg, esc, safe } from '../lib/shared.mjs'
import { deliverPending } from '../lib/deliver.mjs'
import { askKeyboard, tellSender } from '../lib/requests.mjs'

const STATUS = { done: '✅ Завершена', not_done: '⛔ Не завершена' }

// Уведомления в Telegram. Данные берём из базы, а не из запроса.
export default safe(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const me = await currentProfile(req)
  if (!me) return json({ error: 'Нужен вход' }, 401)
  const { event, taskId, userIds, userId, threadId } = await req.json().catch(() => ({}))

  // Telegram сотрудника для его страницы: имя и @username берём у Telegram по привязанному чату
  if (event === 'tg-info') {
    const { data: p } = await admin.from('profiles').select('telegram_chat_id').eq('id', userId).maybeSingle()
    if (!p?.telegram_chat_id) return json({ linked: false })
    const r = await tg('getChat', { chat_id: p.telegram_chat_id })
    const c = r.ok ? r.result : {}
    return json({ linked: true, username: c.username || null, name: [c.first_name, c.last_name].filter(Boolean).join(' ') || null })
  }

  // Сообщение агента в чате на сайте: автору разговора в Telegram (ответ или вопрос агента)
  if (event === 'agent-msg') {
    if (!(me.role === 'manager' || /^content ai$/i.test(me.full_name || ''))) return json({ error: 'Нет доступа' }, 403)
    const { data: t } = await admin.from('agent_threads').select('id, kind, title, author_id').eq('id', threadId).maybeSingle()
    if (!t) return json({ error: 'Разговор не найден' }, 404)
    const { data: m } = await admin.from('agent_messages').select('body, from_agent').eq('thread_id', t.id).order('id', { ascending: false }).limit(1).maybeSingle()
    if (!m?.from_agent) return json({ ok: true, skipped: true })
    // вопрос агента — всем, кто может ответить; ответ агента — автору разговора
    let ids = [t.author_id]
    if (t.kind === 'ask') {
      const [{ data: mg }, { data: ba }] = await Promise.all([
        admin.from('profiles').select('id').eq('role', 'manager').eq('active', true).is('deleted_at', null),
        admin.from('bot_access').select('user_id').eq('level', 'answer'),
      ])
      ids = [...new Set([t.author_id, ...(mg || []).map((x) => x.id), ...(ba || []).map((x) => x.user_id)])]
    }
    const { data: people } = await admin.from('profiles').select('telegram_chat_id').in('id', ids).eq('active', true).not('telegram_chat_id', 'is', null)
    if (!people?.length) return json({ ok: true, sent: 0 })
    const site = new URL(req.url).origin
    const head = t.kind === 'ask' ? '❓ Агенту нужно ваше решение' : '🤖 AI Content Manager ответил'
    const body = m.body.length > 800 ? `${m.body.slice(0, 800)}…` : m.body
    let sent = 0
    for (const p of people) {
      const r = await tg('sendMessage', { chat_id: p.telegram_chat_id, text: `${head}\n<b>${esc(t.title)}</b>\n\n${esc(body)}\n\nОтветить: ${site}/?agent=${t.id}#bot`, parse_mode: 'HTML', disable_web_page_preview: true })
      if (r.ok) sent++
    }
    return json({ ok: true, sent })
  }

  const { data: task } = await admin.from('tasks').select('*, task_assignees(user_id)').eq('id', taskId).single()
  if (!task) return json({ error: 'Задача не найдена' }, 404)
  const assigneeIds = task.task_assignees.map((a) => a.user_id)
  // Отправлять может только тот, кто связан с задачей
  const related = me.role === 'manager' || me.role === 'executor' || task.created_by === me.id || assigneeIds.includes(me.id) || task.request_to === me.id
  if (!related) return json({ error: 'Нет доступа' }, 403)

  const site = new URL(req.url).origin
  const link = `\n${site}/#task/${task.id}`
  const head = `<b>№${task.id} ${esc(task.title)}</b>${task.partner ? `\nПартнёр: ${esc(task.partner)}` : ''}`
  let targets = []
  let text = ''
  let keyboard

  // сотрудник ответил на запрос с сайта
  if (event === 'request-answer') return json({ ok: true, sent: (await tellSender(task.id, me, site)) ? 1 : 0 })

  if (event === 'assigned') {
    targets = (userIds || []).filter((id) => assigneeIds.includes(id))
    text = `📌 Вам назначена задача\n${head}${task.due_date ? `\nСрок: ${task.due_date}` : ''}\nНазначил(а): ${esc(me.full_name)}${link}`
  } else if (event === 'request') {
    if (task.request_state !== 'pending' || task.request_by !== me.id) return json({ ok: true, skipped: true })
    targets = [task.request_to]
    text = `🤝 ${esc(me.full_name)} предлагает вам задачу\n${head}${task.due_date ? `\nСрок: ${task.due_date}` : ''}${task.description ? `\n\n${esc(task.description.slice(0, 500))}` : ''}${link}`
    keyboard = askKeyboard(task.id)
  } else if (event === 'closed') {
    if (!['done', 'not_done'].includes(task.status)) return json({ ok: true, skipped: true })
    const { data: managers } = await admin.from('profiles').select('id').eq('role', 'manager').eq('active', true)
    // автору о выполненной задаче — отдельное сообщение (его создала база); без него хватит общего ниже
    if (task.status === 'done') await deliverPending(site, task.id).catch((e) => console.error('task_done:', e.message))
    targets = [task.created_by, ...(managers || []).map((m) => m.id)].filter((id) => id && id !== me.id && !(task.status === 'done' && id === task.created_by))
    const reason = task.status === 'not_done' ? `\nПричина: ${esc(task.reason)}${task.reason_comment ? ` — ${esc(task.reason_comment)}` : ''}` : ''
    text = `${STATUS[task.status]}\n${head}${reason}\nИсполнитель: ${esc(me.full_name)}${link}`
  } else if (event === 'created') {
    const { data: managers } = await admin.from('profiles').select('id').eq('role', 'manager').eq('active', true)
    targets = (managers || []).map((m) => m.id).filter((id) => id !== me.id)
    text = `🆕 Новая заявка в очереди\n${head}\nОт: ${esc(me.full_name)}${link}`
  } else return json({ error: 'Неизвестное событие' }, 400)

  targets = [...new Set(targets)]
  if (!targets.length) return json({ ok: true, sent: 0 })
  const { data: people } = await admin.from('profiles').select('telegram_chat_id').in('id', targets).not('telegram_chat_id', 'is', null)
  let sent = 0
  for (const p of people || []) {
    const r = await tg('sendMessage', { chat_id: p.telegram_chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(keyboard ? { reply_markup: keyboard } : {}) })
    if (r.ok) sent++
  }
  return json({ ok: true, sent })
})
