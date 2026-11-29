/**
 * Worker Toko Santri: file statis (dist/) dilayani oleh Workers Assets; hanya
 * /api/* yang masuk ke sini (run_worker_first). Semua data ACOSYS butuh login.
 */
import { clearCookie, configured, type Env, hasSession, json, passwordOk, sessionCookie } from './auth'

type Row = Record<string, unknown>
const parse = (value: unknown) => JSON.parse(String(value))

/** Data ACOSYS dari D1 dalam bentuk yang sama dengan snapshot lokal. */
async function data(env: Env) {
  const [snap, products, invoices, payments, income, accounts] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM acosys_snapshot'),
    env.DB.prepare('SELECT detail_json FROM acosys_product ORDER BY name'),
    env.DB.prepare('SELECT * FROM acosys_invoice ORDER BY date DESC'),
    env.DB.prepare('SELECT * FROM acosys_payment ORDER BY date DESC'),
    env.DB.prepare('SELECT * FROM acosys_income ORDER BY date DESC'),
    env.DB.prepare('SELECT * FROM acosys_account'),
  ])
  const snaps = snap.results as Row[]
  if (!snaps.length) return json({ error: 'empty' }, 404)
  const branches = Object.fromEntries(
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
  )
  return json({
    meta: {
      source: 'acosys',
      asOf: snaps.map((s) => String(s.as_of)).sort().at(-1),
      exportedAt: snaps.map((s) => String(s.exported_at)).sort().at(-1),
      branches,
    },
    products: (products.results as Row[]).map((r) => parse(r.detail_json)),
    invoices: (invoices.results as Row[]).map((r) => ({
      id: r.id, branch: r.branch, number: r.number, date: r.date, dueDate: r.due_date,
      supplier: r.supplier, acosysRecorded: true, total: r.total, items: parse(r.items_json), simulated: false,
    })),
    payments: (payments.results as Row[]).map((r) => ({
      id: r.id, branch: r.branch, invoiceId: r.invoice_id, date: r.date, amount: r.amount, method: r.method,
      proofName: 'Tercatat di ACOSYS', proofUrl: null, acosysRecorded: true, simulated: false,
    })),
    income: (income.results as Row[]).map((r) => ({
      id: r.id, branch: r.branch, date: r.date, customer: r.customer, method: r.method, amount: r.amount,
      reference: r.reference, accountId: r.account_id, simulated: false,
    })),
    accounts: (accounts.results as Row[]).map((r) => ({
      id: r.id, branch: r.branch, name: r.name, openingBalance: r.opening_balance, simulated: false,
    })),
  })
}

async function login(request: Request, env: Env) {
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

async function api(request: Request, env: Env, path: string) {
  const method = request.method
  if (path === '/api/session' && method === 'GET')
    return json({ configured: configured(env), loggedIn: await hasSession(request, env) })
  if (path === '/api/login' && method === 'POST') return login(request, env)
  if (path === '/api/logout' && method === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': clearCookie() })

  if (!configured(env)) return json({ error: 'not_configured' }, 503)
  if (!(await hasSession(request, env))) return json({ error: 'login_required' }, 401)
  if (path === '/api/data' && method === 'GET') return data(env)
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
