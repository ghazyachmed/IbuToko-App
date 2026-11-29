/**
 * Validasi catatan baru dari app. Satu strategi per jenis catatan (Strategy
 * pattern): menambah jenis baru = menambah satu entri di VALIDATORS tanpa
 * mengubah kode lain (Open/Closed).
 */
import type { AppRepo, RecordKind, Row, StoredRecord } from './repo'

export type Validation = { ok: true; record: StoredRecord } | { ok: false; message: string }
type Validator = (r: Row, repo: AppRepo, base: { id: string; branch: string; date: string; acosysRecorded: boolean }) => Promise<Validation>

const BRANCHES = new Set(['Gading', 'Palur'])
const DATE = /^\d{4}-\d{2}-\d{2}$/
export const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max
export const isMoney = (value: unknown, min = 0): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value < 1e11
const fail = (message: string): Validation => ({ ok: false, message })

const VALIDATORS: Record<RecordKind, Validator> = {
  async payment(r, repo, base) {
    if (!isText(r.invoiceId, 100) || !isMoney(r.amount, 1) || !isText(r.method, 30) || !isText(r.proofName, 200))
      return fail('Data pembayaran tidak valid.')
    const total = await repo.invoiceTotal(r.invoiceId, base.branch)
    if (total === null) return fail('Nota tidak ditemukan.')
    if (r.amount > total) return fail('Jumlah melebihi nilai nota.')
    const payload = {
      ...base, invoiceId: r.invoiceId, amount: Math.round(r.amount), method: r.method,
      proofName: r.proofName, proofUrl: null, simulated: false, local: true,
    }
    return { ok: true, record: { id: base.id, branch: base.branch, kind: 'payment', productKey: null, payload, acosysRecorded: base.acosysRecorded } }
  },

  async price(r, _repo, base) {
    if (!isText(r.productKey, 200) || !isText(r.supplier, 100) || !isText(r.unit, 30) || !isMoney(r.unitPrice, 1) || !isMoney(r.shipping))
      return fail('Data info harga tidak valid.')
    if (r.note !== undefined && typeof r.note !== 'string') return fail('Catatan tidak valid.')
    const payload = {
      ...base, productKey: r.productKey, supplier: r.supplier, unit: r.unit, unitPrice: r.unitPrice,
      shipping: r.shipping, note: String(r.note ?? '').slice(0, 300),
    }
    return { ok: true, record: { id: base.id, branch: base.branch, kind: 'price', productKey: r.productKey, payload, acosysRecorded: base.acosysRecorded } }
  },

  /** Harga jual baru tidak boleh di bawah harga beli terakhir (glosarium Ibu). */
  async sell_price(r, repo, base) {
    if (!isText(r.productKey, 200) || !isMoney(r.sellPrice, 1) || !isMoney(r.previous)) return fail('Data harga jual tidak valid.')
    const cost = await repo.latestCost(base.branch, r.productKey)
    if (cost === undefined) return fail('Barang tidak ditemukan.')
    // Info harga dari app yang lebih baru boleh menggantikan harga ACOSYS (dicek di app).
    if (cost && r.sellPrice < cost.basePrice && !(await repo.hasPriceSince(base.branch, r.productKey, cost.date)))
      return fail('Harga jual di bawah harga beli terakhir.')
    const payload = { ...base, productKey: r.productKey, sellPrice: r.sellPrice, previous: r.previous }
    return { ok: true, record: { id: base.id, branch: base.branch, kind: 'sell_price', productKey: r.productKey, payload, acosysRecorded: base.acosysRecorded } }
  },
}

export const RECORD_KINDS = Object.keys(VALIDATORS) as RecordKind[]
export const KIND_GROUP: Record<RecordKind, 'payments' | 'prices' | 'sells'> = { payment: 'payments', price: 'prices', sell_price: 'sells' }

export async function validateRecord(kind: unknown, r: unknown, repo: AppRepo, today = new Date()): Promise<Validation> {
  if (typeof kind !== 'string' || !(kind in VALIDATORS) || !r || typeof r !== 'object') return fail('Permintaan tidak valid.')
  const row = r as Row
  if (!isText(row.id, 100) || !BRANCHES.has(String(row.branch))) return fail('Data tidak lengkap.')
  const tomorrow = new Date(today.getTime() + 864e5).toISOString().slice(0, 10)
  if (typeof row.date !== 'string' || !DATE.test(row.date) || row.date > tomorrow) return fail('Tanggal tidak valid.')
  const base = { id: row.id, branch: String(row.branch), date: row.date, acosysRecorded: row.acosysRecorded === true }
  return VALIDATORS[kind as RecordKind](row, repo, base)
}
