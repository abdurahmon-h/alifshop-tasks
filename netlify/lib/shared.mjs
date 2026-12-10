import { createClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'

export const admin = createClient(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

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
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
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
