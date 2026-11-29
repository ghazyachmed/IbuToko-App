// Login sederhana untuk pemilik toko: satu kata sandi (secret APP_PASSWORD) dan
// cookie sesi bertanda tangan HMAC (secret SESSION_SECRET). Tanpa secret → API
// menolak semua akses data, dan app tetap menampilkan simulasi.

export type D1Result<T> = { results: T[] }
export type D1Stmt = {
  bind(...values: unknown[]): D1Stmt
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>
  run(): Promise<unknown>
}
export type RateLimiter = { limit(options: { key: string }): Promise<{ success: boolean }> }
export type D1 = { prepare(sql: string): D1Stmt; batch(stmts: D1Stmt[]): Promise<D1Result<unknown>[]> }

export interface Env {
  DB: D1
  ASSETS: { fetch(request: Request): Promise<Response> }
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> }
  LOGIN_LIMIT?: RateLimiter
  API_LIMIT?: RateLimiter
  APP_PASSWORD?: string
  SESSION_SECRET?: string
}

const COOKIE = 'ts_session'
const MAX_AGE = 60 * 60 * 24 * 30 // 30 hari
const enc = new TextEncoder()

export const configured = (env: Env) =>
  Boolean(env.APP_PASSWORD && env.APP_PASSWORD.length >= 8 && env.SESSION_SECRET && env.SESSION_SECRET.length >= 32)

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  })
}

async function hmac(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)))
  let text = ''
  for (const byte of sig) text += String.fromCharCode(byte)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** Bandingkan kata sandi lewat HMAC agar waktu perbandingan tidak bocorkan isi. */
export async function passwordOk(env: Env, password: string) {
  const [a, b] = await Promise.all([hmac(env.SESSION_SECRET!, `pw:${password}`), hmac(env.SESSION_SECRET!, `pw:${env.APP_PASSWORD!}`)])
  return sameText(a, b)
}

export async function sessionCookie(env: Env) {
  const exp = Date.now() + MAX_AGE * 1000
  const body = `v1.${exp}`
  const value = `${body}.${await hmac(env.SESSION_SECRET!, body)}`
  return `${COOKIE}=${value}; Path=/api; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Strict`
}

export const clearCookie = () => `${COOKIE}=; Path=/api; Max-Age=0; HttpOnly; Secure; SameSite=Strict`

export async function hasSession(request: Request, env: Env) {
  if (!configured(env)) return false
  const raw = request.headers.get('Cookie') ?? ''
  const value = raw
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1)
  if (!value) return false
  const [version, exp, sig] = value.split('.')
  if (version !== 'v1' || !exp || !sig || Number(exp) < Date.now()) return false
  return sameText(sig, await hmac(env.SESSION_SECRET!, `v1.${exp}`))
}
