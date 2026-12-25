import { supabase } from '../supabase.js'

export const NOTE_COLORS = [
  { id: 'white', label: 'Белый' },
  { id: 'yellow', label: 'Жёлтый' },
  { id: 'blue', label: 'Синий' },
  { id: 'green', label: 'Зелёный' },
  { id: 'pink', label: 'Розовый' },
  { id: 'violet', label: 'Фиолетовый' },
]
const TASK_REF = 'id,title,type_id,status,in_queue,request_state'
export const NOTE_FIELDS = `id,task_id,title,body,items,color,pinned,created_at,updated_at,tasks(${TASK_REF})`

export const newItem = (text = '') => ({ id: crypto.randomUUID(), text, done: false })
export const isEmptyNote = (n) => !n.title.trim() && !n.body.trim() && !n.items.some((i) => i.text.trim())

// Список заметок и блок в задаче открыты одновременно — сообщаем друг другу об изменениях
const EVT = 'notes-changed'
export const notesChanged = () => window.dispatchEvent(new Event(EVT))
export const onNotesChanged = (fn) => (window.addEventListener(EVT, fn), () => window.removeEventListener(EVT, fn))

export const noteDate = (d) => {
  const x = new Date(d)
  const time = x.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  const day = (v) => new Date(v).toDateString()
  if (day(x) === day(Date.now())) return `сегодня, ${time}`
  const y = new Date()
  y.setDate(y.getDate() - 1)
  if (day(x) === day(y)) return `вчера, ${time}`
  return x.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', ...(x.getFullYear() !== y.getFullYear() && { year: 'numeric' }) })
}

export async function toggleItem(note, itemId) {
  const items = note.items.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i))
  const { error } = await supabase.from('notes').update({ items }).eq('id', note.id)
  if (error) throw error
  return items
}

// Задачи самого сотрудника: где он ответственный или автор. Сначала открытые, потом недавно закрытые.
export async function myTasks(meId, term) {
  const q = term.trim().replace(/[%,()"\\]/g, ' ').trim()
  const base = (fields) => {
    let r = supabase.from('tasks').select(fields).is('bin', null)
      .order('closed_at', { ascending: false, nullsFirst: true }).order('created_at', { ascending: false }).limit(50)
    if (q) r = r.or(`title.ilike.%${q}%,partner.ilike.%${q}%${/^\d{1,15}$/.test(q) ? `,id.eq.${q}` : ''}`)
    return r
  }
  const [a, b] = await Promise.all([
    base(`${TASK_REF},closed_at,task_assignees!inner(user_id)`).eq('task_assignees.user_id', meId),
    base(`${TASK_REF},closed_at`).eq('created_by', meId).not('legacy', 'is', true),
  ])
  if (a.error || b.error) throw a.error || b.error
  const all = [...new Map([...a.data, ...b.data].map((t) => [t.id, t])).values()]
  const closed = (t) => t.status === 'done' || t.status === 'not_done'
  return {
    open: all.filter((t) => !closed(t)),
    closed: all.filter(closed).sort((x, y) => new Date(y.closed_at || 0) - new Date(x.closed_at || 0)).slice(0, q ? 50 : 5),
  }
}
