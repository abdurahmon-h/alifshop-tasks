import { createClient } from '@supabase/supabase-js'
import { admin, SUPABASE_URL } from './shared.mjs'
import notify from '../functions/notify.mjs'

// Действия ассистента. Всё выполняется входом самого сотрудника, поэтому права проверяет база (RLS), как на сайте.
export const TZ = process.env.ASSISTANT_TZ || 'Asia/Dushanbe'
const PUBLIC_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_MEHshlv-BiH0RA83Kcn1PQ_yICvrtOZ'
const STATUS = { new: 'Новая', in_progress: 'В обработке', done: 'Завершена', not_done: 'Не завершена' }
const PRIORITY = { high: 'Высокий', medium: 'Средний', low: 'Низкий' }
const LIST = 'id,title,partner,status,priority,due_date,in_queue,created_by,request_state,task_assignees(user_id)'

// Ошибка с понятным текстом: её увидит ассистент и объяснит человеку
export class Refuse extends Error {}
const check = ({ data, error }) => { if (error) throw new Refuse(error.message); return data }

// ---------- время ----------
const offset = (d) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(d).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(d / 1000) * 1000
}
// «2026-12-30T15:00» по местному времени → Date
export function fromLocal(s) {
  const m = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)/.exec(String(s || ''))
  const utc = m && new Date(`${m[1]}T${m[2]}:00Z`)
  if (!utc || Number.isNaN(+utc) || utc.toISOString().slice(0, 10) !== m[1]) throw new Refuse('Время нужно в виде ГГГГ-ММ-ДДTЧЧ:ММ')
  return new Date(utc - offset(new Date(utc - offset(utc))))
}
export const localIso = (d) => new Date(+new Date(d) + offset(new Date(d))).toISOString().slice(0, 16)
export const when = (d) => new Intl.DateTimeFormat('ru-RU', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(d))
const future = (s) => { const d = fromLocal(s); if (d <= Date.now()) throw new Refuse(`Это время уже прошло. Сейчас ${localIso(Date.now())}`); return d }
const day = (s) => {
  if (!s) return null
  const d = new Date(`${s}T00:00:00Z`)
  if (!/^\d{4}-\d\d-\d\d$/.test(s) || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== s) throw new Refuse('Срок нужен в виде ГГГГ-ММ-ДД')
  return s
}
const num = (v) => { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw new Refuse('Нужен номер'); return n }
const str = (v, max) => String(v ?? '').trim().slice(0, max)

// ---------- вход сотрудника ----------
export async function signInAs(me) {
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: me.email })
  if (error) throw error
  const db = createClient(SUPABASE_URL, PUBLIC_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const r = await db.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'email' })
  if (r.error || r.data.user?.id !== me.id) throw r.error || new Error('Вход сотрудника не удался')
  return { db, token: r.data.session.access_token }
}

// ctx: me, people, types, site, drafts[], buttons[], user() → { db, token }
export function makeContext({ me, people, types, site }) {
  let session
  const ctx = {
    me, people, types, site, drafts: [], buttons: [], done: [],
    user: () => (session ||= signInAs(me)),
    close: async () => { if (session) await session.then((s) => s.db.auth.signOut({ scope: 'local' })).catch(() => {}) },
    name: (id) => people.find((p) => p.id === id)?.full_name || 'неизвестно',
    // люди в подсказке пронумерованы: короткий номер модель не перепутает, в отличие от uuid
    pick: (nums) => [...new Set((nums || []).map((n) => { const p = people[Number(n) - 1]; if (!p) throw new Refuse(`Нет сотрудника с номером ${n}`); return p.id }))],
  }
  return ctx
}

