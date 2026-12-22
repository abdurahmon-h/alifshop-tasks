// Недельный отчёт: общий код для сайта и для бота (без зависимостей).
// Неделя считается по времени Душанбе/Ташкента (UTC+5), с понедельника по воскресенье.
export const TZ_HOURS = 5
const DAY = 864e5
const H = 36e5

// Начало и конец недели, в которую попадает момент ref
export function weekBounds(ref = new Date()) {
  const local = new Date(new Date(ref).getTime() + TZ_HOURS * H)
  const shift = (local.getUTCDay() + 6) % 7
  const mon = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - shift) - TZ_HOURS * H
  return { from: new Date(mon), to: new Date(mon + 7 * DAY) }
}
// «2026-12-15» — ключ недели (дата понедельника по местному времени)
export const weekKey = (from) => new Date(from.getTime() + TZ_HOURS * H).toISOString().slice(0, 10)
export const weekFromKey = (key) => weekBounds(new Date(`${key}T12:00:00+05:00`))
export const shiftWeek = (from, n) => weekBounds(new Date(from.getTime() + n * 7 * DAY + 12 * H))

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const local = (d) => new Date(new Date(d).getTime() + TZ_HOURS * H)
// «15–21 декабря» или «29 декабря – 4 января»
export function weekLabel(from) {
  const a = local(from), b = local(from.getTime() + 6 * DAY)
  if (a.getUTCMonth() === b.getUTCMonth()) return `${a.getUTCDate()}–${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`
  return `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]} – ${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`
}
const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
export const dayShort = (d) => (d ? `${WD[local(d).getUTCDay()]}, ${local(d).getUTCDate()}.${String(local(d).getUTCMonth() + 1).padStart(2, '0')}` : '')
export const dateShort = (d) => (d ? `${local(d).getUTCDate()}.${String(local(d).getUTCMonth() + 1).padStart(2, '0')}` : '')

// Какие поля задач нужны отчёту
export const REPORT_FIELDS = 'id,title,type_id,partner,category,models_count,status,closed_at,due_date,reason,reason_comment,bin,legacy,task_assignees(user_id)'

// Товары в задаче: отмеченные «добавлен», иначе «кол-во моделей» у типов с товарами
export function productsDone(t, prod, type) {
  const p = prod.get(t.id)
  if (p?.added) return p.added
  if (type?.has_products && t.status === 'done' && t.models_count) return t.models_count
  return 0
}

// Собираем отчёт. tasks — задачи с task_assignees, prod — Map(task_id → { added, total }),
// people — список id сотрудников (или null, тогда все задачи с исполнителями)
export function buildReport({ tasks, prod, types, people, from, to }) {
  const typeOf = new Map(types.map((t) => [t.id, t]))
  const set = people ? new Set(people) : null
  const inWeek = (d) => d && new Date(d) >= from && new Date(d) < to
  const mine = tasks.filter((t) => t.bin !== 'trash' && t.task_assignees?.length && (!set || t.task_assignees.some((a) => set.has(a.user_id))))
  const row = (t) => {
    const type = typeOf.get(t.type_id)
    const p = prod.get(t.id) || { added: 0, total: 0 }
    return { ...t, type, typeName: type?.name || 'Задача', products: productsDone(t, prod, type), added: p.added, total: p.total, people: t.task_assignees.map((a) => a.user_id) }
  }
  const byClosed = (a, b) => new Date(a.closed_at) - new Date(b.closed_at)
  const done = mine.filter((t) => t.status === 'done' && inWeek(t.closed_at)).sort(byClosed).map(row)
  const notDone = mine.filter((t) => t.status === 'not_done' && inWeek(t.closed_at)).sort(byClosed).map(row)
  const inProgress = mine.filter((t) => t.status === 'in_progress').sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9')).map(row)
  const withDue = done.filter((t) => t.due_date)
  const onTime = withDue.filter((t) => new Date(t.closed_at) <= new Date(`${t.due_date}T23:59:59+05:00`))
  const isPartner = (t) => t.type?.grp === 'Партнёры' && /подключ/i.test(t.type?.name || '')
  return {
    done, notDone, inProgress,
    stats: {
      done: done.length,
      notDone: notDone.length,
      inProgress: inProgress.length,
      products: done.reduce((s, t) => s + t.products, 0),
      partners: done.filter(isPartner).length,
      onTimePct: withDue.length ? Math.round((onTime.length / withDue.length) * 100) : null,
    },
  }
}

