import { buildSimulatedData, type SimulatedBase } from '@/data/simulasi'
import { Outbox } from './outbox'
import { TokenBucket } from './rate'
import { type AcosysBranchMeta, isAcosys, setDataSource } from './data-source'
import type {
  AccountView,
  InvoiceView,
  PaymentView,
  PriceEntry,
  ProductView,
  PurchaseRecord,
  SellPriceEntry,
  TokoData,
} from './toko-types'
import { invoiceStatus } from './toko-types'

const SIM_KEYS = {
  payments: 'toko-santri-simulasi-pembayaran-v1',
  prices: 'toko-santri-simulasi-info-harga-v1',
  sells: 'toko-santri-simulasi-harga-jual-v1',
} as const
/** Catatan di atas data ACOSYS disimpan terpisah agar tidak tercampur simulasi. */
const ACOSYS_KEYS = {
  payments: 'toko-santri-acosys-pembayaran-v1',
  prices: 'toko-santri-acosys-info-harga-v1',
  sells: 'toko-santri-acosys-harga-jual-v1',
} as const
const keys = () => (isAcosys() ? ACOSYS_KEYS : SIM_KEYS)

/** Catatan yang dibuat pengguna di perangkat ini (mode simulasi). */
export type LocalRecords = {
  payments: PaymentView[]
  prices: PriceEntry[]
  sells: SellPriceEntry[]
}

let base: SimulatedBase | null = null
export const getBase = () => (base ??= buildSimulatedData())

type AcosysSnapshot = SimulatedBase & {
  meta: {
    source: 'acosys'
    asOf: string
    exportedAt: string
    branches: Record<string, AcosysBranchMeta>
  }
}

function isSnapshot(value: unknown): value is AcosysSnapshot {
  const v = value as AcosysSnapshot
  return (
    Boolean(v) &&
    v.meta?.source === 'acosys' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v.meta.asOf ?? '') &&
    [v.products, v.invoices, v.payments, v.income, v.accounts].every(Array.isArray)
  )
}

function applySnapshot(json: AcosysSnapshot) {
  base = {
    generatedFor: json.meta.asOf,
    products: json.products,
    invoices: json.invoices,
    payments: json.payments,
    income: json.income,
    accounts: json.accounts,
  }
  setDataSource({
    kind: 'acosys',
    asOf: json.meta.asOf,
    exportedAt: json.meta.exportedAt,
    branches: json.meta.branches,
  })
}

async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal })
    return response.ok ? await response.json() : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Dev server lokal saja: muat snapshot ACOSYS asli bila tersedia.
 * Produksi tidak memanggil ini (dibuang saat build).
 */
export async function loadDevSnapshot() {
  const json = await fetchJson('/__acosys/snapshot.json', 8000)
  if (isSnapshot(json)) applySnapshot(json)
}

export type CloudSession = { configured: boolean; password: boolean; loggedIn: boolean }
let cloudSession: CloudSession = { configured: false, password: false, loggedIn: false }
export const getCloudSession = () => cloudSession
const sessionListeners = new Set<() => void>()
/** Untuk useSyncExternalStore: tampilan ikut berubah saat status sesi datang. */
export function subscribeSession(listener: () => void) {
  sessionListeners.add(listener)
  return () => {
    sessionListeners.delete(listener)
  }
}

/**
 * Penanda kecil "HP ini milik pemilik" (isi hanya "1", bukan data). Dengan ini
 * app tahu harus menunggu data asli sebelum tampil; pengunjung lain langsung
 * tampil tanpa menunggu server (LCP lebih cepat).
 */
const OWNER_HINT = 'toko-santri-pemilik'
function setOwnerHint(on: boolean) {
  try {
    if (on) localStorage.setItem(OWNER_HINT, '1')
    else localStorage.removeItem(OWNER_HINT)
  } catch {
    /* penyimpanan tidak tersedia: tetap jalan, hanya lebih lambat */
  }
}
export function hasOwnerHint() {
  try {
    return localStorage.getItem(OWNER_HINT) === '1'
  } catch {
    return false
  }
}

