// Мотивация: очки, планы, награды. Всё считается из задач, ничего вручную не начисляется.
import { productsOf, DAY } from '../analytics.js'

export const RULES = [
  { id: 'closed', label: 'Задача завершена', pts: 10 },
  { id: 'ontime', label: 'Завершена в срок', pts: 5 },
  { id: 'product', label: 'Товар добавлен', pts: 1 },
  { id: 'partner', label: 'Новый партнёр подключён', pts: 20 },
  { id: 'case24', label: 'Жалоба решена за 24 часа', pts: 15 },
  { id: 'late', label: 'Просрочка', pts: -5 },
]
const P = Object.fromEntries(RULES.map((r) => [r.id, r.pts]))

export const monthStart = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), 1)
export const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1)
export const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
export const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь']
export const MONTHS_IN = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре']

const late = (t) => t.due_date && t.closed_at && new Date(t.closed_at) > new Date(t.due_date + 'T23:59:59')
const ontime = (t) => t.due_date && t.closed_at && !late(t)
const isPartnerType = (ty) => ty?.grp === 'Партнёры' && /подключ/i.test(ty?.name || '')
const isCaseType = (ty) => ty?.grp === 'Жалобы'

// Очки и показатели по каждому сотруднику за период [from, to)
export function scoreboard({ tasks, products }, types, from, to) {
  const typeOf = new Map(types.map((t) => [t.id, t]))
  const productTypeIds = new Set(types.filter((t) => t.has_products).map((t) => t.id))
  const people = new Map()
  const get = (id) => {
    if (!people.has(id)) people.set(id, { id, points: 0, done: 0, products: 0, partners: 0, cases24: 0, ontime: 0, withDue: 0, late: 0 })
    return people.get(id)
  }
  const inRange = (d) => d && new Date(d) >= from && new Date(d) < to
  for (const t of tasks) {
    if (!t.task_assignees?.length || t.legacy) continue
    const ty = typeOf.get(t.type_id)
    if (t.status === 'done' && inRange(t.closed_at)) {
      const prods = productsOf(t, products, productTypeIds)
      for (const a of t.task_assignees) {
        const e = get(a.user_id)
        e.done++
        e.points += P.closed
        e.products += prods
        e.points += prods * P.product
        if (t.due_date) e.withDue++
        if (ontime(t)) { e.ontime++; e.points += P.ontime }
        if (late(t)) { e.late++; e.points += P.late }
        if (isPartnerType(ty)) { e.partners++; e.points += P.partner }
        if (isCaseType(ty) && new Date(t.closed_at) - new Date(t.created_at) <= DAY) { e.cases24++; e.points += P.case24 }
      }
    }
  }
  for (const e of people.values()) e.onTimePct = e.withDue ? Math.round((e.ontime / e.withDue) * 100) : null
  return [...people.values()].sort((a, b) => b.points - a.points || b.done - a.done)
}

// Итоги команды за период
export function teamTotals(rows) {
  const withDue = rows.reduce((s, r) => s + r.withDue, 0)
  return {
    tasks: rows.reduce((s, r) => s + r.done, 0),
    products: rows.reduce((s, r) => s + r.products, 0),
    partners: rows.reduce((s, r) => s + r.partners, 0),
    ontime: withDue ? Math.round((rows.reduce((s, r) => s + r.ontime, 0) / withDue) * 100) : null,
  }
}
// Задачи командой не дублируются: одна задача у двоих — одна задача команды
export function teamDone({ tasks, products }, types, from, to) {
  const productTypeIds = new Set(types.filter((t) => t.has_products).map((t) => t.id))
  const typeOf = new Map(types.map((t) => [t.id, t]))
  const done = tasks.filter((t) => t.status === 'done' && t.closed_at && new Date(t.closed_at) >= from && new Date(t.closed_at) < to)
  const withDue = done.filter((t) => t.due_date)
  return {
    tasks: done.length,
    products: done.reduce((s, t) => s + productsOf(t, products, productTypeIds), 0),
    partners: done.filter((t) => isPartnerType(typeOf.get(t.type_id))).length,
    ontime: withDue.length ? Math.round((withDue.filter(ontime).length / withDue.length) * 100) : null,
  }
}

// Прогноз к концу месяца по текущему темпу
export function forecast(value, from, to, now = new Date()) {
  const passed = Math.max(1, (Math.min(now, to) - from) / DAY)
  const total = (to - from) / DAY
  return Math.round((value / passed) * total)
}