const plural = (n, a, b, c) => {
  const m = n % 10, h = n % 100
  return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c
}
export const tasksWord = (n) => `${n} ${plural(n, 'задача', 'задачи', 'задач')}`
export const goodsWord = (n) => `${n} ${plural(n, 'товар', 'товара', 'товаров')}`

const what = (t) => t.title
const htmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Текст отчёта. html=true — для Telegram, иначе обычный текст (скопировать в чат или почту)
export function reportText(r, { name, from, plan, html = false, nameOf, limit = 15 } = {}) {
  const e = html ? htmlEsc : (s) => String(s ?? '')
  const b = (s) => (html ? `<b>${s}</b>` : s)
  const who = (t) => (nameOf && t.people.length > 1 ? ` (${t.people.map(nameOf).join(', ')})` : nameOf && !name ? ` (${nameOf(t.people[0])})` : '')
  const list = (arr, fmt) => {
    const lines = arr.slice(0, limit).map((t) => `• ${fmt(t)}`)
    if (arr.length > limit) lines.push(`…и ещё ${arr.length - limit}`)
    return lines.join('\n')
  }
  const s = r.stats
  const out = [
    `📋 ${b(`Отчёт за ${weekLabel(from)}`)}`,
    name ? b(e(name)) : null,
    '',
    `Завершено: ${b(s.done)} · Не завершено: ${b(s.notDone)} · В обработке: ${b(s.inProgress)}`,
    s.products ? `Товаров добавлено: ${b(s.products)}` : null,
    s.onTimePct != null ? `В срок: ${s.onTimePct}%` : null,
  ]
  if (r.done.length) out.push('', `✅ ${b(`Завершено (${r.done.length})`)}`, list(r.done, (t) => `${e(what(t))}${t.products ? `: ${goodsWord(t.products)}` : ''}${e(who(t))}`))
  if (r.notDone.length) out.push('', `⛔ ${b(`Не завершено (${r.notDone.length})`)}`, list(r.notDone, (t) => `${e(what(t))}${t.reason ? `: ${e(t.reason)}` : ''}${t.reason_comment ? ` (${e(t.reason_comment)})` : ''}${e(who(t))}`))
  if (r.inProgress.length) out.push('', `⏳ ${b(`В обработке (${r.inProgress.length})`)}`, list(r.inProgress, (t) => `${e(what(t))}${t.total ? `: ${t.added} из ${t.total}` : ''}${t.due_date ? `, срок ${dateShort(t.due_date + 'T12:00:00+05:00')}` : ''}${e(who(t))}`))
  if (!r.done.length && !r.notDone.length && !r.inProgress.length) out.push('', 'За эту неделю задач нет.')
  if (plan?.trim()) out.push('', `📝 ${b('План на следующую неделю')}`, e(plan.trim()))
  return out.filter((x) => x !== null).join('\n')
}

// Сводка по команде для руководителя: строка на каждого
export function teamSummaryText(rows, from) {
  const lines = [`👥 <b>Команда за ${weekLabel(from)}</b>`, '']
  let d = 0, nd = 0, p = 0
  for (const x of rows) {
    d += x.stats.done; nd += x.stats.notDone; p += x.stats.products
    lines.push(`<b>${htmlEsc(x.name)}</b>: ✅ ${x.stats.done} · ⛔ ${x.stats.notDone} · ⏳ ${x.stats.inProgress}${x.stats.products ? ` · ${goodsWord(x.stats.products)}` : ''}${x.submitted ? ' · отчёт сдан' : ''}`)
  }
  lines.push('', `Итого: завершено ${d}, не завершено ${nd}${p ? `, товаров ${p}` : ''}`)
  return lines.join('\n')
}
