import { createMcpHandler } from '@modelcontextprotocol/server'
import { json, currentProfile, safe } from '../lib/shared.mjs'
import { authorize, connectedUser, manage, needLogin, register, token } from '../lib/claude-auth.mjs'
import { buildServer } from '../lib/claude-tools.mjs'

// Подключение Claude к задачам (MCP). Адрес для Claude: <сайт>/api/claude
const mcp = createMcpHandler(({ authInfo }) => buildServer(authInfo.extra.me, authInfo.extra.site))

export default safe(async (req) => {
  const site = new URL(req.url).origin
  const me = await connectedUser(req)
  if (!me) return needLogin(site)
  return mcp.fetch(req, { authInfo: { token: '', clientId: 'claude', scopes: ['tasks'], extra: { me, site } } })
})

const post = (fn) => safe(async (req) => (req.method === 'POST' ? fn(req) : json({ error: 'POST only' }, 405)))
export const claudeAuthorize = safe(async (req) => authorize(req))
export const claudeRegister = post(register)
export const claudeToken = post(token)
export const claudeManage = post(async (req) => {
  const me = await currentProfile(req)
  return me ? manage(me, await req.json().catch(() => ({})), new URL(req.url).origin) : json({ error: 'Нужен вход' }, 401)
})
