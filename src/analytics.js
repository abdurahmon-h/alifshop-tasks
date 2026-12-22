import { supabase } from './supabase.js'

const FIELDS = 'id,title,type_id,partner,category,models_count,status,in_queue,created_at,assigned_at,closed_at,due_date,legacy,legacy_assignee,team_id,created_by,reason,task_assignees(user_id)'

// Все задачи постранично (в базе лимит 1000 строк за запрос)
export async function fetchAllTasks() {
  const rows = []
  for (let page = 0; page < 100; page++) {
    const { data, error } = await supabase.from('tasks').select(FIELDS).or('bin.is.null,bin.eq.archive').order('id').range(page * 1000, page * 1000 + 999)
    if (error) throw error
    rows.push(...data)
    if (data.length < 1000) break
  }
  return rows
}

// Сколько товаров отмечено «добавлен» в каждой задаче
export async function fetchAddedProducts() {
  const map = new Map()
  for (let page = 0; page < 100; page++) {
    const { data, error } = await supabase.from('task_products').select('task_id').eq('added', true).order('id').range(page * 1000, page * 1000 + 999)
    if (error) throw error
    data.forEach((r) => map.set(r.task_id, (map.get(r.task_id) || 0) + 1))
    if (data.length < 1000) break
  }
  return map
}

export async function fetchAnalytics() {
  const [tasks, products] = await Promise.all([fetchAllTasks(), fetchAddedProducts()])
  return { tasks, products }
}

// Товары в закрытой задаче: отмеченные в таблице товаров, иначе «кол-во моделей»,
// иначе число из описания категории старой таблицы («7 товаров (фасады)»)
export function productsOf(t, productMap, productTypeIds) {
  if (t.status !== 'done') return 0
  const marked = productMap.get(t.id)
  if (marked) return marked
  if (!productTypeIds.has(t.type_id)) return 0
  if (t.models_count) return t.models_count
  const m = String(t.category || '').match(/(\d{1,4})\s*(товар|модел|шт|позиц|sku|ед)/i)
  if (m) return Number(m[1])
  return 0
}

export const DAY = 864e5
export const startOfWeek = (d) => {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}

// Сводка по набору задач за период [from, to)
export function summarize({ tasks, products }, types, from, to) {
  const productTypeIds = new Set(types.filter((t) => t.has_products).map((t) => t.id))
  const partnerTypeIds = new Set(types.filter((t) => t.grp === 'Партнёры' && /подключ/i.test(t.name)).map((t) => t.id))
  const inRange = (d) => d && new Date(d) >= from && new Date(d) < to
  const closed = tasks.filter((t) => (t.status === 'done' || t.status === 'not_done') && inRange(t.closed_at || (t.legacy ? t.created_at : null)))
  const done = closed.filter((t) => t.status === 'done')
  const created = tasks.filter((t) => inRange(t.created_at))
  const productsAdded = done.reduce((s, t) => s + productsOf(t, products, productTypeIds), 0)
  // партнёр «привлечён», если его первая задача за всё время попала в период
  const first = new Map()
  for (const t of tasks) {
    const p = normPartner(t.partner)
    if (!p) continue
    const d = new Date(t.created_at)
    if (!first.has(p) || d < first.get(p).d) first.set(p, { d, name: t.partner })
  }
  const newPartners = [...first.values()].filter((x) => x.d >= from && x.d < to)
  const onboarded = done.filter((t) => partnerTypeIds.has(t.type_id)).length
  const served = new Set(done.map((t) => normPartner(t.partner)).filter(Boolean)).size
  const durations = done.filter((t) => t.closed_at && (t.assigned_at || t.created_at) && !t.legacy).map((t) => (new Date(t.closed_at) - new Date(t.assigned_at || t.created_at)) / 36e5).filter((h) => h >= 0 && h <= 90 * 24) // задачи из старой таблицы с датой создания годичной давности искажают среднее
  const withDue = done.filter((t) => t.due_date && t.closed_at)
  const onTime = withDue.filter((t) => new Date(t.closed_at) <= new Date(t.due_date + 'T23:59:59'))
  return {
    closed, done, created, productsAdded, newPartners, onboarded, served,
    avgHours: durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null,
    onTimePct: withDue.length ? Math.round((onTime.length / withDue.length) * 100) : null,
    donePct: closed.length ? Math.round((done.length / closed.length) * 100) : null,
    productTypeIds,
  }
}

export const normPartner = (p) => String(p || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// Ряды по неделям: создано, закрыто, товаров
export function weekly({ tasks, products }, types, weeks = 12, end = new Date()) {
  const productTypeIds = new Set(types.filter((t) => t.has_products).map((t) => t.id))
  const last = startOfWeek(end)
  const buckets = Array.from({ length: weeks }, (_, i) => {
    const s = new Date(last.getTime() - (weeks - 1 - i) * 7 * DAY)
    return { start: s, created: 0, closed: 0, products: 0 }
  })
  const idx = (d) => {
    if (!d) return -1
    const i = Math.floor((startOfWeek(d) - buckets[0].start) / (7 * DAY) + 0.01)
    return i >= 0 && i < weeks ? i : -1
  }
  for (const t of tasks) {
    const c = idx(t.created_at)
    if (c >= 0) buckets[c].created++
    if (t.status === 'done' || t.status === 'not_done') {
      const k = idx(t.closed_at || (t.legacy ? t.created_at : null))
      if (k >= 0) {
        buckets[k].closed++
        buckets[k].products += productsOf(t, products, productTypeIds)
      }
    }
  }
  return buckets
}

export const fmtHours = (h) => (h == null ? '—' : h < 1 ? `${Math.round(h * 60)} мин` : h < 48 ? `${h.toFixed(1)} ч` : `${(h / 24).toFixed(1)} дн`)
export const delta = (now, prev) => (prev ? Math.round(((now - prev) / prev) * 100) : now ? 100 : 0)
