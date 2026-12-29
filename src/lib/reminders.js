import { supabase } from '../supabase.js'

const MIN = 60000, HOUR = 36e5, DAY = 864e5
export const isDue = (r) => new Date(r.at) <= Date.now()

// «2 дн 3 ч» — до таймера или после него
export function span(at) {
  const ms = Math.abs(new Date(at) - Date.now())
  const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / HOUR), m = Math.floor((ms % HOUR) / MIN)
  return d ? `${d} дн${h ? ` ${h} ч` : ''}` : h ? `${h} ч${m ? ` ${m} мин` : ''}` : `${Math.max(m, 1)} мин`
}
export const whenText = (at) => {
  const x = new Date(at)
  const time = x.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toDateString() }
  const s = x.toDateString()
  if (s === day(0)) return `сегодня в ${time}`
  if (s === day(1)) return `завтра в ${time}`
  if (s === day(-1)) return `вчера в ${time}`
  return `${x.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} в ${time}`
}
export const inDays = (n) => new Date(Date.now() + n * DAY)
// через n дней в 10:00
export const morning = (n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(10, 0, 0, 0); return d }
// значение для <input type="datetime-local"> в местном времени
export const toLocalInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * MIN).toISOString().slice(0, 16)

// Открытые таймеры и напоминания: Map id магазина (или задачи) → список по времени
export async function fetchReminders(col) {
  const map = new Map()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('reminders').select('*').is('done_at', null).not(col, 'is', null).order('at').order('id').range(from, from + 999)
    if (error) throw error
    data.forEach((r) => map.set(r[col], [...(map.get(r[col]) || []), r]))
    if (data.length < 1000) return map
  }
}
