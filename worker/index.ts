/**
 * Worker Toko Santri. File statis (dist/) dilayani Workers Assets (gratis, tidak
 * lewat sini); hanya /api/* yang menjalankan Worker (run_worker_first).
 *
 * - Semua data butuh login pemilik (cookie bertanda tangan, lihat auth.ts).
 * - acosys_* = salinan ACOSYS, read-only dari sini.
 * - app_record = catatan baru dari app (pembayaran, info harga WA, harga jual).
 *   Divalidasi di sini; tidak pernah ditulis ke ACOSYS.
 * - Pembatas Free Tier: limits.ts.
 */
import {
  accessKeyOk,
  clearCookie,
  configured,
  type Env,
  hasSession,
  json,
  LINK_MAX_AGE,
  passwordOk,
  passwordSet,
  sessionCookie,
} from './auth'
import { askAi } from './ai'
import { MAX_BODY_BYTES, overBudget, quotaReached, rateLimited, tooMany } from './limits'

type Row = Record<string, unknown>
const BRANCHES = new Set(['Gading', 'Palur'])
const DATE = /^\d{4}-\d{2}-\d{2}$/

/* ---------- data ACOSYS (dibangun sebagai teks agar hemat CPU) ---------- */

const DATA_CACHE_MS = 5 * 60 * 1000
let dataCache: { text: string; at: number } | null = null

/** Sisipkan potongan JSON mentah dari D1 tanpa parse ulang. */
const withRaw = (object: Row, key: string, raw: unknown) =>
  `${JSON.stringify(object).slice(0, -1)},${JSON.stringify(key)}:${String(raw)}}`

async function dataText(env: Env): Promise<string | 'quota' | 'empty'> {
  if (dataCache && Date.now() - dataCache.at < DATA_CACHE_MS) return dataCache.text
  if (await overBudget(env, 'data')) return 'quota'
  const [snap, products, invoices, payments, income, accounts] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM acosys_snapshot'),
    env.DB.prepare('SELECT detail_json FROM acosys_product ORDER BY name'),
    env.DB.prepare('SELECT * FROM acosys_invoice ORDER BY date DESC'),
    env.DB.prepare('SELECT * FROM acosys_payment ORDER BY date DESC'),
    env.DB.prepare('SELECT * FROM acosys_income ORDER BY date DESC'),
    env.DB.prepare('SELECT * FROM acosys_account'),
  ])
  const snaps = snap.results as Row[]
  if (!snaps.length) return 'empty'
  const meta = {
    source: 'acosys',
    asOf: snaps.map((s) => String(s.as_of)).sort().at(-1),
    exportedAt: snaps.map((s) => String(s.exported_at)).sort().at(-1),
    branches: Object.fromEntries(
      snaps.map((s) => [
        s.branch,
        {
          database: s.source_db,
          asOf: s.as_of,
          since: s.since,
          products: s.products,
          negativeStock: s.negative_stock,
          futureDated: s.future_dated,
        },
      ]),
    ),
  }
  const list = (rows: unknown[], map: (row: Row) => string) => `[${(rows as Row[]).map(map).join(',')}]`
  const text =
    `{"meta":${JSON.stringify(meta)}` +
    `,"products":${list(products.results, (r) => String(r.detail_json))}` +
    `,"invoices":${list(invoices.results, (r) =>
      withRaw(
        {
          id: r.id, branch: r.branch, number: r.number, date: r.date, dueDate: r.due_date,
          supplier: r.supplier, acosysRecorded: true, total: r.total, simulated: false,
        },
        'items',
        r.items_json,
      ),
    )}` +
    `,"payments":${list(payments.results, (r) =>
      JSON.stringify({
        id: r.id, branch: r.branch, invoiceId: r.invoice_id, date: r.date, amount: r.amount, method: r.method,
        proofName: 'Tercatat di ACOSYS', proofUrl: null, acosysRecorded: true, simulated: false,
      }),
    )}` +
    `,"income":${list(income.results, (r) =>
      JSON.stringify({
        id: r.id, branch: r.branch, date: r.date, customer: r.customer, method: r.method, amount: r.amount,
        reference: r.reference, accountId: r.account_id, simulated: false,
      }),
    )}` +
    `,"accounts":${list(accounts.results, (r) =>
      JSON.stringify({ id: r.id, branch: r.branch, name: r.name, openingBalance: r.opening_balance, simulated: false }),
    )}}`
  dataCache = { text, at: Date.now() }
  return text
}

/* ---------- catatan app (cloud) ---------- */

type Kind = 'payment' | 'price' | 'sell_price'
const KIND_KEY: Record<Kind, string> = { payment: 'payments', price: 'prices', sell_price: 'sells' }

