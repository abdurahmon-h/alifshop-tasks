import { admin } from './shared.mjs'

// Заявки бота «Создать карточки» сразу становятся задачами «Добавление товаров» на доске, ответственный — Content AI
// (товары заводит агент). Статус задачи идёт за статусом заявки. Вызывается при каждом чтении панели.

const ADD_TYPE = /карточ/i
const STATUS = { 'Новая': 'new', 'Черновик': 'new', 'В работе': 'in_progress', 'Готово': 'done', 'Закрыта': 'not_done' }
const ACTIVE = ['Новая', 'Черновик', 'В работе']

let cache = { at: 0, typeId: null, aiId: null }
async function refs() {
  if (Date.now() - cache.at < 10 * 60e3 && cache.typeId && cache.aiId) return cache
  const [{ data: type }, { data: ai }] = await Promise.all([
    admin.from('task_types').select('id').eq('name', 'Добавление товаров').maybeSingle(),
    admin.from('profiles').select('id').ilike('full_name', 'Content AI').eq('active', true).is('deleted_at', null).limit(1).maybeSingle(),
  ])
  cache = { at: Date.now(), typeId: type?.id || null, aiId: ai?.id || null }
  return cache
}

const clip = (s, n) => (s ? String(s).slice(0, n) : '')

export async function syncTasks(tasks) {
  const list = (Array.isArray(tasks) ? tasks : []).filter((t) => t && t.no && ADD_TYPE.test(t.type || ''))
  if (!list.length) return {}
  const nos = list.map((t) => String(t.no))
  const { data: links } = await admin.from('bot_task_links').select('bot_no, task_id, bot_status').in('bot_no', nos)
  const byNo = new Map((links || []).map((l) => [l.bot_no, l]))
  const { typeId, aiId } = await refs()

  for (const t of list) {
    const no = String(t.no)
    const link = byNo.get(no)
    const status = STATUS[t.status]
    if (!link) {
      // новые — только живые заявки, старые завершённые в аналитику задним числом не добавляем
      if (!ACTIVE.includes(t.status) || !aiId) continue
      // сначала «занимаем» номер: несколько вкладок читают панель одновременно, задача должна появиться одна
      const { data: claimed } = await admin.from('bot_task_links').upsert({ bot_no: no, bot_status: t.status }, { onConflict: 'bot_no', ignoreDuplicates: true }).select('bot_no')
      if (!claimed?.length) continue
      const description = [clip(t.description, 3000), t.result ? `Заметка обработки: ${clip(t.result, 1000)}` : '', /^https:\/\//.test(t.folder || '') ? `Материалы: ${t.folder}` : '', `Заявка № ${no} из бота заявок`].filter(Boolean).join('\n\n')
      const { data: task, error } = await admin.from('tasks').insert({
        title: clip(`Заявка № ${no}${t.partner ? ` — ${t.partner}` : ''}: ${t.description || 'создать карточки'}`, 160),
        type_id: typeId, partner: clip(t.partner, 120) || null, description,
        models_count: Number.isFinite(Number(t.materials)) ? Number(t.materials) : null,
        status: status || 'new', in_queue: false, assigned_at: new Date().toISOString(),
      }).select('id').single()
      if (error) { console.error('bot sync insert', no, error.message); await admin.from('bot_task_links').delete().eq('bot_no', no).is('task_id', null); continue }
      await admin.from('task_assignees').insert({ task_id: task.id, user_id: aiId })
      await admin.from('bot_task_links').update({ task_id: task.id }).eq('bot_no', no)
      byNo.set(no, { bot_no: no, task_id: task.id, bot_status: t.status })
    } else if (link.task_id && link.bot_status !== t.status && status) {
      const patch = { status }
      if (status === 'not_done') patch.reason = 'Заявка закрыта в боте заявок'
      const { error } = await admin.from('tasks').update(patch).eq('id', link.task_id)
      if (error) console.error('bot sync status', no, error.message)
      else await admin.from('bot_task_links').update({ bot_status: t.status }).eq('bot_no', no)
    }
  }
  return Object.fromEntries([...byNo.values()].filter((l) => l.task_id).map((l) => [l.bot_no, l.task_id]))
}

export async function logAction(me, op, target, details) {
  const { error } = await admin.from('bot_log').insert({ user_id: me.id, op, target: target ? String(target).slice(0, 200) : null, details: details || null })
  if (error) console.error('bot_log', error.message)
}