/**
 * Produksi: bila pemilik sudah masuk, ambil data ACOSYS dari D1 lewat /api/data.
 * Tidak masuk / offline / gagal → tetap data simulasi. Data asli tidak disimpan
 * di HP (tidak ke localStorage, tidak di-cache service worker).
 */
/** true = data asli berhasil dimuat. */
export async function loadCloudData(): Promise<boolean> {
  const session = (await fetchJson('/api/session', 5000)) as CloudSession | null
  if (!session) return false
  cloudSession = {
    configured: Boolean(session.configured),
    password: Boolean(session.password),
    loggedIn: Boolean(session.loggedIn),
  }
  setOwnerHint(cloudSession.loggedIn)
  sessionListeners.forEach((listener) => listener())
  if (!cloudSession.loggedIn) return false
  const [json, records] = await Promise.all([fetchJson('/api/data', 15000), fetchJson('/api/records', 10000)])
  if (!isSnapshot(json)) return false
  applySnapshot(json)
  cloudMode = true
  const r = records as Partial<LocalRecords> | null
  cloudRecords = {
    payments: Array.isArray(r?.payments) ? r.payments : [],
    prices: Array.isArray(r?.prices) ? r.prices : [],
    sells: Array.isArray(r?.sells) ? r.sells : [],
  }
  for (const item of [...cloudRecords.payments, ...cloudRecords.prices, ...cloudRecords.sells]) synced.add(item.id)
  return true
}

export async function cloudLogin(password: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    if (response.ok) {
      setOwnerHint(true)
      return { ok: true }
    }
    if (response.status === 401) return { ok: false, error: 'Kata sandi salah.' }
    if (response.status === 503) return { ok: false, error: 'Login belum disiapkan di server.' }
    return { ok: false, error: 'Gagal masuk. Coba lagi.' }
  } catch {
    return { ok: false, error: 'Tidak ada internet.' }
  }
}

/** Ambil kunci dari link yang ditempel ("…/api/enter?k=XXXX") atau kunci saja. */
export function keyFromLink(text: string) {
  const value = text.trim()
  const match = value.match(/[?&]k=([A-Za-z0-9_-]{20,200})/)
  if (match) return match[1]
  return /^[A-Za-z0-9_-]{20,200}$/.test(value) ? value : ''
}

export async function cloudEnter(link: string): Promise<{ ok: boolean; error?: string }> {
  const key = keyFromLink(link)
  if (!key) return { ok: false, error: 'Itu bukan link masuk. Salin link dari WA lalu tempel di sini.' }
  try {
    const response = await fetch('/api/enter', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    })
    if (response.ok) {
      setOwnerHint(true)
      return { ok: true }
    }
    if (response.status === 401) return { ok: false, error: 'Link sudah tidak berlaku. Minta link baru.' }
    if (response.status === 429) return { ok: false, error: 'Terlalu sering. Coba lagi sebentar.' }
    return { ok: false, error: 'Gagal masuk. Coba lagi.' }
  } catch {
    return { ok: false, error: 'Tidak ada internet.' }
  }
}

export async function cloudLogout() {
  setOwnerHint(false)
  try {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' })
  } catch {
    /* tetap keluar di tampilan */
  }
}

function readList<T>(key: string, valid: (item: T) => boolean): T[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as T[]
    return Array.isArray(parsed) ? parsed.filter((item) => item && valid(item)) : []
  } catch {
    return []
  }
}

/* ---------- catatan di cloud (pemilik sudah masuk) ---------- */

let cloudMode = false
let cloudRecords: LocalRecords = { payments: [], prices: [], sells: [] }
const synced = new Set<string>()
/** true bila catatan baru disimpan ke D1 (bukan ke HP). */
export const isCloudMode = () => cloudMode

