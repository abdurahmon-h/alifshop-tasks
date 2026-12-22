import { admin, json, currentProfile, tg, safe } from '../lib/shared.mjs'
import { weekBounds, weekKey, weekFromKey, buildReport, reportText, teamSummaryText, REPORT_FIELDS, TZ_HOURS } from '../../src/lib/weekly.js'

// Недельные отчёты.
//  POST { action: 'submit', week }  — сотрудник отправляет свой отчёт руководителю (с сайта)
//  POST { action: 'cron' }          — пятничная рассылка (вызывает расписание в Supabase).
//    Работает только в пятницу с 17:00 до 20:59 по Душанбе и не шлёт никому дважды за неделю.
export default safe(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const body = await req.json().catch(() => ({}))
  const site = new URL(req.url).origin
  if (body.action === 'submit') {
    const me = await currentProfile(req)
    if (!me) return json({ error: 'Нужен вход' }, 401)
    const week = /^\d{4}-\d{2}-\d{2}$/.test(body.week || '') ? body.week : weekKey(weekBounds().from)
    const r = await submitReport(me, week, site)
    return json(r, r.error ? 400 : 200)
  }
  if (body.action === 'cron') return json(await friday(site, body))
  return json({ error: 'Неизвестное действие' }, 400)
})

// Данные для отчёта за неделю: задачи, закрытые в эту неделю, и все задачи «в обработке»
async function loadWeek(from, to) {
  const { data: tasks, error } = await admin.from('tasks').select(REPORT_FIELDS)
    .in('status', ['done', 'not_done', 'in_progress'])
    .or(`status.eq.in_progress,and(closed_at.gte.${from.toISOString()},closed_at.lt.${to.toISOString()})`)
    .limit(5000)
  if (error) throw error
  const ids = tasks.map((t) => t.id)
  const prod = new Map()
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await admin.from('task_products').select('task_id,added').in('task_id', ids.slice(i, i + 300)).limit(20000)
    for (const p of data || []) {
      const x = prod.get(p.task_id) || { added: 0, total: 0 }
      x.total++
      if (p.added) x.added++
      prod.set(p.task_id, x)
    }
  }
  const { data: types } = await admin.from('task_types').select('id,name,grp,has_products')
  return { tasks, prod, types: types || [] }
}

const keyboard = (week, site) => ({
  inline_keyboard: [[{ text: '📤 Отправить руководителю', callback_data: `wr:${week}` }, { text: 'Открыть на сайте', url: `${site}/#report/${week}` }]],
})

// Отчёт сотрудника уходит всем руководителям в Telegram
export async function submitReport(me, week, site, data) {
  const { from, to } = weekFromKey(week)
  const d = data || (await loadWeek(from, to))
  const { data: saved } = await admin.from('weekly_reports').select('plan').eq('user_id', me.id).eq('week_start', week).maybeSingle()
  const report = buildReport({ ...d, people: [me.id], from, to })
  const text = reportText(report, { name: me.full_name, from, plan: saved?.plan, html: true }) + `\n\n${site}/#report/${week}/${me.id}`
  const { data: managers } = await admin.from('profiles').select('id,telegram_chat_id').eq('role', 'manager').eq('active', true).is('deleted_at', null)
  let sent = 0
  for (const m of managers || []) {
    if (!m.telegram_chat_id || m.id === me.id) continue
    const r = await tg('sendMessage', { chat_id: m.telegram_chat_id, text: text.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true })
    if (r.ok) sent++
  }
  await admin.from('weekly_reports').upsert({ user_id: me.id, week_start: week, submitted_at: new Date().toISOString(), plan: saved?.plan || '', updated_at: new Date().toISOString() }, { onConflict: 'user_id,week_start' })
  return { ok: true, sent, managers: (managers || []).filter((m) => m.id !== me.id).length, withTelegram: (managers || []).filter((m) => m.id !== me.id && m.telegram_chat_id).length }
}

// Пятница, 17:00: каждому сотруднику — его отчёт с кнопкой, руководителям — сводка по команде
async function friday(site, body) {
  const now = new Date(process.env.WEEKLY_TEST_NOW && body.now ? body.now : Date.now())
  const local = new Date(now.getTime() + TZ_HOURS * 36e5)
  if (local.getUTCDay() !== 5 || local.getUTCHours() < 17 || local.getUTCHours() > 20) return { ok: true, skipped: 'не время' }
  const { from, to } = weekBounds(now)
  const week = weekKey(from)
  const d = await loadWeek(from, to)
  const { data: staff } = await admin.from('profiles').select('id,full_name,role,telegram_chat_id').in('role', ['manager', 'executor']).eq('active', true).is('deleted_at', null).order('full_name')
  const { data: rows } = await admin.from('weekly_reports').select('*').eq('week_start', week)
  const state = new Map((rows || []).map((r) => [r.user_id, r]))
  let sent = 0
  const team = []
  for (const p of staff || []) {
    const report = buildReport({ ...d, people: [p.id], from, to })
    const has = report.done.length + report.notDone.length + report.inProgress.length > 0
    if (has) team.push({ name: p.full_name, stats: report.stats, submitted: !!state.get(p.id)?.submitted_at })
    if (!has || !p.telegram_chat_id || state.get(p.id)?.bot_sent_at) continue
    const text = reportText(report, { name: p.full_name, from, plan: state.get(p.id)?.plan, html: true }) +
      '\n\nПроверьте отчёт. План на следующую неделю можно дописать на сайте, потом нажмите «Отправить руководителю».'
    const r = await tg('sendMessage', { chat_id: p.telegram_chat_id, text: text.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: keyboard(week, site) })
    if (r.ok) {
      sent++
      await admin.from('weekly_reports').upsert({ user_id: p.id, week_start: week, bot_sent_at: new Date().toISOString(), plan: state.get(p.id)?.plan || '' }, { onConflict: 'user_id,week_start' })
    }
  }
  let summaries = 0
  if (team.length) {
    const text = teamSummaryText(team, from) + `\n\n${site}/#report/${week}/team`
    for (const m of (staff || []).filter((x) => x.role === 'manager' && x.telegram_chat_id && !state.get(x.id)?.summary_sent_at)) {
      const r = await tg('sendMessage', { chat_id: m.telegram_chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true })
      if (r.ok) {
        summaries++
        await admin.from('weekly_reports').upsert({ user_id: m.id, week_start: week, summary_sent_at: new Date().toISOString(), plan: state.get(m.id)?.plan || '' }, { onConflict: 'user_id,week_start' })
      }
    }
  }
  return { ok: true, week, sent, summaries }
}
