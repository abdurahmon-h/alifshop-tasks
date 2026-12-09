import { json, currentProfile, tg } from '../lib/shared.mjs'

// Регистрирует вебхук бота на адрес сайта. Нажимает руководитель один раз.
export default async (req) => {
  const me = await currentProfile(req)
  if (!me || me.role !== 'manager') return json({ error: 'Только для руководителя' }, 403)
  if (!process.env.TELEGRAM_WEBHOOK_SECRET) return json({ error: 'TELEGRAM_WEBHOOK_SECRET не задан в Netlify' }, 400)
  const site = process.env.URL || new URL(req.url).origin
  const r = await tg('setWebhook', {
    url: `${site}/.netlify/functions/telegram`,
    secret_token: process.env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ['message'],
  })
  return r.ok ? json({ ok: true }) : json({ error: r.description || 'Telegram отказал' }, 400)
}
