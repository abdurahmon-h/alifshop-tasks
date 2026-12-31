import { admin, json, tg, webhookSecret, safe } from '../lib/shared.mjs'
import { onRequestButton } from '../lib/requests.mjs'
import { submitReport } from './weekly-report.mjs'
import { onBotQuestionButton } from '../lib/botpanel.mjs'
import { linkedPerson, menuKeyboard, onMyButton, onMyMessage } from '../lib/my-tasks.mjs'

// Вебхук бота: сотрудник жмёт ссылку из профиля → /start <код> → чат привязывается
export default safe(async (req, ctx) => {
  if (req.headers.get('x-telegram-bot-api-secret-token') !== webhookSecret() || !process.env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: 'forbidden' }, 403)
  const update = await req.json().catch(() => ({}))
  // Кнопка «Отправить руководителю» под пятничным отчётом
  const cb = update.callback_query
  if (cb?.data?.startsWith('wr:')) {
    const week = cb.data.slice(3)
    const { data: me } = await admin.from('profiles').select('*').eq('telegram_chat_id', cb.message?.chat?.id ?? cb.from.id).eq('active', true).maybeSingle()
    if (!me) {
      await tg('answerCallbackQuery', { callback_query_id: cb.id, text: 'Этот чат не привязан к сотруднику', show_alert: true })
      return json({ ok: true })
    }
    const r = await submitReport(me, week, new URL(req.url).origin)
    await tg('answerCallbackQuery', { callback_query_id: cb.id, text: r.sent ? 'Отчёт отправлен руководителю' : 'Отчёт сохранён. У руководителя не подключён Telegram, он увидит его на сайте.', show_alert: !r.sent })
    if (cb.message) await tg('editMessageReplyMarkup', { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [[{ text: '✅ Отправлено руководителю', callback_data: 'noop' }]] } })
    return json({ ok: true })
  }
  // «Принять» / «Отклонить» под запросом на задачу
  if (cb?.data?.startsWith('tr:')) {
    await onRequestButton(cb, new URL(req.url).origin)
    return json({ ok: true })
  }
  // Вариант ответа под вопросом бота заявок
  if (cb?.data?.startsWith('bq:')) {
    await onBotQuestionButton(cb)
    return json({ ok: true })
  }
  // «Мои задачи»: взять, завершить, создать
  if (cb?.data?.startsWith('my:')) {
    await onMyButton(cb, new URL(req.url).origin)
    return json({ ok: true })
  }
  if (cb) {
    await tg('answerCallbackQuery', { callback_query_id: cb.id })
    return json({ ok: true })
  }
  const msg = update.message
  if (!msg?.text && !msg?.voice && !msg?.audio) return json({ ok: true })
  const chatId = msg.chat.id
  let [cmd, code] = (msg.text || '').trim().split(/\s+/)
  // код из «Профиля», присланный просто сообщением — как /start <код>
  if (/^[0-9a-f]{16}$/i.test(cmd) && !code) { code = cmd.toLowerCase(); cmd = '/start' }

  if (cmd === '/start' && code) {
    const { data: profile } = await admin.from('profiles').select('id,full_name,skins').eq('tg_link_code', code).maybeSingle()
    if (!profile) {
      await tg('sendMessage', { chat_id: chatId, text: 'Ссылка устарела. Откройте «Профиль» на сайте и нажмите «Подключить Telegram» ещё раз.' })
      return json({ ok: true })
    }
    // Общий рабочий Telegram (например, Content AI) к сотрудникам не привязываем
    const { data: blocked } = await admin.from('telegram_blocked').select('note').eq('chat_id', chatId).maybeSingle()
    if (blocked) {
      await tg('sendMessage', { chat_id: chatId, text: `${blocked.note || 'Это общий рабочий Telegram'}, к нему нельзя подключать уведомления сотрудника.\n\n${profile.full_name}, подключите свой личный Telegram: проще всего отсканировать QR-код из «Профиля» камерой телефона.` })
      return json({ ok: true })
    }
    // Один чат — один сотрудник. Если этот Telegram уже привязан к другому — не перехватываем молча:
    // иначе один общий Telegram «кочует» между профилями и уведомления теряются.
    const { data: holder } = await admin.from('profiles').select('id,full_name').eq('telegram_chat_id', chatId).neq('id', profile.id).eq('active', true).maybeSingle()
    if (holder) {
      await tg('sendMessage', { chat_id: chatId, text: `Этот Telegram уже подключён к профилю ${holder.full_name}. Один Telegram — один сотрудник.\n\n${profile.full_name}, откройте ссылку из «Профиля» со своего Telegram. Если это ваш аккаунт и привязку нужно перенести — сначала отправьте здесь /stop.` })
      return json({ ok: true })
    }
    // код после привязки меняем
    await admin.from('profiles').update({ telegram_chat_id: null }).eq('telegram_chat_id', chatId)
    await admin.from('profiles').update({ telegram_chat_id: chatId, tg_link_code: crypto.randomUUID().replace(/-/g, '').slice(0, 16) }).eq('id', profile.id)
    await tg('sendMessage', { chat_id: chatId, text: `Готово, ${profile.full_name}! Сюда будут приходить уведомления о задачах.${(profile.skins || []).includes('space') ? '' : '\n\nЗадание выполнено: открыты 4 темы оформления — «Космос», «Океан», «Горы» и «Северное сияние». Выберите тему в «Профиле» на сайте.'}\n\nКнопки внизу показывают только ваши задачи. Чтобы создать новую, пришлите текст или голосовое.`, reply_markup: menuKeyboard })
  } else if (cmd === '/stop') {
    await admin.from('profiles').update({ telegram_chat_id: null }).eq('telegram_chat_id', chatId)
    await tg('sendMessage', { chat_id: chatId, text: 'Уведомления отключены.', reply_markup: { remove_keyboard: true } })
  } else {
    const me = msg.chat.type === 'private' ? await linkedPerson(chatId) : null
    if (me) await onMyMessage(msg, me, new URL(req.url).origin, ctx?.ai)
    else if (msg.text) await tg('sendMessage', { chat_id: chatId, text: 'Это shop.tasks. — бот уведомлений таск-менеджера Alif Shop. Подключение — через «Профиль» на сайте.' })
  }
  return json({ ok: true })
})
