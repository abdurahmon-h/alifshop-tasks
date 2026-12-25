import { supabase, notify } from '../supabase.js'

// Задача коллеге как запрос: получатель принимает или отклоняет её на сайте или в боте.
// Правила проверяет база (миграция 016), здесь только вызовы и уведомления в Telegram.
const rpc = async (name, args) => {
  const { error } = await supabase.rpc(name, args)
  if (error) throw error
}
export async function sendRequest(taskId, to) {
  await rpc('send_task_request', { p_task: taskId, p_to: to })
  notify('request', taskId)
}
export const cancelRequest = (taskId) => rpc('cancel_task_request', { p_task: taskId })
export async function answerRequest(taskId, accept, comment) {
  await rpc('answer_task_request', { p_task: taskId, p_accept: accept, p_comment: comment || null })
  notify('request-answer', taskId)
}
