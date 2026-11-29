import { clearCookie, json } from './_auth'

export async function onRequestPost() {
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie() })
}
