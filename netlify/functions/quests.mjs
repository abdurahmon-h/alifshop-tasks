import { admin, json, currentProfile, safe, tg } from '../lib/shared.mjs'
import { QUESTS, questById, skinsFor } from '../../src/lib/quests.js'
import { scoreboard, monthStart, addMonths, monthKey, MONTHS_IN } from '../../src/lib/points.js'
import { DAY } from '../../src/lib/products.js'

// Задания и награды.
//  POST { action: 'check' } — проверить свои задания (сайт вызывает при входе), вернуть прогресс
//  POST { action: 'cron' }  — ежедневно: проверить всех и подвести итоги прошлого месяца (первое место)
export default safe(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const body = await req.json().catch(() => ({}))
  if (body.action === 'check') {
    const me = await currentProfile(req)
    if (!me) return json({ error: 'Нужен вход' }, 401)
    const data = await loadData()
    const r = await evaluate(me, data)
    return json(r)
  }
  if (body.action === 'cron') {
    const data = await loadData()
    const top = await monthlyTop(data)
    const out = []
    for (const p of data.people) out.push({ id: p.id, ...(await evaluate(p, data)) })
    return json({ ok: true, top, granted: out.filter((x) => x.granted.length).length })
  }
  return json({ error: 'Неизвестное действие' }, 400)
})

const FIELDS = 'id,type_id,category,models_count,status,created_at,closed_at,due_date,legacy,task_assignees(user_id)'
async function all(q) {
  const rows = []
  for (let page = 0; page < 100; page++) {
    const { data, error } = await q().range(page * 1000, page * 1000 + 999)
    if (error) throw error
    rows.push(...data)
    if (data.length < 1000) break
  }
  return rows
}
export async function loadData() {
  const [tasks, added, types, people, kudos] = await Promise.all([
    all(() => admin.from('tasks').select(FIELDS).eq('legacy', false).is('bin', null).order('id')),
    all(() => admin.from('task_products').select('task_id').eq('added', true).order('id')),
    admin.from('task_types').select('id,name,grp,has_products').then((r) => r.data || []),
    admin.from('profiles').select('*').eq('active', true).is('deleted_at', null).in('role', ['manager', 'executor', 'requester']).then((r) => r.data || []),
    all(() => admin.from('kudos').select('from_id').order('id')),
  ])
  const products = new Map()
  for (const r of added) products.set(r.task_id, (products.get(r.task_id) || 0) + 1)
  const now = new Date()
  const months = [addMonths(monthStart(now), -1), monthStart(now)]
  const { data: goals } = await admin.from('goals').select('*').in('month', months.map(monthKey))
  return { tasks, products, types, people, kudos, goals: goals || [], now }
}

const late = (t) => t.due_date && t.closed_at && new Date(t.closed_at) > new Date(t.due_date + 'T23:59:59')

// Прогресс по каждому заданию: [сейчас, цель] и выполнено ли
export function progressOf(p, { tasks, products, types, kudos, goals, now }) {
  const mine = tasks.filter((t) => t.task_assignees?.some((a) => a.user_id === p.id))
  const range = (from, to) => scoreboard({ tasks: mine, products }, types, from, to).find((r) => r.id === p.id) || { done: 0, products: 0, partners: 0, cases24: 0, late: 0 }
  const allTime = range(new Date(0), new Date(now.getTime() + DAY))
  const cur = range(monthStart(now), addMonths(monthStart(now), 1))
  const prev = range(addMonths(monthStart(now), -1), monthStart(now))
  // 5 последних закрытых задач со сроком — все в срок
  const withDue = mine.filter((t) => t.status === 'done' && t.due_date && t.closed_at).sort((a, b) => new Date(b.closed_at) - new Date(a.closed_at))
  let streak = 0
  for (const t of withDue) { if (late(t)) break; streak++ }
  // прошлая неделя (пн–вс): от 3 закрытых, ни одной просрочки, нет открытых задач со сроком в эту неделю
  const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7)
  const wFrom = d, wTo = new Date(d.getTime() + 7 * DAY)
  const wk = range(wFrom, wTo)
  const openLate = mine.some((t) => t.due_date && !['done', 'not_done'].includes(t.status) && new Date(t.due_date) >= wFrom && new Date(t.due_date) < wTo)
  // личный план: все личные цели месяца выполнены (текущий или прошлый месяц)
  const planOk = [[monthStart(now), cur], [addMonths(monthStart(now), -1), prev]].some(([m, row]) => {
    const g = goals.filter((x) => x.user_id === p.id && x.month === monthKey(m) && x.target > 0)
    return g.length > 0 && g.every((x) => (x.metric === 'tasks' ? row.done : x.metric === 'products' ? row.products : x.metric === 'partners' ? row.partners : 0) >= x.target)
  })
  const sent = kudos.filter((k) => k.from_id === p.id).length
  return {
    telegram: { ok: !!p.telegram_chat_id },
    avatar: { ok: !!p.avatar_url },
    kudos3: { ok: sent >= 3, cur: Math.min(sent, 3), target: 3 },
    ontime5: { ok: streak >= 5, cur: Math.min(streak, 5), target: 5 },
    products100: { ok: Math.max(cur.products, prev.products) >= 100, cur: Math.min(cur.products, 100), target: 100 },
    partners3: { ok: allTime.partners >= 3, cur: Math.min(allTime.partners, 3), target: 3 },
    cases5: { ok: allTime.cases24 >= 5, cur: Math.min(allTime.cases24, 5), target: 5 },
    cleanweek: { ok: wk.done >= 3 && wk.late === 0 && !openLate, cur: Math.min(wk.done, 3), target: 3 },
    plan: { ok: planOk },
    top: { ok: (p.quests || []).includes('top') },
  }
}

