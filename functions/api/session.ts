import { type Ctx, configured, hasSession, json } from './_auth'

export async function onRequestGet({ request, env }: Ctx) {
  return json({ configured: configured(env), loggedIn: await hasSession(request, env) })
}