async function listRecords(env: Env) {
  if (await overBudget(env, 'records_read')) return quotaReached()
  const { results } = await env.DB.prepare(
    "SELECT kind, payload_json FROM app_record WHERE status = 'confirmed' ORDER BY created_at DESC LIMIT 5000",
  ).all<{ kind: Kind; payload_json: string }>()
  const groups: Record<string, string[]> = { payments: [], prices: [], sells: [] }
  for (const row of results) groups[KIND_KEY[row.kind]]?.push(row.payload_json)
  const body = `{${Object.entries(groups)
    .map(([key, items]) => `${JSON.stringify(key)}:[${items.join(',')}]`)
    .join(',')}}`
  return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8' } })
}

const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max
const money = (value: unknown, min = 0) => typeof value === 'number' && Number.isFinite(value) && value >= min && value < 1e11

/** Validasi ketat; kembalikan payload bersih atau pesan kesalahan. */
async function validRecord(env: Env, kind: Kind, r: Row): Promise<Row | string> {
  if (!text(r.id, 100) || !BRANCHES.has(String(r.branch))) return 'Data tidak lengkap.'
  if (!DATE.test(String(r.date)) || String(r.date) > new Date(Date.now() + 864e5).toISOString().slice(0, 10))
    return 'Tanggal tidak valid.'
  const acosysRecorded = r.acosysRecorded === true
  if (kind === 'payment') {
    if (!text(r.invoiceId, 100) || !money(r.amount, 1) || !text(r.method, 30) || !text(r.proofName, 200))
      return 'Data pembayaran tidak valid.'
    const { results } = await env.DB.prepare('SELECT total FROM acosys_invoice WHERE id = ?1 AND branch = ?2')
      .bind(r.invoiceId, r.branch)
      .all<{ total: number }>()
    if (!results.length) return 'Nota tidak ditemukan.'
    if (Number(r.amount) > results[0].total) return 'Jumlah melebihi nilai nota.'
    return {
      id: r.id, branch: r.branch, invoiceId: r.invoiceId, date: r.date, amount: Math.round(Number(r.amount)),
      method: r.method, proofName: r.proofName, proofUrl: null, acosysRecorded, simulated: false, local: true,
    }
  }
  if (kind === 'price') {
    if (!text(r.productKey, 200) || !text(r.supplier, 100) || !text(r.unit, 30) || !money(r.unitPrice, 1) || !money(r.shipping))
      return 'Data info harga tidak valid.'
    if (r.note !== undefined && typeof r.note !== 'string') return 'Catatan tidak valid.'
    return {
      id: r.id, branch: r.branch, productKey: r.productKey, date: r.date, supplier: r.supplier, unit: r.unit,
      unitPrice: Number(r.unitPrice), shipping: Number(r.shipping), acosysRecorded, note: String(r.note ?? '').slice(0, 300),
    }
  }
  // sell_price: harga jual baru tidak boleh di bawah harga beli terakhir (ACOSYS),
  // kecuali sudah ada info harga yang lebih baru dari app (dicek di app).
  if (!text(r.productKey, 200) || !money(r.sellPrice, 1) || !money(r.previous)) return 'Data harga jual tidak valid.'
  const { results } = await env.DB.prepare('SELECT detail_json FROM acosys_product WHERE branch = ?1 AND key = ?2')
    .bind(r.branch, r.productKey)
    .all<{ detail_json: string }>()
  if (!results.length) return 'Barang tidak ditemukan.'
  const cost = (JSON.parse(results[0].detail_json) as { latestCost?: { date: string; basePrice: number } | null }).latestCost
  if (cost) {
    const newer = await env.DB.prepare(
      "SELECT 1 FROM app_record WHERE kind = 'price' AND branch = ?1 AND json_extract(payload_json, '$.productKey') = ?2 AND json_extract(payload_json, '$.date') >= ?3 LIMIT 1",
    )
      .bind(r.branch, r.productKey, cost.date)
      .all()
    if (!newer.results.length && Number(r.sellPrice) < cost.basePrice) return 'Harga jual di bawah harga beli terakhir.'
  }
  return {
    id: r.id, branch: r.branch, productKey: r.productKey, date: r.date, sellPrice: Number(r.sellPrice),
    previous: Number(r.previous), acosysRecorded,
  }
}

