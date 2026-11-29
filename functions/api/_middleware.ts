import { type Ctx, configured, hasSession, json } from './_auth'

const OPEN = new Set(['/api/login', '/api/logout', '/api/session'])

/** Semua /api/* butuh login, kecuali login/logout/session. Respons tidak pernah di-cache. */
export async function onRequest(context: Ctx) {
  const path = new URL(context.request.url).pathname.replace(/\/$/, '')
  if (!OPEN.has(path)) {
    if (!configured(context.env)) return json({ error: 'not_configured' }, 503)
    if (!(await hasSession(context.request, context.env))) return json({ error: 'login_required' }, 401)
  }
  const response = await context.next()
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'no-store')
  headers.set('X-Robots-Tag', 'noindex')
  return new Response(response.body, { status: response.status, headers })
}