// Выдать новые награды и вернуть прогресс
export async function evaluate(p, data) {
  const progress = progressOf(p, data)
  const have = p.quests || []
  const granted = QUESTS.filter((q) => !q.monthly && progress[q.id]?.ok && !have.includes(q.id)).map((q) => q.id)
  if (granted.length) {
    const quests = [...have, ...granted]
    const skins = [...new Set([...(p.skins || []), ...skinsFor(granted)])]
    const { error } = await admin.from('profiles').update({ quests, skins }).eq('id', p.id)
    if (error) throw error
    p.quests = quests; p.skins = skins
    for (const id of granted) await reward(p, id)
  }
  return { quests: p.quests || have, skins: p.skins || [], progress, granted }
}

const NAMES = { space: 'Космос', ocean: 'Океан', mountains: 'Горы', aurora: 'Северное сияние', sunset: 'Закат', notebook: 'Блокнот', forest: 'Лес', terminal: 'Терминал', samarkand: 'Самарканд', neon: 'Неоновый город', snow: 'Снегопад', 'aurora-live': 'Живое сияние', saga: 'Звёздная сага' }
const rewardText = (q) => [`Задание «${q.title}» выполнено.`, q.skins?.length ? `Открыта тема ${q.skins.map((s) => `«${NAMES[s] || s}»`).join(', ')}.` : '', q.rank ? `Новое звание: «${q.rank}».` : ''].filter(Boolean).join(' ')
async function reward(p, id, extra = '') {
  if (id === 'telegram') return // об этом пишет триггер в базе
  const q = questById[id]
  const text = rewardText(q) + extra
  await admin.from('notifications').insert({ user_id: p.id, kind: 'reward', text })
  if (p.telegram_chat_id) await tg('sendMessage', { chat_id: p.telegram_chat_id, text: `🏆 ${text}\nВыбрать тему и звание — в «Профиле» на сайте.` }).catch(() => {})
}

// Первое место прошлого месяца: тема «Звёздная сага» и звание «Лучший месяца» — на месяц, до следующего победителя
async function monthlyTop(data) {
  const from = addMonths(monthStart(data.now), -1)
  const key = monthKey(from)
  const { data: exists } = await admin.from('monthly_top').select('month').eq('month', key).maybeSingle()
  if (exists) return { month: key, already: true }
  const staffIds = new Set(data.people.filter((p) => p.role !== 'requester').map((p) => p.id))
  const board = scoreboard({ tasks: data.tasks, products: data.products }, data.types, from, monthStart(data.now)).filter((r) => staffIds.has(r.id))
  const win = board[0]?.points > 0 && board[0].points !== board[1]?.points ? board[0] : null
  await admin.from('monthly_top').insert({ month: key, user_id: win?.id || null, points: win?.points || 0 })
  for (const p of data.people) {
    const isWin = p.id === win?.id
    const had = (p.quests || []).includes('top')
    if (!isWin && !had) continue
    const quests = isWin ? [...new Set([...(p.quests || []), 'top'])] : p.quests.filter((x) => x !== 'top')
    const skins = isWin ? [...new Set([...(p.skins || []), 'saga'])] : (p.skins || []).filter((x) => x !== 'saga')
    await admin.from('profiles').update({ quests, skins }).eq('id', p.id)
    p.quests = quests; p.skins = skins
    if (isWin) await reward(p, 'top', ` Итог ${MONTHS_IN[from.getMonth()]}: ${win.points} очков. Награда действует до следующего месяца.`)
  }
  return { month: key, winner: win?.id || null }
}
