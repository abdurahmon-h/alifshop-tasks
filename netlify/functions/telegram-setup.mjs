import { json, currentProfile, tg, webhookSecret, safe } from '../lib/shared.mjs'

// Регистрирует вебхук бота на адрес сайта. Нажимает руководитель один раз.
export default safe(async (req) => {
  const me = await currentProfile(req)
  if (!me || me.role !== 'manager') return json({ error: 'Только для руководителя' }, 403)
  const site = process.env.URL || new URL(req.url).origin
  const r = await tg('setWebhook', {
    url: `${site}/.netlify/functions/telegram`,
    secret_token: webhookSecret(),
    allowed_updates: ['message'],
  })
  return r.ok ? json({ ok: true }) : json({ error: r.description || 'Telegram отказал' }, 400)
})
