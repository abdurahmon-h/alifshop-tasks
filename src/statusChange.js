import { supabase, notify } from './supabase.js'
import { celebrate } from './celebrate.js'

// Смена статуса задачи с уведомлением при закрытии
export async function changeStatus(task, status, reason, reasonComment) {
  const patch = { status }
  if (status === 'not_done') {
    patch.reason = reason
    patch.reason_comment = reasonComment || null
  } else {
    patch.reason = null
    patch.reason_comment = null
  }
  const { error } = await supabase.from('tasks').update(patch).eq('id', task.id)
  if (error) throw error
  if (status === 'done' && task.status !== 'done') celebrate()
  if ((status === 'done' || status === 'not_done') && task.status !== status) notify('closed', task.id)
}
