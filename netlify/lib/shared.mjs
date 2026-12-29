import { createClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'

// Переменные из [build.environment] в netlify.toml функциям во время работы недоступны,
// поэтому адрес проекта (он публичный) задан и здесь. Секретный ключ — только в настройках Netlify.
export const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://yhjlraoyidpvhlbadrsq.supabase.co'
let client
const getAdmin = () => {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('В настройках хостинга не задан SUPABASE_SERVICE_ROLE_KEY')
  return (client ||= createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }))
}
export const admin = new Proxy({}, {
  get: (_t, k) => {
    const c = getAdmin()
    return typeof c[k] === 'function' ? c[k].bind(c) : c[k]
  },
})

// Любая ошибка внутри функции — понятный ответ вместо 502
export const safe = (fn) => async (req, ctx) => {
  try {
    return await fn(req, ctx)
  } catch (e) {
    console.error(e)
    return json({ error: e.message || 'Ошибка сервера' }, 500)
  }
}

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// Проверяем токен пользователя и возвращаем его профиль
export async function currentProfile(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!token) return null
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) return null
  const { data: profile } = await admin.from('profiles').select('*').eq('id', data.user.id).single()
  return profile?.active ? profile : null
}

export async function tg(method, payload) {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return { ok: false, description: 'TELEGRAM_BOT_TOKEN не задан' }
  const res = await fetch(`${process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return res.json()
}

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Секрет вебхука Telegram: свой из TELEGRAM_WEBHOOK_SECRET или выводится из ключа Supabase
export const webhookSecret = () =>
  process.env.TELEGRAM_WEBHOOK_SECRET ||
  createHash('sha256').update('tg-webhook:' + (process.env.SUPABASE_SERVICE_ROLE_KEY || '')).digest('hex').slice(0, 48)