async function saveRecord(request: Request, env: Env) {
  const raw = await request.text()
  if (raw.length > MAX_BODY_BYTES) return json({ error: 'too_large' }, 413)
  let body: { kind?: unknown; record?: unknown }
  try {
    body = JSON.parse(raw)
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  const kind = body.kind as Kind
  if (!(kind in KIND_KEY) || typeof body.record !== 'object' || !body.record) return json({ error: 'bad_request' }, 400)
  if (await overBudget(env, 'records_write')) return quotaReached()
  const result = await validRecord(env, kind, body.record as Row)
  if (typeof result === 'string') return json({ error: 'invalid', message: result }, 422)
  await env.DB.prepare(
    "INSERT OR IGNORE INTO app_record (id, branch, kind, status, payload_json, acosys_recorded, confirmed_at) VALUES (?1, ?2, ?3, 'confirmed', ?4, ?5, datetime('now'))",
  )
    .bind(result.id, result.branch, kind, JSON.stringify(result), result.acosysRecorded ? 1 : 0)
    .run()
  return json({ ok: true, record: result }, 201)
}

/* ---------- login ---------- */

/**
 * Link masuk sekali ketuk: /api/enter?k=<kunci>. Benar → cookie 1 tahun lalu ke
 * Pilih Toko. Salah → kembali ke Pilih Toko tanpa masuk (tetap data simulasi).
 */
async function enter(request: Request, env: Env) {
  const home = new URL('/pilih-toko', request.url).toString()
  const redirect = (cookie?: string) =>
    new Response(null, { status: 302, headers: { Location: home, ...(cookie ? { 'Set-Cookie': cookie } : {}) } })
  if (!configured(env)) return redirect()
  if (await rateLimited(env, request, 'login')) return tooMany()
  if (await overBudget(env, 'login')) return quotaReached()
  const key = new URL(request.url).searchParams.get('k') ?? ''
  if (!(await accessKeyOk(env, key.slice(0, 200)))) {
    await new Promise((resolve) => setTimeout(resolve, 800))
    return redirect()
  }
  return redirect(await sessionCookie(env, LINK_MAX_AGE))
}

/**
 * Sama dengan link, tapi kunci ditempel di app (POST {key}). Perlu untuk app di
 * Layar Utama iPhone yang menyimpan cookie terpisah dari Safari.
 */
async function enterWithKey(request: Request, env: Env) {
  if (!configured(env)) return json({ error: 'not_configured' }, 503)
  const origin = request.headers.get('Origin')
  if (origin && new URL(request.url).origin !== origin) return json({ error: 'bad_origin' }, 403)
  if (await rateLimited(env, request, 'login')) return tooMany()
  if (await overBudget(env, 'login')) return quotaReached()
  let key = ''
  try {
    const body = (await request.json()) as { key?: unknown }
    key = typeof body.key === 'string' ? body.key.trim().slice(0, 200) : ''
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  if (!(await accessKeyOk(env, key))) {
    await new Promise((resolve) => setTimeout(resolve, 800))
    return json({ error: 'wrong_key' }, 401)
  }
  return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(env, LINK_MAX_AGE) })
}

async function login(request: Request, env: Env) {
  if (!configured(env) || !passwordSet(env)) return json({ error: 'not_configured' }, 503)
  const origin = request.headers.get('Origin')
  if (origin && new URL(request.url).origin !== origin) return json({ error: 'bad_origin' }, 403)
  if (await rateLimited(env, request, 'login')) return tooMany()
  if (await overBudget(env, 'login')) return quotaReached()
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

/* ---------- router ---------- */

async function api(request: Request, env: Env, path: string) {
  const method = request.method
  if (path === '/api/login' && method === 'POST') return login(request, env)
  if (path === '/api/enter' && method === 'GET') return enter(request, env)
  if (path === '/api/enter' && method === 'POST') return enterWithKey(request, env)
  if (await rateLimited(env, request, 'api')) return tooMany()
  if (path === '/api/session' && method === 'GET')
    return json({ configured: configured(env), password: passwordSet(env), loggedIn: await hasSession(request, env) })
  if (path === '/api/logout' && method === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': clearCookie() })

  if (!configured(env)) return json({ error: 'not_configured' }, 503)
  if (!(await hasSession(request, env))) return json({ error: 'login_required' }, 401)
  if (method !== 'GET') {
    const origin = request.headers.get('Origin')
    if (origin && new URL(request.url).origin !== origin) return json({ error: 'bad_origin' }, 403)
  }
  if (path === '/api/data' && method === 'GET') {
    const result = await dataText(env)
    if (result === 'quota') return quotaReached()
    if (result === 'empty') return json({ error: 'empty' }, 404)
    return new Response(result, { headers: { 'Content-Type': 'application/json; charset=utf-8' } })
  }
  if (path === '/api/records' && method === 'GET') return listRecords(env)
  if (path === '/api/records' && method === 'POST') return saveRecord(request, env)
  if (path === '/api/ask' && method === 'POST') return askAi(request, env)
  return json({ error: 'not_found' }, 404)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname.replace(/\/$/, '')
    if (!path.startsWith('/api/') && path !== '/api') return env.ASSETS.fetch(request)
    let response: Response
    try {
      response = await api(request, env, path)
    } catch {
      response = json({ error: 'server_error' }, 500)
    }
    response.headers.set('Cache-Control', 'no-store')
    response.headers.set('X-Robots-Tag', 'noindex')
    return response
  },
}
