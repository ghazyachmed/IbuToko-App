import { type Ctx, configured, json, passwordOk, sessionCookie } from './_auth'

export async function onRequestPost({ request, env }: Ctx) {
  if (!configured(env)) return json({ error: 'not_configured' }, 503)
  if (request.headers.get('Origin') && new URL(request.url).origin !== request.headers.get('Origin'))
    return json({ error: 'bad_origin' }, 403)
  let password = ''
  try {
    const body = (await request.json()) as { password?: unknown }
    password = typeof body.password === 'string' ? body.password.slice(0, 200) : ''
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  if (!(await passwordOk(env, password))) {
    await new Promise((resolve) => setTimeout(resolve, 800)) // perlambat tebak-tebakan
    return json({ error: 'wrong_password' }, 401)
  }
  return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(env) })
}
