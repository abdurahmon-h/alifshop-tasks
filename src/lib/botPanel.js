import { useEffect, useSyncExternalStore } from 'react'
import { callFn } from '../supabase.js'

// Общие данные раздела «Бот заявок»: их читает и сам раздел, и счётчик в меню.
// Бот заявок отвечает 1–5 секунд, поэтому при повторной загрузке старые данные остаются на экране.
let state = { data: null, loading: false, error: null, notConnected: false, at: 0 }
const subs = new Set()
const set = (patch) => {
  state = { ...state, ...patch }
  subs.forEach((f) => f())
}
let inflight = null

export function loadPanel() {
  if (inflight) return inflight
  set({ loading: true })
  inflight = callFn('bot-panel', { op: 'panel' })
    .then((r) => set({ data: r.panel, loading: false, error: null, notConnected: false, at: Date.now() }))
    .catch((e) => set({ loading: false, error: e.message, notConnected: /не подключён/.test(e.message) }))
    .finally(() => { inflight = null })
  return inflight
}
export const resetPanel = () => set({ data: null, loading: false, error: null, notConnected: false, at: 0 })

export function usePanel() {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state)
}

// Обновление: при открытии, при возврате на вкладку и раз в 3 минуты, пока вкладка видна
export function usePanelRefresh(enabled) {
  useEffect(() => {
    if (!enabled) return
    if (Date.now() - state.at > 30000) loadPanel()
    const t = setInterval(() => document.visibilityState === 'visible' && loadPanel(), 180000)
    const vis = () => document.visibilityState === 'visible' && Date.now() - state.at > 20000 && loadPanel()
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [enabled])
}

// Действие: бот не повторяет его сам. После любого исхода список перечитывается.
export async function act(op, fields) {
  try {
    const r = await callFn('bot-panel', { op, ...fields })
    loadPanel()
    return r
  } catch (e) {
    loadPanel()
    throw e
  }
}

export const openCount = (d) => (d ? d.questions.filter((q) => q.status === 'open').length + d.messages.filter((m) => m.status === 'new').length : 0)

// «28.12.2026 11:36» по Душанбе (UTC+5) → Date
export function parseBotTime(s) {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})/.exec(s || '')
  if (!m) return null
  return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4] - 5, +m[5]))
}
// «сегодня, 11:36», «вчера, 18:02», «9 дек, 17:05», «30 дек 2025, 09:10» — время по Душанбе, как его пишет бот
const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
export function botDate(s) {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})/.exec(s || '')
  if (!m) return s || ''
  const hm = `${m[4]}:${m[5]}`
  const local = (t) => new Date(t + 5 * 3600000) // «сейчас» по Душанбе
  const now = local(Date.now())
  const day = Date.UTC(+m[3], +m[2] - 1, +m[1])
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  if (day === today) return `сегодня, ${hm}`
  if (day === today - 86400000) return `вчера, ${hm}`
  return `${+m[1]} ${MON[+m[2] - 1]}${+m[3] !== now.getUTCFullYear() ? ` ${m[3]}` : ''}, ${hm}`
}
// «ждёт 2 ч 15 мин»
export function waitingFor(s) {
  const d = parseBotTime(s)
  if (!d) return s || ''
  const min = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000))
  if (min < 1) return 'только что'
  if (min < 60) return `${min} мин`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} ч${min % 60 ? ` ${min % 60} мин` : ''}`
  const days = Math.floor(h / 24)
  return `${days} дн${h % 24 ? ` ${h % 24} ч` : ''}`
}
