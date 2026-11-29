/**
 * Data ACOSYS untuk app. Disusun sebagai TEKS dari potongan JSON yang sudah ada
 * di D1 (tanpa parse ulang ±3 MB) agar di bawah batas CPU 10 ms Free Tier, lalu
 * di-cache di memori isolate.
 */
import type { AcosysTables, Row } from './repo'

/** Cache sederhana dengan umur (TTL). Satu nilai; cukup untuk satu dataset. */
export class TtlCache<T> {
  private value: { data: T; at: number } | null = null
  constructor(private readonly ttlMs: number, private readonly now: () => number = Date.now) {}
  get(): T | null {
    if (!this.value) return null
    if (this.now() - this.value.at >= this.ttlMs) {
      this.value = null // lepas referensi agar bisa dibersihkan GC
      return null
    }
    return this.value.data
  }
  set(data: T) {
    this.value = { data, at: this.now() }
  }
  clear() {
    this.value = null
  }
}

/** Sisipkan potongan JSON mentah (mis. items_json) ke objek tanpa parse. */
export const withRaw = (object: Row, key: string, raw: unknown) =>
  `${JSON.stringify(object).slice(0, -1)},${JSON.stringify(key)}:${String(raw)}}`

const list = (rows: Row[], map: (row: Row) => string) => `[${rows.map(map).join(',')}]`

export function buildDataText(t: AcosysTables): string | null {
  if (!t.snapshot.length) return null
  const meta = {
    source: 'acosys',
    asOf: t.snapshot.map((s) => String(s.as_of)).sort().at(-1),
    exportedAt: t.snapshot.map((s) => String(s.exported_at)).sort().at(-1),
    branches: Object.fromEntries(
      t.snapshot.map((s) => [
        s.branch,
        { database: s.source_db, asOf: s.as_of, since: s.since, products: s.products, negativeStock: s.negative_stock, futureDated: s.future_dated },
      ]),
    ),
  }
  return (
    `{"meta":${JSON.stringify(meta)}` +
    `,"products":${list(t.products, (r) => String(r.detail_json))}` +
    `,"invoices":${list(t.invoices, (r) =>
      withRaw(
        { id: r.id, branch: r.branch, number: r.number, date: r.date, dueDate: r.due_date, supplier: r.supplier, acosysRecorded: true, total: r.total, simulated: false },
        'items',
        r.items_json,
      ),
    )}` +
    `,"payments":${list(t.payments, (r) =>
      JSON.stringify({
        id: r.id, branch: r.branch, invoiceId: r.invoice_id, date: r.date, amount: r.amount, method: r.method,
        proofName: 'Tercatat di ACOSYS', proofUrl: null, acosysRecorded: true, simulated: false,
      }),
    )}` +
    `,"income":${list(t.income, (r) =>
      JSON.stringify({
        id: r.id, branch: r.branch, date: r.date, customer: r.customer, method: r.method, amount: r.amount,
        reference: r.reference, accountId: r.account_id, simulated: false,
      }),
    )}` +
    `,"accounts":${list(t.accounts, (r) =>
      JSON.stringify({ id: r.id, branch: r.branch, name: r.name, openingBalance: r.opening_balance, simulated: false }),
    )}}`
  )
}

/** Gabungkan daftar payload_json mentah per kelompok tanpa parse. */
export function buildRecordsText(rows: Array<{ group: string; payload_json: string }>) {
  const groups: Record<string, string[]> = { payments: [], prices: [], sells: [] }
  for (const row of rows) groups[row.group]?.push(row.payload_json)
  return `{${Object.entries(groups)
    .map(([key, items]) => `${JSON.stringify(key)}:[${items.join(',')}]`)
    .join(',')}}`
}