type SyncListener = (message: string) => void
const syncListeners = new Set<SyncListener>()
export function onSyncError(listener: SyncListener) {
  syncListeners.add(listener)
  return () => {
    syncListeners.delete(listener)
  }
}

type Outgoing = { kind: 'payment' | 'price' | 'sell_price'; record: { id: string } }

/**
 * Antrian kirim: satu per satu dan berurutan (leaky bucket), mengulang saat
 * jaringan gagal, dan memberi tahu bila server menolak. Jadi catatan Ibu tidak
 * hilang walau sinyal jelek, dan server tidak dibanjiri.
 */
const outbox = new Outbox<Outgoing>(
  async ({ kind, record }) => {
    try {
      const response = await fetch('/api/records', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, record }),
      })
      if (response.ok) return 'ok'
      if (response.status >= 500 || response.status === 429) return 'retry'
      const body = (await response.json().catch(() => ({}))) as { message?: string }
      pendingReason.set(record.id, body.message ?? 'Catatan ditolak server.')
      return 'reject'
    } catch {
      return 'retry'
    }
  },
  {
    onDrop: (item, reason) => {
      synced.delete(item.record.id)
      const message =
        reason === 'reject'
          ? (pendingReason.get(item.record.id) ?? 'Catatan ditolak server.')
          : 'Belum tersimpan ke server (sinyal jelek). Coba lagi nanti.'
      pendingReason.delete(item.record.id)
      syncListeners.forEach((listener) => listener(message))
    },
  },
)
const pendingReason = new Map<string, string>()

function pushRecord(kind: Outgoing['kind'], record: { id: string }) {
  synced.add(record.id)
  outbox.push({ kind, record })
}

export function loadLocalRecords(): LocalRecords {
  if (cloudMode)
    return { payments: [...cloudRecords.payments], prices: [...cloudRecords.prices], sells: [...cloudRecords.sells] }
  return {
    payments: readList<PaymentView>(
      keys().payments,
      (item) => typeof item.amount === 'number' && Boolean(item.invoiceId),
    ),
    prices: readList<PriceEntry>(
      keys().prices,
      (item) => typeof item.unitPrice === 'number' && Boolean(item.productKey),
    ),
    sells: readList<SellPriceEntry>(
      keys().sells,
      (item) => typeof item.sellPrice === 'number' && Boolean(item.productKey),
    ),
  }
}

export function saveLocalRecords(records: LocalRecords) {
  if (cloudMode) {
    // Kirim hanya catatan yang belum ada di server. Data asli tidak disimpan di HP.
    records.payments.filter((item) => !synced.has(item.id)).forEach((item) => void pushRecord('payment', item))
    records.prices.filter((item) => !synced.has(item.id)).forEach((item) => void pushRecord('price', item))
    records.sells.filter((item) => !synced.has(item.id)).forEach((item) => void pushRecord('sell_price', item))
    cloudRecords = records
    return
  }
  try {
    localStorage.setItem(keys().payments, JSON.stringify(records.payments))
    localStorage.setItem(keys().prices, JSON.stringify(records.prices))
    localStorage.setItem(keys().sells, JSON.stringify(records.sells))
  } catch {
    /* penyimpanan perangkat tidak tersedia; catatan tetap tampil sampai halaman ditutup */
  }
}

/** Harga beli per satuan dasar dari info harga (HPP + ongkir). */
export function entryBasePrice(product: ProductView, unit: string, unitPrice: number, shipping: number) {
  const perUnit = unitPrice + shipping
  const value = unit === product.baseUnit ? perUnit : perUnit / product.conversion
  return Math.round(value * 100) / 100
}

