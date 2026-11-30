/**
 * Tabel rute API. Setiap rute menyatakan perlindungannya (publik / butuh login);
 * pemeriksaan dijalankan berurutan seperti rantai: batas laju → siap? → sesi →
 * asal permintaan → handler. Menambah rute = menambah satu baris.
 */
import { askAi } from './ai'
import { getChat, saveChat } from './chat'
import {
  accessKeyOk,
  clearCookie,
  configured,
  type Env,
  hasSession,
  LINK_MAX_AGE,
  passwordOk,
  passwordSet,
  sessionCookie,
  syncKeyOk,
  syncKeySet,
} from './auth'
import { buildDataText, buildRecordsText, TtlCache } from './data'
import { json, rawJson, readJson, sameOrigin, slowDown } from './http'
import { MAX_BODY_BYTES, overBudget, quotaReached, rateLimited, tooMany } from './limits'
import { KIND_GROUP, validateRecord } from './records'
import { type AppRepo, D1Repo } from './repo'

export type Ctx = { request: Request; env: Env; repo: AppRepo; url: URL }
type Handler = (ctx: Ctx) => Promise<Response>
type Route = { method: 'GET' | 'POST'; path: string; access: 'public' | 'login' | 'owner' | 'sync'; handler: Handler }

const dataCache = new TtlCache<string>(5 * 60 * 1000)
const RECORD_LIMIT = 5_000

/* ---------- handler ---------- */

const session: Handler = async ({ request, env }) =>
  json({ configured: configured(env), password: passwordSet(env), loggedIn: await hasSession(request, env) })

const health: Handler = async ({ repo, url }) => {
  const db = url.searchParams.get('deep') === '1' ? await repo.ping() : undefined
  return json({ ok: db !== false, db, time: new Date().toISOString() }, db === false ? 503 : 200)
}

/** Link sekali ketuk dari WA: benar → cookie 1 tahun → Pilih Toko. */
const enterByLink: Handler = async ({ request, env, url }) => {
  // Berhasil → ?masuk=1 agar app langsung memuat data asli (lihat main.tsx).
  const redirect = (cookie?: string) =>
    new Response(null, {
      status: 302,
      headers: { Location: new URL(cookie ? '/pilih-toko?masuk=1' : '/pilih-toko', url).toString(), ...(cookie ? { 'Set-Cookie': cookie } : {}) },
    })
  if (!configured(env)) return redirect()
  if (await overBudget(env, 'login')) return quotaReached()
  if (!(await accessKeyOk(env, (url.searchParams.get('k') ?? '').slice(0, 200)))) {
    await slowDown()
    return redirect()
  }
  return redirect(await sessionCookie(env, LINK_MAX_AGE))
}

/** Link ditempel di app (app Layar Utama iPhone punya cookie sendiri). */
const enterByKey: Handler = async ({ request, env }) => {
  if (await overBudget(env, 'login')) return quotaReached()
  const body = await readJson<{ key?: unknown }>(request, 1_000)
  if (!body) return json({ error: 'bad_request' }, 400)
  const key = typeof body.key === 'string' ? body.key.trim().slice(0, 200) : ''
  if (!(await accessKeyOk(env, key))) {
    await slowDown()
    return json({ error: 'wrong_key' }, 401)
  }
  return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(env, LINK_MAX_AGE) })
}

const login: Handler = async ({ request, env }) => {
  if (!passwordSet(env)) return json({ error: 'not_configured' }, 503)
  if (await overBudget(env, 'login')) return quotaReached()
  const body = await readJson<{ password?: unknown }>(request, 1_000)
  if (!body) return json({ error: 'bad_request' }, 400)
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : ''
  if (!(await passwordOk(env, password))) {
    await slowDown()
    return json({ error: 'wrong_password' }, 401)
  }
  return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(env) })
}

const logout: Handler = async () => json({ ok: true }, 200, { 'Set-Cookie': clearCookie() })

const data: Handler = async ({ env, repo }) => {
  const cached = dataCache.get()
  if (cached) return rawJson(cached)
  if (await overBudget(env, 'data')) return quotaReached()
  const text = buildDataText(await repo.acosysTables())
  if (!text) return json({ error: 'empty' }, 404)
  dataCache.set(text)
  return rawJson(text)
}

const listRecords: Handler = async ({ env, repo }) => {
  if (await overBudget(env, 'records_read')) return quotaReached()
  const rows = await repo.listRecords(RECORD_LIMIT)
  return rawJson(buildRecordsText(rows.map((row) => ({ group: KIND_GROUP[row.kind], payload_json: row.payload_json }))))
}

const saveRecord: Handler = async ({ request, env, repo }) => {
  const body = await readJson<{ kind?: unknown; record?: unknown }>(request, MAX_BODY_BYTES)
  if (!body) return json({ error: 'bad_request' }, 400)
  if (await overBudget(env, 'records_write')) return quotaReached()
  const result = await validateRecord(body.kind, body.record, repo)
  if (!result.ok) return json({ error: 'invalid', message: result.message }, 422)
  await repo.insertRecord(result.record)
  return json({ ok: true, record: result.record.payload }, 201)
}

