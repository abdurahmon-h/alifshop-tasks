import { json, safe } from '../lib/shared.mjs'
import { deliverPending } from '../lib/deliver.mjs'

// POST — отправить в Telegram сработавшие напоминания. Вызывает расписание в Supabase (pg_cron) раз в 5 минут,
// если есть что отправлять. Вход не нужен: вызов только досылает уже созданные уведомления, каждое один раз.
export default safe(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  return json({ ok: true, sent: await deliverPending(new URL(req.url).origin) })
})