function mergeProduct(product: ProductView, local: LocalRecords): ProductView {
  const priceInfo: PurchaseRecord[] = local.prices
    .filter((entry) => entry.branch === product.branch && entry.productKey === product.key)
    .map((entry) => ({
      date: entry.date,
      source: 'Info harga',
      invoice: entry.id,
      supplier: entry.supplier,
      quantity: 0,
      unit: entry.unit,
      unitPrice: entry.unitPrice,
      shipping: entry.shipping,
      basePrice: entryBasePrice(product, entry.unit, entry.unitPrice, entry.shipping),
      acosysRecorded: entry.acosysRecorded,
      note: entry.note,
    }))
  const sellChange =
    local.sells
      .filter((entry) => entry.branch === product.branch && entry.productKey === product.key)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))[0] ?? null
  if (!priceInfo.length && !sellChange) return product
  const history = [...priceInfo, ...product.history].sort(
    (a, b) =>
      b.date.localeCompare(a.date) || (a.source === b.source ? 0 : a.source === 'Info harga' ? -1 : 1),
  )
  return {
    ...product,
    sellPrice: sellChange?.sellPrice ?? product.sellPrice,
    sellPriceChange: sellChange,
    history,
    latestCost: history[0] ?? null,
    suppliers: [...new Set(history.map((item) => item.supplier))],
  }
}

/** Gabungkan data dasar (simulasi atau snapshot ACOSYS) dengan catatan yang dibuat di perangkat ini. */
export function composeData(local: LocalRecords): TokoData {
  const data = getBase()
  const knownInvoices = new Set(data.invoices.map((invoice) => invoice.id))
  const payments = [
    ...local.payments.filter((payment) => knownInvoices.has(payment.invoiceId)),
    ...data.payments,
  ].sort((a, b) => b.date.localeCompare(a.date))

  const paidByInvoice = new Map<string, number>()
  const datesByInvoice = new Map<string, string[]>()
  for (const payment of payments) {
    paidByInvoice.set(payment.invoiceId, (paidByInvoice.get(payment.invoiceId) ?? 0) + payment.amount)
    datesByInvoice.set(payment.invoiceId, [...(datesByInvoice.get(payment.invoiceId) ?? []), payment.date])
  }

  const invoices: InvoiceView[] = data.invoices.map((invoice) => {
    const amountPaid = Math.min(invoice.total, paidByInvoice.get(invoice.id) ?? 0)
    const remainingBalance = Math.max(0, invoice.total - amountPaid)
    return {
      ...invoice,
      amountPaid,
      remainingBalance,
      paidDates: (datesByInvoice.get(invoice.id) ?? []).sort(),
      status: invoiceStatus(amountPaid, remainingBalance),
    }
  })

  const accountFor = (payment: PaymentView) =>
    `${payment.branch === 'Gading' ? 'gdg' : 'plr'}-${
      payment.method === 'Transfer BCA' ? 'bca' : payment.method === 'Transfer BRI' ? 'bri' : 'cash'
    }`
  const accounts: AccountView[] = data.accounts.map((account) => {
    const incoming = data.income
      .filter((item) => item.accountId === account.id)
      .reduce((sum, item) => sum + item.amount, 0)
    const outgoing = payments
      .filter((payment) => accountFor(payment) === account.id)
      .reduce((sum, payment) => sum + payment.amount, 0)
    return { ...account, balance: account.openingBalance + incoming - outgoing }
  })

  return {
    invoices,
    payments,
    income: data.income,
    accounts,
    products: data.products.map((product) => mergeProduct(product, local)),
  }
}

/** Minta AI menerjemahkan kalimat bebas (hanya teks percakapan yang dikirim). */
// Rem AI di HP: ledakan 5, isi ulang 1 per 12 detik (hemat kuota harian server).
const aiBucket = new TokenBucket(5, 1 / 12)
export const aiThrottled = () => aiBucket.available() === 0

export async function askAiIntent(question: string, context: Array<{ role: 'user' | 'bot'; text: string }>) {
  if (!cloudMode || !aiBucket.take()) return null
  try {
    const response = await fetch('/api/ask', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, context }),
    })
    if (!response.ok) return null
    return (await response.json()) as import('./tanya-data').AiIntent
  } catch {
    return null
  }
}