const ask: Handler = async ({ request, env }) => askAi(request, env)

const chatLoad: Handler = async ({ url, env, repo }) => getChat(url, env, repo)
const chatSave: Handler = async ({ request, env, repo }) => saveChat(request, env, repo)

/* ---------- sinkron otomatis: agen PC kasir → sync_inbox ---------- */

const MAX_PART_BODY = 1_000_000
const MAX_PART_DATA = 900_000
const BATCH_ID = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/
const SHA256 = /^[a-f0-9]{64}$/
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const SYNC_BRANCHES = new Set(['Gading', 'Palur'])

/** Simpan satu potongan apa adanya (tanpa diolah → hemat CPU). Diolah GitHub Actions. */
const syncUpload: Handler = async ({ request, env, repo }) => {
  const raw = await request.text()
  if (raw.length > MAX_PART_BODY) return json({ error: 'too_large' }, 413)
  let body: Record<string, unknown>
  try {
    body = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  const { batch, branch, part, parts, sha256, data } = body
  const valid =
    typeof batch === 'string' && BATCH_ID.test(batch) &&
    typeof branch === 'string' && SYNC_BRANCHES.has(branch) &&
    Number.isInteger(parts) && (parts as number) >= 1 && (parts as number) <= 64 &&
    Number.isInteger(part) && (part as number) >= 0 && (part as number) < (parts as number) &&
    typeof sha256 === 'string' && SHA256.test(sha256) &&
    typeof data === 'string' && data.length > 0 && data.length <= MAX_PART_DATA && BASE64.test(data)
  if (!valid) return json({ error: 'invalid' }, 422)
  if (await overBudget(env, 'sync')) return quotaReached()
  await repo.saveInboxPart({ batch: batch as string, branch: branch as string, part: part as number, parts: parts as number, sha256: sha256 as string, data: data as string })
  return json({ ok: true, batch, part }, 201)
}

/* ---------- tabel rute ---------- */

export const ROUTES: Route[] = [
  { method: 'GET', path: '/api/health', access: 'public', handler: health },
  { method: 'GET', path: '/api/session', access: 'public', handler: session },
  { method: 'POST', path: '/api/logout', access: 'public', handler: logout },
  { method: 'GET', path: '/api/enter', access: 'owner', handler: enterByLink },
  { method: 'POST', path: '/api/enter', access: 'owner', handler: enterByKey },
  { method: 'POST', path: '/api/login', access: 'owner', handler: login },
  { method: 'GET', path: '/api/data', access: 'login', handler: data },
  { method: 'GET', path: '/api/records', access: 'login', handler: listRecords },
  { method: 'POST', path: '/api/records', access: 'login', handler: saveRecord },
  { method: 'POST', path: '/api/ask', access: 'login', handler: ask },
  { method: 'GET', path: '/api/chat', access: 'login', handler: chatLoad },
  { method: 'POST', path: '/api/chat', access: 'login', handler: chatSave },
  { method: 'POST', path: '/api/sync/upload', access: 'sync', handler: syncUpload },
  // Sama, tapi dari halaman "Kirim Data ACOSYS" (Chrome di Lenovo) dengan sesi pemilik.
  { method: 'POST', path: '/api/sync/owner-upload', access: 'login', handler: syncUpload },
]

/**
 * access: 'public' = tanpa login (batas laju umum);
 *         'owner'  = pintu masuk (batas laju ketat, belum perlu sesi);
 *         'login'  = butuh cookie sesi;
 *         'sync'   = agen PC kasir, butuh Authorization: Bearer SYNC_KEY
 *                    (kunci terpisah; hanya bisa mengunggah, tidak membaca data).
 */
export async function dispatch(request: Request, env: Env, repo: AppRepo = new D1Repo(env.DB)): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname.replace(/\/$/, '')
  const sameP = ROUTES.filter((route) => route.path === path)
  if (!sameP.length) return json({ error: 'not_found' }, 404)
  const route = sameP.find((r) => r.method === request.method)
  if (!route) return json({ error: 'method_not_allowed' }, 405, { Allow: sameP.map((r) => r.method).join(', ') })

  if (await rateLimited(env, request, route.access === 'owner' ? 'login' : 'api')) return tooMany()
  if (route.method === 'POST' && !sameOrigin(request)) return json({ error: 'bad_origin' }, 403)
  if (route.access === 'sync') {
    if (!syncKeySet(env)) return json({ error: 'not_configured' }, 503)
    if (!(await syncKeyOk(request, env))) {
      await slowDown()
      return json({ error: 'unauthorized' }, 401)
    }
    return route.handler({ request, env, repo, url })
  }
  if (route.access !== 'public' && !configured(env))
    return route.path === '/api/enter' && route.method === 'GET' ? route.handler({ request, env, repo, url }) : json({ error: 'not_configured' }, 503)
  if (route.access === 'login' && !(await hasSession(request, env))) return json({ error: 'login_required' }, 401)
  return route.handler({ request, env, repo, url })
}

/** Untuk tes: kosongkan cache data. */
export const resetCaches = () => dataCache.clear()