const link = (ctx, id) => `${ctx.site}/#task/${id}`
const tell = async (ctx, event, taskId, extra) => {
  const { token } = await ctx.user()
  const r = await notify(new Request(`${ctx.site}/api/notify`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ event, taskId, ...extra }) }))
  if (!r.ok) console.error('assistant notify:', event, r.status)
}
const view = (ctx, t) => ({
  id: t.id, title: t.title, partner: t.partner || undefined, status: t.request_state === 'pending' ? 'ждёт ответа коллеги' : t.in_queue ? 'в общей очереди' : STATUS[t.status] || t.status,
  priority: t.priority, due: t.due_date || undefined, assignees: t.task_assignees.map((a) => ctx.name(a.user_id)), author: ctx.name(t.created_by),
})
async function getTask(ctx, id) {
  const { db } = await ctx.user()
  const t = check(await db.from('tasks').select(`${LIST},bin,description`).eq('id', num(id)).maybeSingle())
  if (!t || t.bin) throw new Refuse(`Задачи №${id} нет, или она в архиве`)
  return t
}
// задачу видят другие люди — нужна кнопка подтверждения
const shared = (ctx, t) => t.created_by !== ctx.me.id || t.task_assignees.some((a) => a.user_id !== ctx.me.id) || t.request_state === 'pending'

async function draft(ctx, action, payload, text) {
  const d = check(await admin.from('assistant_drafts').insert({ user_id: ctx.me.id, action, payload }).select('id').single())
  ctx.drafts.push({ id: d.id, text })
  return { waiting: 'Карточка с кнопкой «Подтвердить» показана человеку. Действие ещё НЕ выполнено.' }
}

// ---------- выполнение ----------
export const RUN = {
  async create_task(ctx, p) {
    const { db } = await ctx.user()
    const manager = ctx.me.role === 'manager'
    const row = { title: p.title, description: p.description || null, partner: p.partner || null, type_id: p.type_id, due_date: p.due_date, created_by: ctx.me.id, in_queue: true, ...(manager && p.priority ? { priority: p.priority } : {}) }
    const { id } = check(await db.from('tasks').insert(row).select('id').single())
    // задача уже есть: дальнейший сбой не должен привести к повторному созданию
    try {
      if (p.to.length) await RUN.assign_task(ctx, { task_id: id, to: p.to })
      else await tell(ctx, 'created', id)
    } catch (e) {
      console.error('assistant assign:', e.message)
      return { ok: true, text: `Задача №${id} «${p.title}» создана, но назначить не получилось: ${e.message}. Она в общей очереди`, link: link(ctx, id) }
    }
    return { ok: true, text: `Задача №${id} «${p.title}» создана. ${p.to.length ? `Ответственные: ${p.to.map(ctx.name).join(', ')}` : 'Она в общей очереди'}`, link: link(ctx, id) }
  },
  async assign_task(ctx, p) {
    const { db } = await ctx.user()
    const self = p.to.length === 1 && p.to[0] === ctx.me.id
    if (ctx.me.role === 'manager' || (self && ctx.me.role === 'executor')) {
      check(await db.from('task_assignees').upsert(p.to.map((u) => ({ task_id: p.task_id, user_id: u, assigned_by: ctx.me.id })), { onConflict: 'task_id,user_id', ignoreDuplicates: true }))
      const others = p.to.filter((u) => u !== ctx.me.id)
      if (others.length) await tell(ctx, 'assigned', p.task_id, { userIds: others })
    } else {
      // не руководитель: коллега получает запрос и сам принимает или отклоняет его
      if (p.to.length !== 1 || self) throw new Refuse('Задачу можно отправить только одному коллеге')
      check(await db.rpc('send_task_request', { p_task: p.task_id, p_to: p.to[0] }))
      await tell(ctx, 'request', p.task_id)
    }
    return { ok: true, text: `Задача №${p.task_id} назначена: ${p.to.map(ctx.name).join(', ')}`, link: link(ctx, p.task_id) }
  },
  async update_task(ctx, p) {
    const { db } = await ctx.user()
    if (Object.keys(p.patch).length) {
      const rows = check(await db.from('tasks').update(p.patch).eq('id', p.task_id).select('id'))
      if (!rows.length) throw new Refuse('Нет прав изменить эту задачу')
    }
    if (p.comment) check(await db.from('task_comments').insert({ task_id: p.task_id, author_id: ctx.me.id, body: p.comment }))
    if (['done', 'not_done'].includes(p.patch.status)) await tell(ctx, 'closed', p.task_id)
    return { ok: true, text: `Задача №${p.task_id} обновлена`, link: link(ctx, p.task_id) }
  },
}

