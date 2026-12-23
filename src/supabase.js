import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

export const configured = Boolean(url && key)
// Часы на устройстве могут быть сбиты (так было у Umed: вход сразу «истекал», библиотека
// без остановки обновляла токен и упиралась в лимит 429). Срок жизни входа сервер отдаёт
// абсолютным временем expires_at — убираем его, и библиотека считает срок по часам
// устройства из expires_in. Тогда расхождение часов на вход не влияет.
async function clockSafeFetch(input, init) {
  const res = await fetch(input, init)
  const u = typeof input === 'string' ? input : input.url
  if (!res.ok || !u.includes('/auth/v1/token')) return res
  try {
    const data = await res.clone().json()
    if (data && data.expires_at && data.expires_in) {
      delete data.expires_at
      return new Response(JSON.stringify(data), { status: res.status, statusText: res.statusText, headers: res.headers })
    }
  } catch { /* не JSON — отдаём как есть */ }
  return res
}

export const supabase = configured ? createClient(url, key, { global: { fetch: clockSafeFetch } }) : null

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
