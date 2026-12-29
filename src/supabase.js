import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

export const configured = Boolean(url && key)
// Часы на устройстве могут быть сбиты (так было у Umed: вход сразу «истекал», библиотека
// без остановки обновляла токен и упиралась в лимит 429). Срок жизни входа сервер отдаёт
// абсолютным временем expires_at — убираем его, и библиотека считает срок по часам
// устройства из expires_in. Тогда расхождение часов на вход не влияет.
// Иногда отдельный запрос к базе «зависает» на 20–30 секунд, хотя такой же повтор отвечает
// за доли секунды. Чтение (GET) поэтому ждём ограниченное время и тихо повторяем.
const READ_TRIES = [6000, 10000, 0] // 0 — последний раз ждём сколько нужно
async function readWithRetry(input, init) {
  for (const ms of READ_TRIES) {
    if (!ms) return fetch(input, init)
    const ctl = new AbortController()
    const outer = init?.signal
    if (outer?.aborted) return fetch(input, init)
    const onAbort = () => ctl.abort()
    outer?.addEventListener('abort', onAbort)
    const timer = setTimeout(() => ctl.abort(), ms)
    try {
      return await fetch(input, { ...init, signal: ctl.signal })
    } catch (e) {
      if (outer?.aborted) throw e // запрос отменил сам сайт — не повторяем
    } finally {
      clearTimeout(timer)
      outer?.removeEventListener('abort', onAbort)
    }
  }
}

async function clockSafeFetch(input, init) {
  const u = typeof input === 'string' ? input : input.url
  const method = (init?.method || (typeof input === 'string' ? 'GET' : input.method) || 'GET').toUpperCase()
  const res = (method === 'GET' || method === 'HEAD') && u.includes('/rest/v1/') ? await readWithRetry(input, init) : await fetch(input, init)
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

// Помощник для AI Content Manager: агент открывает сайт в браузере руководителя и вызывает
// window.shopAgent из консоли страницы. Права проверяет база (agent_inbox / agent_chat_post).
if (supabase && typeof window !== 'undefined') {
  const tell = (threadId) => callFn('notify', { event: 'agent-msg', threadId }).catch(() => {}) // Telegram необязателен
  const rpc = async (fn, args) => { const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(error.message); return data }
  window.shopAgent = {
    inbox: () => rpc('agent_inbox'),
    // options — необязательный список вариантов ответа (кнопки на сайте), до 8
    reply: async (thread, text, options) => { const id = await rpc('agent_chat_post', { p_thread: thread, p_body: text, p_as_agent: true, p_options: Array.isArray(options) ? options : null }); await tell(thread); return id },
    // агент остановился и ждёт решения: новый разговор руководителю + колокольчик + Telegram
    ask: async (title, text, options, to) => {
      if (!Array.isArray(options) && typeof options === 'string') { to = options; options = null }
      const id = await rpc('agent_ask', { p_title: title, p_body: text, p_to: to || null, p_options: Array.isArray(options) ? options : null }); await tell(id); return id
    },
    close: (thread) => rpc('agent_chat_close', { p_thread: thread, p_closed: true }),
    fileUrl: async (bucket, path) => { const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 3600); if (error) throw new Error(error.message); return data.signedUrl },
  }
}
