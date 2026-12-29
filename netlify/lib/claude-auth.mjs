import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { admin } from './shared.mjs'

// Доступ Claude к задачам: OAuth 2.1 с PKCE. Таблиц не заводим: коды и токены подписаны,
// а отметка о подключении лежит в app_metadata пользователя (менять её может только сервер).
// Отключили в «Профиле» или подключили заново → меняется key → все прежние токены не действуют.
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback' // только Claude, других приложений не пускаем
const CODE_SEC = 300, ACCESS_SEC = 3600, REFRESH_SEC = 60 * 864e2

const signKey = () => createHash('sha256').update('claude-connector:' + process.env.SUPABASE_SERVICE_ROLE_KEY).digest()
const mac = (s) => createHmac('sha256', signKey()).update(s).digest('base64url')
export function sign(kind, data, sec) {
  const body = Buffer.from(JSON.stringify({ ...data, kind, exp: Math.floor(Date.now() / 1000) + sec })).toString('base64url')
  return `${body}.${mac(body)}`
}
export function verify(kind, token) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null
  const [body, sig, rest] = String(token || '').split('.')
  if (!body || !sig || rest !== undefined) return null
  const a = Buffer.from(sig), b = Buffer.from(mac(body))
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const d = JSON.parse(Buffer.from(body, 'base64url').toString())
    return d.kind === kind && d.exp > Date.now() / 1000 ? d : null
  } catch { return null }
}

export const mcpUrl = (site) => `${site}/api/claude`
export const resourceInfo = (site) => ({ resource: mcpUrl(site), authorization_servers: [site], bearer_methods_supported: ['header'], scopes_supported: ['tasks'], resource_name: 'shop.tasks' })
export const authServerInfo = (site) => ({
  issuer: site, authorization_endpoint: `${site}/api/claude-authorize`, token_endpoint: `${site}/api/claude-token`, registration_endpoint: `${site}/api/claude-register`,
  response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'], client_id_metadata_document_supported: true, scopes_supported: ['tasks', 'offline_access'],
})

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const page = (text) => new Response(text, { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
const random = () => randomBytes(16).toString('hex')

async function link(userId) {
  const { data, error } = await admin.auth.admin.getUserById(userId)
  if (error) throw error
  return data.user?.app_metadata?.claude || null
}
async function saveLink(userId, claude) {
  const { error } = await admin.auth.admin.updateUserById(userId, { app_metadata: { claude } })
  if (error) throw error
}
// Подключать может руководитель. Проверяем при каждом запросе: сменили роль или отключили — доступа нет.
async function owner(userId, key) {
  const [mark, { data: me, error }] = await Promise.all([link(userId), admin.from('profiles').select('id,full_name,email,role').eq('id', userId).eq('active', true).is('deleted_at', null).maybeSingle()])
  if (error) throw error
  return mark?.key && mark.key === key && me?.role === 'manager' ? { me, mark } : null
}

// Claude регистрируется сам; клиент у нас один, поэтому запоминать нечего
export async function register(req) {
  const b = await req.json().catch(() => ({}))
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : []
  if (!uris.length || uris.some((u) => u !== REDIRECT)) return reply({ error: 'invalid_redirect_uri' }, 400)
  return reply({ client_id: 'claude', client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }, 201)
}

// Claude открывает этот адрес в браузере → проверяем запрос и показываем на сайте страницу «Разрешить»
export function authorize(req) {
  const u = new URL(req.url), q = (k) => u.searchParams.get(k) || ''
  if (q('redirect_uri') !== REDIRECT) return page('Неизвестный адрес возврата. Подключать можно только Claude.')
  if (q('response_type') !== 'code' || q('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(q('code_challenge')) || !q('client_id')) return page('Неверный запрос на подключение. Начните заново из Claude.')
  if (q('resource') && q('resource').replace(/\/$/, '') !== mcpUrl(u.origin)) return page('Запрос относится к другому адресу. Начните заново из Claude.')
  const ask = sign('ask', { site: u.origin, client: q('client_id').slice(0, 500), ch: q('code_challenge'), state: q('state').slice(0, 4000) }, 900)
  return new Response(null, { status: 302, headers: { Location: `${u.origin}/?claude=${ask}`, 'Cache-Control': 'no-store' } })
}

// Кнопки на сайте: разрешить, отказать, отключить, узнать состояние
export async function manage(me, body, site) {
  if (me.role !== 'manager') return reply({ error: 'Подключить Claude может только руководитель' }, 403)
  if (body.action === 'status') return reply({ on: !!(await link(me.id))?.key })
  if (body.action === 'off') { await saveLink(me.id, null); return reply({ on: false }) }
  if (!['allow', 'deny'].includes(body.action)) return reply({ error: 'Неизвестное действие' }, 400)
  const ask = verify('ask', body.ask)
  if (!ask || ask.site !== site) return reply({ error: 'Запрос устарел. Начните подключение в Claude заново.' }, 400)
  const back = new URL(REDIRECT)
  if (ask.state) back.searchParams.set('state', ask.state)
  back.searchParams.set('iss', site)
  if (body.action === 'deny') back.searchParams.set('error', 'access_denied')
  else {
    const mark = { key: random(), code: random() }
    await saveLink(me.id, mark)
    back.searchParams.set('code', sign('code', { uid: me.id, ...mark, site, client: ask.client, ch: ask.ch }, CODE_SEC))
  }
  return reply({ url: back.href })
}

const tokens = (d) => {
  const base = { uid: d.uid, key: d.key, site: d.site, client: d.client }
  return reply({ access_token: sign('access', base, ACCESS_SEC), token_type: 'Bearer', expires_in: ACCESS_SEC, refresh_token: sign('refresh', base, REFRESH_SEC), scope: 'tasks' })
}
export async function token(req) {
  const f = new URLSearchParams(await req.text()), site = new URL(req.url).origin
  const no = () => reply({ error: 'invalid_grant' }, 400)
  const type = f.get('grant_type')
  if (type === 'authorization_code') {
    const d = verify('code', f.get('code'))
    if (!d || d.site !== site || f.get('client_id') !== d.client || f.get('redirect_uri') !== REDIRECT) return no()
    if (createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== d.ch) return no()
    const o = await owner(d.uid, d.key)
    if (!o || o.mark.code !== d.code) return no()
    await saveLink(d.uid, { key: d.key }) // код одноразовый
    return tokens(d)
  }
  if (type === 'refresh_token') {
    const d = verify('refresh', f.get('refresh_token'))
    if (!d || d.site !== site || (f.get('client_id') && f.get('client_id') !== d.client) || !(await owner(d.uid, d.key))) return no()
    return tokens(d)
  }
  return reply({ error: 'unsupported_grant_type' }, 400)
}

// Кто пришёл с запросом от Claude; null — нужен вход
export async function connectedUser(req) {
  const d = verify('access', (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''))
  if (!d || d.site !== new URL(req.url).origin) return null
  return (await owner(d.uid, d.key))?.me || null
}
export const needLogin = (site) => new Response(JSON.stringify({ error: 'invalid_token' }), {
  status: 401, headers: { 'Content-Type': 'application/json', 'WWW-Authenticate': `Bearer resource_metadata="${site}/.well-known/oauth-protected-resource/api/claude", scope="tasks"` },
})