const describe = (ctx, p) => [p.due_date && `Срок: ${p.due_date}`, p.partner && `Партнёр: ${p.partner}`, p.priority && `Приоритет: ${PRIORITY[p.priority]}`, p.description && p.description.slice(0, 500)].filter(Boolean)

// ---------- инструменты модели ----------
const S = (description, extra) => ({ type: 'string', description, ...extra })
const PEOPLE = { type: 'array', items: { type: 'integer' }, description: 'Номера сотрудников из списка' }
const tool = (name, description, properties, required = []) => ({ name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } })
export const TOOLS = [
  tool('create_task', 'Создать задачу. Если задача для других людей, человек сначала увидит карточку с кнопкой подтверждения.', {
    title: S('Короткое название: что сделать'), description: S('Подробности, если они были сказаны'), partner: S('Магазин-партнёр, если назван'),
    type: S('Точное название типа из списка типов; если не ясно, «Другое»'), due_date: S('Срок, ГГГГ-ММ-ДД'), priority: S('Приоритет, только если сказан', { enum: ['high', 'medium', 'low'] }),
    to: { ...PEOPLE, description: 'Номера ответственных из списка. Себе — номер самого человека. Пусто — общая очередь, только если об этом сказали.' },
  }, ['title', 'type', 'to']),
  tool('find_tasks', 'Найти задачи. Без фильтров — все открытые. Вызывай, чтобы узнать номер задачи по её описанию или ответить на вопрос о задачах.', {
    query: S('Слово из названия или партнёра, лучше корень без окончания'), assignee: { type: 'integer', description: 'Номер сотрудника' },
    status: S('Состояние; по умолчанию open', { enum: ['open', 'queue', 'overdue', 'closed'] }),
  }),
  tool('assign_task', 'Назначить существующую задачу людям.', { task_id: { type: 'integer' }, to: PEOPLE }, ['task_id', 'to']),
  tool('update_task', 'Изменить задачу: статус, срок, приоритет, название или добавить комментарий.', {
    task_id: { type: 'integer' }, status: S('Новый статус', { enum: Object.keys(STATUS) }), reason: S('Причина, обязательна для not_done'),
    due_date: S('Новый срок, ГГГГ-ММ-ДД'), priority: S('Приоритет', { enum: ['high', 'medium', 'low'] }), title: S('Новое название'), comment: S('Комментарий к задаче'),
  }, ['task_id']),
  tool('set_reminder', 'Личное напоминание человеку в Telegram.', { text: S('О чём напомнить'), at: S('Когда, местное время ГГГГ-ММ-ДДTЧЧ:ММ') }, ['text', 'at']),
  tool('create_meeting', 'Подготовить встречу. Человек получит кнопку, которая откроет Google Календарь с заполненной встречей; приглашения уйдут, когда он там нажмёт «Сохранить». В таск-менеджере встреча появится задачей типа «Встреча»: сразу или, если зовут коллег, после подтверждения. Напоминание за 15 минут ставится само.', {
    title: S('Название встречи'), start: S('Начало, местное время ГГГГ-ММ-ДДTЧЧ:ММ'), minutes: { type: 'integer', description: 'Длительность, по умолчанию 30' },
    guests: { ...PEOPLE, description: 'Номера сотрудников-участников' }, emails: { type: 'array', items: { type: 'string' }, description: 'Почта участников не из списка, только если её назвали' }, place: S('Место или ссылка'), notes: S('Повестка'),
  }, ['title', 'start']),
  tool('list_reminders', 'Показать будущие напоминания и встречи человека.', {}),
  tool('cancel_reminder', 'Отменить своё напоминание по id из list_reminders.', { id: { type: 'integer' } }, ['id']),
]

