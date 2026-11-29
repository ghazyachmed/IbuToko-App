import { json } from './http'

export { json }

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
  /** Kunci link masuk sekali ketuk (/api/enter?k=…), tanpa sandi. */
  ACCESS_KEY?: string
  /** Kunci agen PC kasir: hanya boleh mengunggah ke sync_inbox. */
  SYNC_KEY?: string
  SESSION_SECRET?: string
}

const COOKIE = 'ts_session'
const MAX_AGE = 60 * 60 * 24 * 30 // 30 hari (masuk dengan sandi)
export const LINK_MAX_AGE = 60 * 60 * 24 * 365 // 1 tahun (masuk dengan link)
const enc = new TextEncoder()

export const passwordSet = (env: Env) => Boolean(env.APP_PASSWORD && env.APP_PASSWORD.length >= 8)
export const linkSet = (env: Env) => Boolean(env.ACCESS_KEY && env.ACCESS_KEY.length >= 32)
export const configured = (env: Env) =>
  Boolean(env.SESSION_SECRET && env.SESSION_SECRET.length >= 32 && (passwordSet(env) || linkSet(env)))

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

/** Sidik jari kunci yang berlaku: ganti sandi/link → semua sesi lama batal. */
async function keyId(env: Env) {
  return (await hmac(env.SESSION_SECRET!, `kid:${env.APP_PASSWORD ?? ''}|${env.ACCESS_KEY ?? ''}`)).slice(0, 12)
}

export async function sessionCookie(env: Env, maxAge = MAX_AGE) {
  const exp = Date.now() + maxAge * 1000
  const body = `v2.${exp}.${await keyId(env)}`
  const value = `${body}.${await hmac(env.SESSION_SECRET!, body)}`
  // SameSite=Lax agar link dari WA (navigasi dari luar) tetap membawa cookie.
  return `${COOKIE}=${value}; Path=/api; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`
}

/** Cocokkan kunci link secara aman (lewat HMAC, waktu tetap). */
export async function accessKeyOk(env: Env, key: string) {
  if (!linkSet(env) || !key) return false
  const [a, b] = await Promise.all([hmac(env.SESSION_SECRET!, `ak:${key}`), hmac(env.SESSION_SECRET!, `ak:${env.ACCESS_KEY!}`)])
  return sameText(a, b)
}

export const clearCookie = () => `${COOKIE}=; Path=/api; Max-Age=0; HttpOnly; Secure; SameSite=Lax`

export async function hasSession(request: Request, env: Env) {
  if (!configured(env)) return false
  const raw = request.headers.get('Cookie') ?? ''
  const value = raw
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1)
  if (!value) return false
  const [version, exp, kid, sig] = value.split('.')
  if (version !== 'v2' || !exp || !kid || !sig || Number(exp) < Date.now()) return false
  if (!sameText(kid, await keyId(env))) return false
  return sameText(sig, await hmac(env.SESSION_SECRET!, `v2.${exp}.${kid}`))
}

export const syncKeySet = (env: Env) => Boolean(env.SYNC_KEY && env.SYNC_KEY.length >= 32)

async function sha256Hex(text: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)))
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Cocokkan "Authorization: Bearer <SYNC_KEY>" lewat hash (waktu tetap). */
export async function syncKeyOk(request: Request, env: Env) {
  if (!syncKeySet(env)) return false
  const header = request.headers.get('Authorization') ?? ''
  const given = header.startsWith('Bearer ') ? header.slice(7).trim().slice(0, 200) : ''
  if (!given) return false
  const [a, b] = await Promise.all([sha256Hex(`sync:${given}`), sha256Hex(`sync:${env.SYNC_KEY!}`)])
  return sameText(a, b)
}
