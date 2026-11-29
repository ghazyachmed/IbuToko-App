import { type Ctx, json } from './_auth'

type Row = Record<string, unknown>
const parse = (value: unknown) => JSON.parse(String(value))

/** Data ACOSYS dari D1 dalam bentuk yang sama dengan snapshot lokal. */
export async function onRequestGet({ env }: Ctx) {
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
