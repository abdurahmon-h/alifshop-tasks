// Cloudflare Pages Functions: /api/<имя> → тот же код, что был в netlify/functions.
// Секреты (SUPABASE_SERVICE_ROLE_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET) задаются
// в настройках проекта Cloudflare и попадают в process.env благодаря флагу nodejs_compat.
import adminUsers from '../../netlify/functions/admin-users.mjs'
import notify from '../../netlify/functions/notify.mjs'
import telegram from '../../netlify/functions/telegram.mjs'
import telegramSetup from '../../netlify/functions/telegram-setup.mjs'
import weeklyReport from '../../netlify/functions/weekly-report.mjs'
import quests from '../../netlify/functions/quests.mjs'
import reminders from '../../netlify/functions/reminders.mjs'
import botPanel from '../../netlify/functions/bot-panel.mjs'
import claude, { claudeAuthorize, claudeRegister, claudeToken, claudeManage } from '../../netlify/functions/claude.mjs'

const HANDLERS = { 'admin-users': adminUsers, notify, telegram, 'telegram-setup': telegramSetup, 'weekly-report': weeklyReport, quests, reminders, 'bot-panel': botPanel,
  claude, 'claude-authorize': claudeAuthorize, 'claude-register': claudeRegister, 'claude-token': claudeToken, 'claude-manage': claudeManage }

export async function onRequest({ request, params, env }) {
  // на всякий случай переносим переменные окружения в process.env
  if (globalThis.process?.env) for (const [k, v] of Object.entries(env || {})) if (typeof v === 'string' && !process.env[k]) process.env[k] = v
  const handler = HANDLERS[params.fn]
  if (!handler) return new Response(JSON.stringify({ error: 'Нет такой функции' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  return handler(request, { ai: env?.AI }) // ai — расшифровка голосовых в боте
}
