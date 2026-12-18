import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

export const configured = Boolean(url && key)
export const supabase = configured ? createClient(url, key) : null

// Вызов серверной функции (Cloudflare Pages Functions, /api/<имя>) от имени текущего пользователя
export async function callFn(name, body) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const res = await fetch(`/api/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body || {}),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || `Ошибка ${res.status}`)
  return json
}

// Уведомление в Telegram не должно ломать работу, поэтому ошибки только в консоль
export function notify(event, taskId, extra) {
  callFn('notify', { event, taskId, ...extra }).catch((e) => console.warn('notify:', e.message))
}
