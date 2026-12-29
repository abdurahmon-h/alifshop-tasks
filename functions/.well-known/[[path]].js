// По этим адресам Claude узнаёт, где разрешают доступ к задачам (OAuth, RFC 8414 и RFC 9728)
import { authServerInfo, resourceInfo } from '../../netlify/lib/claude-auth.mjs'

export function onRequest({ request, params }) {
  const site = new URL(request.url).origin
  const name = params.path?.[0]
  const info = name === 'oauth-protected-resource' ? resourceInfo(site) : name === 'oauth-authorization-server' ? authServerInfo(site) : null
  return new Response(JSON.stringify(info || { error: 'not_found' }), { status: info ? 200 : 404, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}
