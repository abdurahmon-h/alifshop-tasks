import { admin, tg, esc } from './shared.mjs'

// Отправка в Telegram уведомлений, которые создала база: таймеры, напоминания, «ваша задача выполнена».
// Каждое сначала «занимаем» отметкой tg_sent_at, поэтому параллельные вызовы не пришлют его дважды.
const KINDS = ['timer', 'remind', 'task_done']
const HEAD = { timer: '⏳ Таймер закончился', remind: '🔔 Напоминание', task_done: '✅ Задача, которую вы поставили, выполнена' }

export async function deliverPending(site, taskId) {
  let q = admin.from('notifications').update({ tg_sent_at: new Date().toISOString() })
    .in('kind', KINDS).is('tg_sent_at', null).gte('created_at', new Date(Date.now() - 2 * 36e5).toISOString())
  if (taskId) q = q.eq('task_id', taskId).eq('kind', 'task_done')
  const { data: rows, error } = await q.select('id,user_id,kind,task_id,actor_id,text,ref')
  if (error) throw error
  if (!rows.length) return 0
  const ids = [...new Set(rows.flatMap((n) => [n.user_id, n.actor_id]).filter(Boolean))]
  const { data: people, error: pErr } = await admin.from('profiles').select('id,full_name,telegram_chat_id,active').in('id', ids)
  const by = new Map((people || []).map((p) => [p.id, p]))
  let sent = 0
  for (const n of rows) {
    const p = by.get(n.user_id)
    let retry = !!pErr
    if (p?.active && p.telegram_chat_id) {
      const lead = /^lead:(\d+):/.exec(n.ref || '')
      const link = lead ? `${site}/#leads/${lead[1]}` : n.task_id ? `${site}/#task/${n.task_id}` : site
      const who = n.kind === 'task_done' && by.get(n.actor_id)?.full_name
      const text = `${HEAD[n.kind]}\n<b>${n.task_id ? `№${n.task_id} ` : ''}${esc(n.text)}</b>${who ? `\nВыполнил(а): ${esc(who)}` : ''}\n${link}`
      const r = await tg('sendMessage', { chat_id: p.telegram_chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => null)
      if (r?.ok) sent++
      // сбой Telegram или лимит — повторим при следующем вызове; «бот заблокирован» не повторяем
      else retry = !r || r.error_code === 429 || r.error_code >= 500
    }
    if (retry) await admin.from('notifications').update({ tg_sent_at: null }).eq('id', n.id)
  }
  return sent
}