export const BADGES = [
  { id: 'month', icon: 'Star', color: 'yellow', title: 'Сотрудник месяца', hint: 'Первое место по очкам за прошлый месяц' },
  { id: 'k1000', icon: 'Package', color: 'blue', title: '1 000 товаров', hint: 'Добавить 1 000 товаров за всё время' },
  { id: 'punctual', icon: 'ShieldCheck', color: 'green', title: 'Пунктуальность', hint: '30 дней без просрочек, хотя бы 5 задач' },
  { id: 'speed', icon: 'Zap', color: 'orange', title: 'Скорость', hint: '10 задач за один день' },
  { id: 'partner', icon: 'Handshake', color: 'purple', title: 'Первый партнёр', hint: 'Подключить нового партнёра' },
  { id: 'streak', icon: 'Flame', color: 'red', title: 'Серия 20 дней', hint: '20 рабочих дней подряд с завершёнными задачами' },
  { id: 'rescue', icon: 'LifeBuoy', color: 'pink', title: 'Спасатель', hint: '5 жалоб решено за 24 часа' },
  { id: 'quarter', icon: 'Trophy', color: 'yellow', title: 'Чемпион квартала', hint: 'Первое место за прошлый квартал' },
  { id: 'hundred', icon: 'Medal', color: 'blue', title: 'Сотня', hint: '100 завершённых задач за всё время' },
  { id: 'team', icon: 'HeartHandshake', color: 'pink', title: 'Командный игрок', hint: 'Получить 5 «Спасибо» от коллег' },
]

// Какие награды есть у сотрудника, плюс текущая серия без просрочек и серия рабочих дней
export function badgesFor(userId, data, types, now = new Date(), kudosGot = 0) {
  const typeOf = new Map(types.map((t) => [t.id, t]))
  const productTypeIds = new Set(types.filter((t) => t.has_products).map((t) => t.id))
  const mine = data.tasks.filter((t) => t.task_assignees?.some((a) => a.user_id === userId) && !t.legacy)
  const done = mine.filter((t) => t.status === 'done' && t.closed_at)
  const got = new Set()
  const prevMonth = addMonths(monthStart(now), -1)
  if (scoreboard(data, types, prevMonth, monthStart(now))[0]?.id === userId) got.add('month')
  if (done.reduce((s, t) => s + productsOf(t, data.products, productTypeIds), 0) >= 1000) got.add('k1000')
  const since30 = new Date(now - 30 * DAY)
  const last30 = done.filter((t) => new Date(t.closed_at) >= since30)
  const openLate = mine.some((t) => !t.closed_at && t.due_date && new Date(t.due_date + 'T23:59:59') < now)
  if (last30.length >= 5 && !last30.some(late) && !openLate) got.add('punctual')
  const perDay = new Map()
  for (const t of done) { const k = new Date(t.closed_at).toDateString(); perDay.set(k, (perDay.get(k) || 0) + 1) }
  if ([...perDay.values()].some((n) => n >= 10)) got.add('speed')
  if (done.some((t) => isPartnerType(typeOf.get(t.type_id)))) got.add('partner')
  // серия рабочих дней (пн–пт) с завершёнными задачами, считаем назад от сегодня
  let streak = 0
  for (let d = new Date(now.toDateString()), skipToday = !perDay.has(now.toDateString()); streak < 400; d = new Date(d - DAY)) {
    const wd = d.getDay()
    if (wd === 0 || wd === 6) continue
    if (perDay.has(d.toDateString())) streak++
    else if (skipToday) { skipToday = false; continue }
    else break
    skipToday = false
  }
  if (streak >= 20) got.add('streak')
  if (done.filter((t) => isCaseType(typeOf.get(t.type_id)) && new Date(t.closed_at) - new Date(t.created_at) <= DAY).length >= 5) got.add('rescue')
  const q = Math.floor(now.getMonth() / 3)
  const qStart = new Date(now.getFullYear(), (q - 1) * 3, 1), qEnd = new Date(now.getFullYear(), q * 3, 1)
  if (scoreboard(data, types, qStart, qEnd)[0]?.id === userId) got.add('quarter')
  // дней без просрочек: от последней просроченной задачи
  const lastLate = done.filter(late).map((t) => new Date(t.closed_at)).sort((a, b) => b - a)[0]
  const cleanDays = openLate ? 0 : Math.floor((now - (lastLate || (done.length ? new Date(Math.min(...done.map((t) => new Date(t.closed_at)))) : now))) / DAY)
  const totalProducts = done.reduce((s2, t) => s2 + productsOf(t, data.products, productTypeIds), 0)
  const rescued = done.filter((t) => isCaseType(typeOf.get(t.type_id)) && new Date(t.closed_at) - new Date(t.created_at) <= DAY).length
  const maxDay = Math.max(0, ...perDay.values())
  // прогресс к каждой награде: [сейчас, цель, подпись]
  const progress = {
    k1000: [Math.min(totalProducts, 1000), 1000, 'товаров'],
    punctual: [Math.min(cleanDays, 30), 30, 'дней'],
    speed: [Math.min(maxDay, 10), 10, 'задач за день'],
    partner: [done.some((t) => isPartnerType(typeOf.get(t.type_id))) ? 1 : 0, 1, 'партнёр'],
    streak: [Math.min(streak, 20), 20, 'дней'],
    rescue: [Math.min(rescued, 5), 5, 'жалоб'],
    hundred: [Math.min(done.length, 100), 100, 'задач'],
    team: [Math.min(kudosGot, 5), 5, '«Спасибо»'],
  }
  if (done.length >= 100) got.add('hundred')
  if (kudosGot >= 5) got.add('team')
  return { got, streak, cleanDays, progress }
}
