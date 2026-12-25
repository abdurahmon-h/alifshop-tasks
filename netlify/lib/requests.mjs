import { admin, tg, esc } from './shared.mjs'

// Причины отказа в боте: в кнопке хранится только номер
export const DECLINE_REASONS = ['Не успею', 'Не моя задача', 'Не хватает деталей']

export const askKeyboard = (taskId) => ({ inline_keyboard: [[{ text: '✅ Принять', callback_data: `tr:a:${taskId}` }, { text: '❌ Отклонить', callback_data: `tr:d:${taskId}` }]] })
const whyKeyboard = (taskId) => ({
  inline_keyboard: [
    ...DECLINE_REASONS.map((r, i) => [{ text: r, callback_data: `tr:n:${taskId}:${i}` }]),
    [{ text: 'Без причины', callback_data: `tr:n:${taskId}:-` }, { text: '← Назад', callback_data: `tr:b:${taskId}` }],
  ],
})
const doneKeyboard = (text) => ({ inline_keyboard: [[{ text, callback_data: 'noop' }]] })

// Ответ получателя → сообщение тому, кто отправил задачу
export async function tellSender(taskId, who, site) {
  const { data: t } = await admin.from('tasks').select('id,title,request_by,request_to,request_state,request_comment,task_assignees(user_id)').eq('id', taskId).maybeSingle()
  if (!t?.request_by || t.request_to !== who.id) return false
  const accepted = !t.request_state && t.task_assignees.some((a) => a.user_id === who.id)
  if (!accepted && t.request_state !== 'declined') return false
  const { data: p } = await admin.from('profiles').select('telegram_chat_id').eq('id', t.request_by).eq('active', true).maybeSingle()
  if (!p?.telegram_chat_id) return false
  const text = `${accepted ? '✅' : '❌'} ${esc(who.full_name)} ${accepted ? 'принял(а)' : 'отклонил(а)'} вашу задачу\n<b>№${t.id} ${esc(t.title)}</b>${!accepted && t.request_comment ? `\nПричина: ${esc(t.request_comment)}` : ''}\n${site}/#task/${t.id}`
  const r = await tg('sendMessage', { chat_id: p.telegram_chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true })
  return r.ok
}

// Кнопки под запросом: tr:a — принять, tr:d — спросить причину, tr:n — отклонить, tr:b — назад
export async function onRequestButton(cb, site) {
  const [, act, rawId, why] = cb.data.split(':')
  const taskId = Number(rawId)
  const say = (text, alert) => tg('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text, show_alert: !!alert } : {}) })
  const keyboard = (reply_markup) => cb.message && tg('editMessageReplyMarkup', { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup })
  if (!Number.isSafeInteger(taskId) || taskId <= 0 || !['a', 'd', 'n', 'b'].includes(act)) return say()
  if (act === 'd' || act === 'b') {
    await say()
    return keyboard(act === 'd' ? whyKeyboard(taskId) : askKeyboard(taskId))
  }
  const { data: me } = await admin.from('profiles').select('id,full_name').eq('telegram_chat_id', cb.message?.chat?.id ?? cb.from.id).eq('active', true).maybeSingle()
  if (!me) return say('Этот чат не привязан к сотруднику', true)
  const accept = act === 'a'
  const { error } = await admin.rpc('answer_task_request_as', { p_user: me.id, p_task: taskId, p_accept: accept, p_comment: DECLINE_REASONS[why] || null })
  if (error) {
    // P0001 — понятный текст из базы (уже ответили, запрос отозван); остальное — сбой, кнопки оставляем
    if (error.code !== 'P0001') {
      console.error('tr:', error.message)
      return say('Не получилось, попробуйте ещё раз', true)
    }
    await say(error.message, true)
    return keyboard(doneKeyboard(error.message))
  }
  await say(accept ? 'Задача ваша' : 'Задача отклонена')
  await keyboard(doneKeyboard(accept ? '✅ Вы приняли задачу' : '❌ Вы отклонили задачу'))
  await tellSender(taskId, me, site)
}