export const HANDLERS = {
  async create_task(ctx, i) {
    const title = str(i.title, 200)
    if (!title) throw new Refuse('Нужно название')
    const type = ctx.types.find((t) => t.name === i.type) || ctx.types.find((t) => t.name === 'Другое')
    const p = { title, description: str(i.description, 4000), partner: str(i.partner, 200), type_id: type?.id || null, due_date: day(i.due_date), priority: PRIORITY[i.priority] ? i.priority : null, to: ctx.pick(i.to) }
    if (p.to.length === 1 && p.to[0] === ctx.me.id && ctx.me.role !== 'requester') return RUN.create_task(ctx, p)
    if (ctx.me.role !== 'manager' && p.to.length > 1) throw new Refuse('Задачу можно отправить только одному коллеге')
    return draft(ctx, 'create_task', p, [`📝 Новая задача: ${title}`, `Кому: ${p.to.length ? p.to.map(ctx.name).join(', ') : 'общая очередь'}`, ...describe(ctx, p)].join('\n'))
  },
  async find_tasks(ctx, i) {
    const { db } = await ctx.user()
    const today = localIso(Date.now()).slice(0, 10)
    const who = i.assignee ? ctx.pick([i.assignee])[0] : null
    let q = db.from('tasks').select(who ? `${LIST},mine:task_assignees!inner(user_id)` : LIST).is('bin', null)
    if (who) q = q.eq('mine.user_id', who)
    q = i.status === 'closed' ? q.in('status', ['done', 'not_done']).order('closed_at', { ascending: false }) : q.not('status', 'in', '(done,not_done)').order('due_date', { ascending: true, nullsFirst: false }).order('id', { ascending: false })
    if (i.status === 'queue') q = q.eq('in_queue', true)
    if (i.status === 'overdue') q = q.lt('due_date', today)
    // запятые, скобки и % — служебные знаки фильтра
    const word = str(i.query, 60).replace(/[^\p{L}\p{N} -]/gu, ' ').trim()
    if (word) q = q.or(`title.ilike.%${word}%,partner.ilike.%${word}%`)
    const rows = check(await q.limit(31))
    return { tasks: rows.slice(0, 30).map((t) => view(ctx, t)), more: rows.length > 30 }
  },
  async assign_task(ctx, i) {
    const t = await getTask(ctx, i.task_id)
    const to = ctx.pick(i.to)
    if (!to.length) throw new Refuse('Не указано, кому')
    const p = { task_id: t.id, to }
    if (to.length === 1 && to[0] === ctx.me.id && !shared(ctx, t)) return RUN.assign_task(ctx, p)
    return draft(ctx, 'assign_task', p, `👤 Назначить задачу №${t.id} «${t.title}»\nКому: ${to.map(ctx.name).join(', ')}`)
  },
  async update_task(ctx, i) {
    const t = await getTask(ctx, i.task_id)
    const patch = {}
    if (i.status) {
      if (!STATUS[i.status]) throw new Refuse('Нет такого статуса')
      if (i.status === 'not_done' && !str(i.reason, 300)) throw new Refuse('Для «Не завершена» нужна причина, спроси её')
      patch.status = i.status
      if (i.status === 'not_done') Object.assign(patch, { reason: 'Другое', reason_comment: str(i.reason, 300) })
    }
    if (i.due_date) patch.due_date = day(i.due_date)
    if (PRIORITY[i.priority]) patch.priority = i.priority
    if (str(i.title, 200)) patch.title = str(i.title, 200)
    const comment = str(i.comment, 2000)
    if (!Object.keys(patch).length && !comment) throw new Refuse('Не указано, что изменить')
    const p = { task_id: t.id, patch, comment }
    if (!shared(ctx, t)) return RUN.update_task(ctx, p)
    const lines = [patch.status && `Статус: ${STATUS[patch.status]}`, patch.reason_comment && `Причина: ${patch.reason_comment}`, patch.due_date && `Срок: ${patch.due_date}`, patch.priority && `Приоритет: ${PRIORITY[patch.priority]}`, patch.title && `Название: ${patch.title}`, comment && `Комментарий: ${comment}`]
    return draft(ctx, 'update_task', p, [`✏️ Изменить задачу №${t.id} «${t.title}»`, ...lines.filter(Boolean)].join('\n'))
  },
  async set_reminder(ctx, i) {
    const at = future(i.at)
    const text = str(i.text, 300)
    if (!text) throw new Refuse('Не указано, о чём напомнить')
    const { db } = await ctx.user()
    check(await db.from('reminders').insert({ kind: 'remind', user_id: ctx.me.id, created_by: ctx.me.id, text, at: at.toISOString() }))
    return { ok: true, text: `Напомню ${when(at)}: ${text}` }
  },
  async create_meeting(ctx, i) {
    const start = future(i.start)
    const title = str(i.title, 200)
    if (!title) throw new Refuse('Нужно название')
    const minutes = Math.min(Math.max(Number(i.minutes) || 30, 5), 24 * 60)
    const guests = ctx.pick(i.guests).filter((id) => id !== ctx.me.id)
    const emails = [...guests.map((id) => ctx.people.find((p) => p.id === id).email), ...(i.emails || [])].map((e) => String(e || '').trim()).filter((e) => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(e))
    const z = (d) => d.toISOString().replace(/[-:]|\.\d+/g, '')
    const url = new URL('https://calendar.google.com/calendar/render')
    const q = { action: 'TEMPLATE', text: title, dates: `${z(start)}/${z(new Date(+start + minutes * 6e4))}`, ctz: TZ, details: str(i.notes, 500), location: str(i.place, 200), add: [...new Set(emails)].join(',') }
    for (const [k, v] of Object.entries(q)) if (v) url.searchParams.set(k, v)
    const remindAt = new Date(+start - 15 * 6e4)
    const { db } = await ctx.user()
    check(await db.from('reminders').insert({ kind: 'remind', user_id: ctx.me.id, created_by: ctx.me.id, text: `Встреча в ${localIso(start).slice(11)}: ${title}`.slice(0, 300), at: new Date(Math.max(+remindAt, Date.now())).toISOString() }))
    ctx.buttons.push({ text: '📅 Добавить в Google Календарь', url: url.href })
    // та же встреча в таск-менеджере: задача типа «Встреча» на человека и позванных коллег
    const lines = [`Начало: ${when(start)}, ${minutes} мин`, q.location && `Место: ${q.location}`, q.details, i.emails?.length && `Ещё участники: ${str(i.emails.join(', '), 500)}`]
    const p = { title: `${localIso(start).slice(11)} ${title}`, description: lines.filter(Boolean).join('\n'), partner: '', type_id: ctx.types.find((t) => t.name === 'Встреча')?.id || null, due_date: localIso(start).slice(0, 10), priority: null, to: ctx.me.role === 'manager' ? [ctx.me.id, ...guests] : [ctx.me.id] }
    let service
    try {
      if (ctx.me.role === 'requester') service = 'Ваша роль не позволяет ставить задачу себе, поэтому в таск-менеджер встреча не добавлена'
      else if (p.to.length > 1) service = await draft(ctx, 'create_task', p, `📅 Встреча в таск-менеджере: ${title}\nКому: ${p.to.map(ctx.name).join(', ')}\n${p.description}`)
      else { const r = await RUN.create_task(ctx, p); ctx.done.push(r); service = r.text }
    } catch (e) {
      console.error('assistant meeting:', e.message)
      service = `В таск-менеджер не добавилась: ${e.message}`
    }
    return { start: when(start), minutes, guests: guests.map(ctx.name), reminder: 'поставлено за 15 минут', service, calendar: 'Кнопка календаря показана. Встреча появится в Google Календаре, а приглашения уйдут, только когда человек откроет её и нажмёт «Сохранить».' }
  },
  async list_reminders(ctx) {
    const { db } = await ctx.user()
    const rows = check(await db.from('reminders').select('id,text,at,task_id,lead_id').eq('user_id', ctx.me.id).eq('kind', 'remind').is('done_at', null).gte('at', new Date().toISOString()).order('at').limit(30))
    return { reminders: rows.map((r) => ({ id: r.id, at: when(r.at), text: r.text, task_id: r.task_id || undefined })) }
  },
  async cancel_reminder(ctx, i) {
    const { db } = await ctx.user()
    const rows = check(await db.from('reminders').update({ done_at: new Date().toISOString() }).eq('id', num(i.id)).eq('user_id', ctx.me.id).is('done_at', null).select('id'))
    if (!rows.length) throw new Refuse('Такого напоминания нет')
    return { ok: true, text: 'Напоминание отменено' }
  },
}
