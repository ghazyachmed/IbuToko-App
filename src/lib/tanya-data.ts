import { SUPPLIER_ALIASES } from '@/data/katalog'
import { matchesQuery, searchTokens } from './catalog'
import { isAcosys, referenceDate } from './data-source'
import { entryBasePrice } from './store'
import {
  type Branch,
  monthYear,
  numberID,
  type ProductView,
  type PurchaseRecord,
  qtyText,
  rupiah,
  shortDate,
  type StockMovement,
  type TokoData,
  todayISO,
  unitLabel,
} from './toko-types'

/*
 * Gaya jawaban: singkat, bahasa sehari-hari, angka penting dulu.
 * Setiap angka harus punya sumber (nota / penjualan / info harga).
 */

export type PendingAction =
  | {
      kind: 'price'
      branch: Branch
      productKey: string
      productName: string
      supplier: string
      unit: string
      unitPrice: number
      shipping: number
      date: string
    }
  | {
      kind: 'sell'
      branch: Branch
      productKey: string
      productName: string
      sellPrice: number
      previous: number
      date: string
    }

/** Satu baris di kartu jawaban: label kiri, nilai kanan. */
export type Row = { label: string; value: string; tone?: 'good' | 'warn' | 'bad' }
/** Kartu jawaban: judul (biasanya nama barang/supplier) + baris-baris singkat. */
export type Card = { title: string; sub?: string; rows: Row[] }

export type Answer = {
  branch: Branch
  /** Kalimat pembuka singkat (boleh kosong). */
  lines: string[]
  cards?: Card[]
  /** Catatan kecil di bawah kartu. */
  notes?: string[]
  sources: Array<{ label: string; to: string }>
  tone?: 'warning' | 'error'
  action?: PendingAction
  /**
   * Bot balik bertanya (mis. "Lem yang mana?"). Jawaban berikutnya diteruskan
   * ke pertanyaan awal dengan barang yang dipilih.
   */
  clarify?: { question: string; options: Array<{ id: string; label: string }> }
  /** false = aturan tidak paham kalimatnya → app boleh minta bantuan AI. */
  understood?: boolean
}

/**
 * Pertanyaan balik "yang mana", memakai kata Ibu sendiri ("Lem yang mana?").
 * Bila pilihannya banyak, tawarkan merk/jenis dulu (kata setelah kata Ibu),
 * baru ukurannya. Pilihan "refine:<kata>" mempersempit pertanyaan awal.
 */
function askWhich(question: string, branch: Branch, matches: ProductView[], words: string[] = []): Answer {
  const said = words.filter((word) => word.length > 1)
  const label = said.length ? said.map((word) => word[0].toUpperCase() + word.slice(1)).join(' ') : 'Barang'
  if (matches.length > 6) {
    const groups = new Map<string, number>()
    for (const product of matches) {
      const next = searchTokens(product.name).find((token) => !said.includes(token) && token.length > 1 && !/^\d/.test(token))
      if (next) groups.set(next, (groups.get(next) ?? 0) + 1)
    }
    if (groups.size >= 2 && groups.size <= 12) {
      const options = [...groups.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([token, count]) => ({
          id: `refine:${token}`,
          label: `${token[0].toUpperCase()}${token.slice(1)}${count > 1 ? ` (${count})` : ''}`,
        }))
      return {
        branch,
        tone: 'warning',
        lines: [`${label} yang mana, Bu? Merk/jenisnya apa?`],
        sources: [],
        clarify: { question, options },
      }
    }
  }
  const options = matches.slice(0, 8).map((product) => ({ id: product.id, label: product.name }))
  return {
    branch,
    tone: 'warning',
    lines: [`${label} yang mana, Bu?`],
    notes: matches.length > options.length ? [`Ada ${matches.length - options.length} lagi. Sebut merk/ukurannya.`] : [],
    sources: [],
    clarify: { question, options },
  }
}

/* ---------- cerita riwayat harga beli ---------- */

const monthLabel = (iso: string) =>
  new Intl.DateTimeFormat('id-ID', { month: 'short', year: 'numeric' }).format(new Date(`${iso}T12:00:00`))

/**
 * Dari riwayat harga (terbaru dulu): harga sekarang, sejak kapan sama,
 * harga sebelumnya, dan harga per akhir bulan lalu (relatif ke tanggal data).
 */
export function priceStory(product: ProductView, refDate: string) {
  const list = product.history.filter((item) => item.basePrice > 0)
  if (!list.length) return null
  const current = list[0]
  let since = current
  let index = 1
  while (index < list.length && Math.abs(list[index].basePrice - current.basePrice) < 0.5) since = list[index++]
  const before = list[index] ?? null
  const ref = new Date(`${refDate}T12:00:00`)
  const lastMonthEnd = new Date(ref.getFullYear(), ref.getMonth(), 0, 12)
  const endISO = `${lastMonthEnd.getFullYear()}-${String(lastMonthEnd.getMonth() + 1).padStart(2, '0')}-${String(lastMonthEnd.getDate()).padStart(2, '0')}`
  const lastMonth = list.find((item) => item.date <= endISO) ?? null
  return { current, since, before, lastMonth, lastMonthName: monthLabel(endISO) }
}

function storyLines(product: ProductView, story: NonNullable<ReturnType<typeof priceStory>>, askedLastMonth: boolean) {
  const lines: string[] = []
  const { current, since, before, lastMonth, lastMonthName } = story
  if (askedLastMonth)
    lines.push(
      lastMonth
        ? `Bulan lalu (${lastMonthName}): ${costValue(product, lastMonth)}.`
        : `Bulan lalu (${lastMonthName}) belum ada catatan harga.`,
    )
  lines.push(
    since === current
      ? `Harga terakhir ${costValue(product, current)} (${tgl(current.date)}).`
      : `Masih sama sejak ${tgl(since.date)}: ${costValue(product, current)}.`,
  )
  if (before) {
    const diff = current.basePrice - before.basePrice
    lines.push(
      `Sebelumnya ${costValue(product, before)} (${tgl(before.date)}), ${diff > 0 ? 'naik' : 'turun'} ${rupiah(Math.abs(Math.round(diff)))}.`,
    )
  }
  return lines
}


/** Hasil setelah data disimpan dari chat. */
export type SavedResult = { lines: string[]; cards: Card[] }

const STOP_WORDS = new Set(
  `bulan lalu sejak berubah riwayat dulu dulunya sebelumnya masih sama tetap merk merek itu ini ya bu deh dong kah
  berapa berapakah brp brapa harga harganya stok stoknya stock sisa kapan terakhir terakhirnya membeli
  beli dibeli pembelian belanja dari ke supplier suplier pemasok mana yang paling termurah murah mahal
  termahal lebih di toko cabang gading palur apa saja barang produk item hampir habis menipis rendah
  dibandingkan dibanding banding bandingkan vs versus dengan jual dijual sekarang saat ini untuk ada
  dan nya tolong cek lihat info hari masuk tersedia per satuan kali kah sih bu dong ya punya kita
  minimum batas kemarin lama dulu sebelumnya riwayat itu mau bandingin sama sales lain baru isi
  banyak profit untung laba digulung modal lagi tagihan nota sudah udah dah belum lunas bayar dibayar
  datang tanggal kirim gimana bagaimana tadi kata katanya koli pack pak roll rol bal lembar meter
  karung dus gross gallon galon kilo`
    .split(/\s+/)
    .filter(Boolean),
)
const INPUT_WORDS = new Set(
  `catat catatkan input masukkan masukin tambah tambahkan update simpan ubah ganti jadi jadikan naik
  turun baru rp ongkir ongkos hpp kirim wa whatsapp setelah diganti diubah gantinya`
    .split(/\s+/)
    .filter(Boolean),
)
const NOT_PROFIT = 'Selisih ini belum untung bersih.'

const tgl = (value: string) =>
  value.slice(0, 4) === todayISO().slice(0, 4)
    ? shortDate(value).replace(/\s\d{4}$/, '')
    : shortDate(value)
const per = (value: number, unit: string) => `${rupiah(Math.round(value))}/${unitLabel(unit)}`
const qty = qtyText
const pct = (value: number) => `${numberID(Math.round(value * 100))}%`
const roundUp = (value: number, step = 500) => Math.ceil(value / step) * step

const invoiceLink = (number: string) => `/app/buku-besar/${encodeURIComponent(number)}`
const purchaseSource = (purchase: PurchaseRecord) =>
  purchase.source === 'Nota'
    ? { label: `Nota ${purchase.invoice} • ${tgl(purchase.date)}`, to: invoiceLink(purchase.invoice) }
    : { label: `Info harga ${purchase.supplier} • ${tgl(purchase.date)}`, to: '/app/tanya-data' }
const movementSource = (movement: StockMovement) => ({
  label: `${movement.type === 'masuk' ? 'Nota' : 'Penjualan'} ${movement.reference} • ${tgl(movement.date)}`,
  to: movement.type === 'masuk' ? invoiceLink(movement.reference) : '/app/buku-uang',
})

function latestPerSupplier(product: ProductView, supplier?: string) {
  const map = new Map<string, PurchaseRecord>()
  for (const purchase of product.history)
    if (!map.has(purchase.supplier) && (!supplier || purchase.supplier === supplier))
      map.set(purchase.supplier, purchase)
  return [...map.values()].sort((a, b) => a.basePrice - b.basePrice)
}

/** Kelompokkan riwayat (terbaru dulu) yang harganya sama berturut-turut, dari supplier yang sama. */
function priceRuns(history: PurchaseRecord[]) {
  const runs: PurchaseRecord[][] = []
  for (const item of history) {
    const last = runs.at(-1)
    if (last && last[0].supplier === item.supplier && Math.round(last[0].basePrice) === Math.round(item.basePrice)) last.push(item)
    else runs.push([item])
  }
  return runs
}
/** "30 Jul" untuk satu pembelian; "23 Agu 2025 – 30 Jul" bila harganya sama beberapa kali. */
const keepTogether = (value: string) => value.replace(/ /g, '\u00a0')
const runLabel = (run: PurchaseRecord[]) =>
  run.length > 1 ? `${keepTogether(tgl(run.at(-1)!.date))} – ${keepTogether(tgl(run[0].date))}` : tgl(run[0].date)

/* ---------- supplier, angka, satuan ---------- */

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "PT Kondang Jaya" / "PT.ALTA JAYA" juga dikenal sebagai "kondang jaya" / "alta jaya". */
const withoutCompanyPrefix = (name: string) => name.toLowerCase().replace(/^(pt|cv|ud|tb|pd)(\.\s*|\s+)/, '').trim()

/**
 * Nama supplier yang dikenal: hanya yang ada di data toko yang sedang dibuka
 * (Gading/Palur beda penulisan). Alias katalog dipakai hanya bila namanya ada
 * di data, supaya supplier simulasi tidak menutupi nama asli ACOSYS.
 */
function knownSuppliers(data: TokoData, branch?: Branch) {
  const names = new Set<string>()
  for (const product of data.products)
    if (!branch || product.branch === branch) for (const supplier of product.suppliers) names.add(supplier)
  for (const invoice of data.invoices) if (!branch || invoice.branch === branch) names.add(invoice.supplier)
  // Nama pendek: kata pertama (≥4 huruf) bila hanya dipakai satu supplier,
  // mis. "Lemindo" → "LEMINDO Q-Bond" dari data ACOSYS.
  const firstWord = (name: string) => name.toLowerCase().split(/[\s(/-]+/)[0] ?? ''
  const firstCount = new Map<string, number>()
  for (const name of names) firstCount.set(firstWord(name), (firstCount.get(firstWord(name)) ?? 0) + 1)
  return [...names].map((name) => {
    const short = firstWord(name)
    const extra = short.length >= 4 && short !== name.toLowerCase() && firstCount.get(short) === 1 ? [short] : []
    const plain = withoutCompanyPrefix(name)
    const bare = plain.length >= 4 && plain !== name.toLowerCase() ? [plain] : []
    return {
      name,
      aliases: [...(SUPPLIER_ALIASES[name] ?? []), name.toLowerCase(), ...bare, ...extra].sort((a, b) => b.length - a.length),
    }
  })
}

function findSuppliers(text: string, data: TokoData, branch?: Branch) {
  const lower = text.toLowerCase()
  const found: Array<{ name: string; alias: string }> = []
  for (const supplier of knownSuppliers(data, branch)) {
    const alias = supplier.aliases.find((item) => new RegExp(`\\b${escapeRegex(item)}\\b`).test(lower))
    if (alias) found.push({ name: supplier.name, alias })
  }
  // "Spon ati 9mm dari Kondang Jaya": yang disebut setelah "dari" itulah suppliernya.
  // Nama lain yang ikut cocok (di Gading ada supplier bernama "spon ati") adalah kata barang.
  const named = found.filter((item) => new RegExp(`\\bdari\\s+${escapeRegex(item.alias)}\\b`).test(lower))
  return named.length ? named : found
}

function stripSuppliers(text: string, found: Array<{ alias: string }>) {
  let result = text.toLowerCase()
  for (const item of found) result = result.replace(new RegExp(`\\b${escapeRegex(item.alias)}\\b`, 'g'), ' ')
  return result
}

type Money = { value: number; raw: string; shipping: boolean }

export function parseMoney(text: string): Money[] {
  const lower = text.toLowerCase()
  const pattern = /(rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(rb|ribu|k|jt|juta)?\b/g
  const result: Money[] = []
  for (const match of lower.matchAll(pattern)) {
    const [raw, currency, digits, suffix] = match
    const grouped = /^\d{1,3}([.,]\d{3})+$/.test(digits)
    let value = grouped ? Number(digits.replace(/[.,]/g, '')) : Number(digits.replace(',', '.'))
    if (suffix === 'rb' || suffix === 'ribu' || suffix === 'k') value *= 1000
    if (suffix === 'jt' || suffix === 'juta') value *= 1_000_000
    if (!currency && !grouped && !suffix && value < 1000) continue
    if (!Number.isFinite(value) || value <= 0) continue
    const before = lower.slice(Math.max(0, (match.index ?? 0) - 14), match.index ?? 0)
    result.push({ value, raw, shipping: /ongkir|ongkos/.test(before) })
  }
  return result
}

const UNIT_WORDS: Array<[RegExp, string[]]> = [
  [/^(1\/2\s*lbr|1\/2\s*lembar|setengah\s*lembar)$/, ['1/2 LBR']],
  [/^(lbr|lembar)$/, ['LBR']],
  [/^(mtr|meter|m)$/, ['MTR']],
  [/^(roll|rol)$/, ['ROLL', 'ROL']],
  [/^(kg|kilo|kilogram)$/, ['KG']],
  [/^(krg|karung)$/, ['KRG']],
  [/^(pcs|biji|buah|pc)$/, ['PCS']],
  [/^(pack|pak)$/, ['PACK', 'PAK']],
  [/^bal$/, ['BAL']],
  [/^koli$/, ['KOLI']],
  [/^(dus|box|kardus)$/, ['DUS']],
  [/^(gross|gros)$/, ['GROSS']],
  [/^(gallon|galon)$/, ['GALLON']],
]

function unitFromWord(word: string, product: ProductView) {
  const said = word.trim().toLowerCase()
  const own = [product.purchaseUnit, product.baseUnit]
  // Satuan ACOSYS ditulis bebas ("Biji", "meter", "M"): cocokkan langsung dulu.
  const exact = own.find((unit) => unit.trim().toLowerCase() === said)
  if (exact) return exact
  const entry = UNIT_WORDS.find(([pattern]) => pattern.test(said))
  if (!entry) return null
  const sameGroup = own.find((unit) => entry[0].test(unit.trim().toLowerCase()))
  if (sameGroup) return sameGroup
  return entry[1].find((unit) => own.includes(unit)) ?? entry[1][0]
}

function parseUnitPhrase(text: string) {
  const match = text
    .toLowerCase()
    .match(/(?:per|\/|tiap|setiap)\s*(1\/2\s*(?:lbr|lembar)|setengah\s*lembar|[a-z]+)/)
  return match ? { word: match[1], raw: match[0] } : null
}

const titleCase = (value: string) =>
  value
    .trim()
    .split(/\s+/)
    .map((word) => (word.length <= 3 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
    .join(' ')

/* ---------- pembuat kartu ---------- */

const row = (label: string, value: string, tone?: Row['tone']): Row => ({ label, value, tone })
const stockTone = (product: ProductView): Row['tone'] =>
  product.stockRaw !== undefined ? 'warn' : product.status === 'Habis' ? 'bad' : product.status === 'Hampir habis' ? 'warn' : 'good'
const stockValue = (product: ProductView) =>
  product.stockRaw !== undefined
    ? 'Perlu dicek (catatan ACOSYS minus)'
    : product.stock ? `${qty(product.stock, product.baseUnit)}${product.status === 'Aman' ? '' : ` (${product.status.toLowerCase()})`}` : 'Habis'
const costValue = (product: ProductView, purchase: PurchaseRecord) => per(purchase.basePrice, product.baseUnit)
const fromText = (purchase: PurchaseRecord) => `${purchase.supplier}, ${tgl(purchase.date)}`

/* ---------- setelah info harga / harga jual disimpan ---------- */

export function priceAnalysis(product: ProductView, entryId: string): SavedResult {
  const entry = product.history.find((item) => item.invoice === entryId)
  if (!entry) return { lines: [], cards: [] }
  const previous = product.history.filter((item) => item.invoice !== entryId)[0]
  const rows: Row[] = [row('Harga beli baru', `${costValue(product, entry)} (${entry.supplier})`)]

  if (previous) {
    const diff = entry.basePrice - previous.basePrice
    rows.push(
      row(
        'Dibanding terakhir',
        diff === 0 ? 'Sama' : `${diff > 0 ? 'Naik' : 'Turun'} ${rupiah(Math.abs(Math.round(diff)))}`,
        diff > 0 ? 'warn' : diff < 0 ? 'good' : undefined,
      ),
    )
  }

  const oldMargin = previous ? (product.sellPrice - previous.basePrice) / product.sellPrice : null
  const margin = (product.sellPrice - entry.basePrice) / product.sellPrice
  if (entry.basePrice >= product.sellPrice) {
    const target = oldMargin && oldMargin > 0 ? oldMargin : 0.2
    rows.push(row('Harga jual', `${rupiah(product.sellPrice)} — rugi!`, 'bad'))
    rows.push(row('Saran harga jual', `±${rupiah(roundUp(entry.basePrice / (1 - target)))}`, 'warn'))
  } else if (oldMargin !== null && margin < oldMargin - 0.005) {
    rows.push(row('Harga jual', rupiah(product.sellPrice)))
    rows.push(row('Saran harga jual', `±${rupiah(roundUp(entry.basePrice / (1 - oldMargin)))}`, 'warn'))
  } else {
    rows.push(row('Harga jual', `${rupiah(product.sellPrice)} — aman`, 'good'))
  }

  rows.push(row('Stok', product.status === 'Aman' ? `${stockValue(product)} — belum perlu beli` : `${stockValue(product)} — perlu beli`, stockTone(product)))
  const cheaper = latestPerSupplier(product).find(
    (item) => item.supplier !== entry.supplier && item.basePrice < entry.basePrice,
  )
  if (cheaper) rows.push(row('Lebih murah di', `${cheaper.supplier} ${costValue(product, cheaper)}`, 'good'))
  rows.push(row('ACOSYS', entry.acosysRecorded ? 'Sudah' : 'Belum', entry.acosysRecorded ? 'good' : 'warn'))
  return { lines: ['Tersimpan ✓'], cards: [{ title: product.name, rows }] }
}

export function sellAnalysis(product: ProductView): SavedResult {
  const change = product.sellPriceChange
  if (!change) return { lines: [], cards: [] }
  return {
    lines: ['Tersimpan ✓'],
    cards: [
      {
        title: product.name,
        rows: [
          row('Harga jual lama', rupiah(change.previous)),
          row('Harga jual baru', per(change.sellPrice, product.baseUnit), 'good'),
          row('ACOSYS', change.acosysRecorded ? 'Sudah' : 'Belum — ubah juga ya', change.acosysRecorded ? 'good' : 'warn'),
        ],
      },
    ],
  }
}

/* ---------- mencatat dari chat ---------- */

/** Bila supplier disebut, utamakan barang yang pernah dibeli dari supplier itu. */
function narrowBySupplier(matches: ProductView[], supplier?: string) {
  if (!supplier || matches.length < 2) return matches
  const narrowed = matches.filter((product) => product.suppliers.includes(supplier))
  return narrowed.length ? narrowed : matches
}

/** Baris "sama sejak / sebelumnya" untuk kartu konfirmasi harga baru. */
function storyRows(product: ProductView): Row[] {
  const story = priceStory(product, referenceDate(product.branch))
  if (!story) return []
  return [
    ...(story.since !== story.current ? [row('Sama sejak', tgl(story.since.date))] : []),
    ...(story.before ? [row('Sebelumnya', `${costValue(product, story.before)} (${tgl(story.before.date)})`)] : []),
  ]
}

function inputAnswer(question: string, branch: Branch, data: TokoData, money: Money[], pick?: string): Answer {
  const lower = question.toLowerCase()
  const isSell = /\bjual\b/.test(lower)
  const amount = money.find((item) => !item.shipping)!
  const shipping = money.find((item) => item.shipping)?.value ?? 0
  const suppliers = findSuppliers(question, data, branch)
  const unitPhrase = parseUnitPhrase(question)

  let rest = stripSuppliers(question, suppliers)
  for (const item of money) rest = rest.replace(item.raw, ' ')
  if (unitPhrase) rest = rest.replace(unitPhrase.raw, ' ')
  let newSupplier = ''
  if (!isSell && !suppliers.length) {
    const fromMatch = rest.match(
      /\bdari\s+([a-z][a-z0-9 .&-]*?)(?=\s+(?:harga|hpp|per|ongkir|ongkos|sekarang|jadi)\b|\s*$)/,
    )
    if (fromMatch) {
      newSupplier = titleCase(fromMatch[1])
      rest = rest.replace(fromMatch[0], ' ')
    }
  }
  const tokens = searchTokens(rest).filter((token) => !STOP_WORDS.has(token) && !INPUT_WORDS.has(token))
  const products = data.products.filter((product) => product.branch === branch)
  let matches = pick
    ? products.filter((product) => product.id === pick)
    : tokens.length
      ? products.filter((product) => matchesQuery(product.name, tokens))
      : []
  matches = narrowBySupplier(matches, suppliers[0]?.name)

  if (!matches.length)
    return {
      branch,
      tone: 'warning',
      lines: ['Barangnya belum ketemu.', 'Tulis nama seperti di nota, misal "Busa Ati 9 mm Hitam".'],
      sources: [],
      understood: false,
    }
  if (matches.length > 1) return askWhich(question, branch, matches, tokens)
  const product = matches[0]
  const unit = unitPhrase ? unitFromWord(unitPhrase.word, product) : null
  if (unitPhrase && (!unit || (unit !== product.baseUnit && unit !== product.purchaseUnit)))
    return {
      branch,
      tone: 'warning',
      lines: [
        product.purchaseUnit === product.baseUnit
          ? `Satuannya pakai ${product.baseUnit} ya, Bu.`
          : `Satuannya pakai ${product.purchaseUnit} atau ${product.baseUnit} ya, Bu.`,
      ],
      sources: [],
    }

  if (isSell) {
    const sellUnit = unit ?? product.baseUnit
    const sellPrice = Math.round(sellUnit === product.baseUnit ? amount.value : amount.value / product.conversion)
    const cost = product.latestCost
    if (cost && sellPrice < cost.basePrice)
      return {
        branch,
        tone: 'error',
        lines: ['Tidak bisa disimpan. Harga jual lebih murah dari harga beli.'],
        cards: [
          {
            title: product.name,
            rows: [
              row('Harga jual baru', rupiah(sellPrice), 'bad'),
              row('Harga beli terakhir', `${costValue(product, cost)} (${fromText(cost)})`),
            ],
          },
        ],
        sources: [purchaseSource(cost)],
      }
    return {
      branch,
      lines: ['Ubah harga jual?'],
      cards: [
        {
          title: product.name,
          rows: [
            row('Harga jual lama', rupiah(product.sellPrice)),
            row('Harga jual baru', per(sellPrice, product.baseUnit), 'good'),
            ...(cost ? [row('Harga beli terakhir', costValue(product, cost))] : []),
          ],
        },
      ],
      sources: cost ? [purchaseSource(cost)] : [],
      action: {
        kind: 'sell',
        branch,
        productKey: product.key,
        productName: product.name,
        sellPrice,
        previous: product.sellPrice,
        date: todayISO(),
      },
    }
  }

  const supplier = suppliers[0]?.name ?? newSupplier
  if (!supplier)
    return {
      branch,
      tone: 'warning',
      lines: ['Dari supplier mana, Bu?', 'Tambahkan "dari …" ya.'],
      sources: [],
    }
  const buyUnit = unit ?? product.purchaseUnit
  const base = entryBasePrice(product, buyUnit, amount.value, shipping)
  const previous = product.latestCost
  return {
    branch,
    lines: ['Simpan harga baru?'],
    cards: [
      {
        title: product.name,
        rows: [
          row('Supplier', `${supplier}${suppliers.length ? '' : ' (baru)'}`),
          row('Harga dari supplier', per(amount.value, buyUnit)),
          ...(shipping ? [row('Ongkir', rupiah(shipping))] : []),
          ...(buyUnit !== product.baseUnit || shipping ? [row('Harga beli', per(base, product.baseUnit))] : []),
          ...(previous ? [row('Terakhir', `${costValue(product, previous)} (${fromText(previous)})`)] : []),
          ...storyRows(product),
        ],
      },
    ],
    sources: previous ? [purchaseSource(previous)] : [],
    action: {
      kind: 'price',
      branch,
      productKey: product.key,
      productName: product.name,
      supplier,
      unit: buyUnit,
      unitPrice: amount.value,
      shipping,
      date: todayISO(),
    },
  }
}

/* ---------- pertanyaan tentang barang ---------- */

function productAnswer(question: string, branch: Branch, matches: ProductView[], supplier?: string, words: string[] = []): Answer {
  const q = question.toLowerCase()
  const list = matches.slice(0, 5)
  const cards: Card[] = []
  const sources: Answer['sources'] = []
  const notes = matches.length > list.length ? [`Ada ${matches.length - list.length} barang lain. Tulis nama lebih lengkap ya.`] : []
  const done = (lines: string[] = [], extra: string[] = []): Answer => ({
    branch,
    lines,
    cards,
    notes: [...notes, ...extra],
    sources,
  })

  if (/murah|mahal/.test(q)) {
    for (const product of list) {
      const offers = latestPerSupplier(product)
      cards.push({
        title: product.name,
        sub: offers.length ? 'Harga beli terakhir tiap supplier' : undefined,
        rows: offers.length
          ? offers.map((offer, index) =>
              row(`${offer.supplier}${index === 0 ? ' ✓' : ''} · ${tgl(offer.date)}`, costValue(product, offer), index === 0 ? 'good' : undefined),
            )
          : [row('Harga beli', 'Belum ada')],
      })
      offers.forEach((offer) => sources.push(purchaseSource(offer)))
    }
    return done(list.length === 1 ? ['Yang paling murah diberi tanda ✓.'] : ['Yang paling murah diberi tanda ✓.'])
  }

  if (/banding|selisih|\bvs\b/.test(q) || (/\bbeli\b/.test(q) && /\bjual\b/.test(q))) {
    for (const product of list) {
      const cost = product.latestCost
      if (!cost) {
        cards.push({ title: product.name, rows: [row('Harga jual', per(product.sellPrice, product.baseUnit)), row('Harga beli', 'Belum ada')] })
        continue
      }
      const gap = product.sellPrice - cost.basePrice
      cards.push({
        title: product.name,
        rows: [
          row('Harga jual', per(product.sellPrice, product.baseUnit)),
          row('Harga beli terakhir', `${costValue(product, cost)} (${fromText(cost)})`),
          row('Selisih', `${rupiah(Math.round(gap))} (${pct(gap / product.sellPrice)})`, gap < 0 ? 'bad' : 'good'),
        ],
      })
      sources.push(purchaseSource(cost))
    }
    return done([], [NOT_PROFIT])
  }

  if (/profit|untung|laba|digulung|modal lagi|beli lagi/.test(q)) {
    for (const product of list) {
      const last = product.lastPurchase
      const cost = product.latestCost
      if (!last || !cost) {
        cards.push({ title: product.name, rows: [row('Pembelian', 'Belum ada')] })
        continue
      }
      const sold = product.movements
        .filter((item) => item.type === 'keluar' && item.date >= last.date)
        .reduce((sum, item) => sum + item.baseQuantity, 0)
      const revenue = sold * product.sellPrice
      const restock = sold * cost.basePrice
      cards.push({
        title: product.name,
        sub: `Sejak beli ${tgl(last.date)}`,
        rows: sold
          ? [
              row('Laku', qty(sold, product.baseUnit)),
              row('Uang masuk', rupiah(revenue)),
              row('Untuk beli lagi', `±${rupiah(Math.round(restock))} (${pct(restock / revenue)})`),
              row('Sisa', `±${rupiah(Math.round(revenue - restock))}`, 'good'),
            ]
          : [row('Laku', 'Belum ada')],
      })
      sources.push(purchaseSource(last))
    }
    return done([], [NOT_PROFIT])
  }

  if (/\bisi\b|berapa banyak/.test(q)) {
    for (const product of list) {
      cards.push({
        title: product.name,
        rows: [
          product.conversion === 1 && product.purchaseUnit === product.baseUnit
            ? row('Isi', `Dibeli per ${product.baseUnit}`)
            : row(`1 ${product.purchaseUnit}`, qty(product.conversion, product.baseUnit), 'good'),
        ],
      })
      if (product.lastPurchase) sources.push(purchaseSource(product.lastPurchase))
    }
    return done()
  }

  if (/kapan|datang/.test(q) || /terakhir\s+(mem)?beli|beli\s+terakhir/.test(q)) {
    for (const product of list) {
      const last = product.history.find((item) => item.source === 'Nota' && (!supplier || item.supplier === supplier))
      cards.push({
        title: product.name,
        rows: last
          ? [
              row('Terakhir beli', tgl(last.date), 'good'),
              row('Dari', last.supplier),
              row('Jumlah', qty(last.quantity, last.unit)),
            ]
          : [row('Terakhir beli', `Belum pernah${supplier ? ` dari ${supplier}` : ''}`)],
      })
      if (last) sources.push(purchaseSource(last))
    }
    return done()
  }

  if (/stok|stock|sisa/.test(q)) {
    for (const product of list) {
      const lastMove = product.movements[0]
      cards.push({
        title: product.name,
        rows: [
          row(`Stok ${branch}`, stockValue(product), stockTone(product)),
          row('Batas minimum', qty(product.minStock, product.baseUnit)),
        ],
      })
      if (lastMove) sources.push(movementSource(lastMove))
    }
    return done()
  }

  if (/bulan lalu|sejak|berubah|riwayat|dulu|sebelum|lama/.test(q)) {
    if (matches.length > 1) return askWhich(question, branch, matches, words)
    const product = matches[0]
    const story = priceStory(product, referenceDate(branch))
    if (!story) return { branch, lines: [`${product.name}: belum ada catatan harga beli.`], sources: [] }
    for (const item of [story.current, story.since, story.before, story.lastMonth]) if (item) sources.push(purchaseSource(item))
    return {
      branch,
      lines: storyLines(product, story, /bulan lalu/.test(q)),
      cards: [{ title: product.name, rows: [row('Harga jual sekarang', per(product.sellPrice, product.baseUnit))] }],
      sources: [...new Map(sources.map((item) => [item.label, item])).values()],
    }
  }

  if (supplier || /kemarin/.test(q)) {
    const lines: string[] = []
    for (const product of list) {
      // Harga sama berturut-turut digabung: "23 Agu 2025 – 30 Jul" (bukan tiga baris sama).
      const runs = priceRuns(product.history.filter((item) => !supplier || item.supplier === supplier)).slice(0, 3)
      const other = supplier ? latestPerSupplier(product).find((item) => item.supplier !== supplier) : undefined
      cards.push({
        title: product.name,
        sub: supplier ? `Harga beli dari ${supplier}` : 'Riwayat harga beli',
        rows: [
          ...(runs.length
            ? runs.map((run) => row(supplier ? runLabel(run) : `${runLabel(run)} · ${run[0].supplier}`, costValue(product, run[0])))
            : [row('Harga beli', 'Belum ada')]),
          ...(other ? [row(`Pembanding: ${other.supplier} · ${tgl(other.date)}`, costValue(product, other))] : []),
          row('Harga jual sekarang', per(product.sellPrice, product.baseUnit)),
        ],
      })
      if (list.length === 1 && runs[0]?.length > 1) lines.push(`Masih sama sejak ${tgl(runs[0].at(-1)!.date)}.`)
      runs.flat().forEach((item) => sources.push(purchaseSource(item)))
    }
    return done(lines)
  }

  for (const product of list) {
    const cost = product.latestCost
    cards.push({
      title: product.name,
      rows: [
        row('Harga jual', per(product.sellPrice, product.baseUnit), 'good'),
        row('Harga beli terakhir', cost ? `${costValue(product, cost)} (${fromText(cost)})` : 'Belum ada'),
        row(`Stok ${branch}`, stockValue(product), stockTone(product)),
      ],
    })
    if (cost) sources.push(purchaseSource(cost))
  }
  return done()
}

/* ---------- "A sama B murah mana" ---------- */

function compareAnswer(question: string, branch: Branch, data: TokoData): Answer | null {
  const parts = question.split(/\s+(?:sama|vs\.?|versus|atau|dengan|dan)\s+/i)
  if (parts.length < 2) return null
  const products = data.products.filter((product) => product.branch === branch)
  const sides = parts.slice(0, 2).map((part) => {
    const suppliers = findSuppliers(part, data, branch)
    const supplier = suppliers[0]?.name
    const tokens = searchTokens(stripSuppliers(part, suppliers)).filter((token) => !STOP_WORDS.has(token))
    const candidates = products.filter(
      (product) =>
        (!tokens.length || matchesQuery(product.name, tokens)) &&
        (!supplier || product.history.some((item) => item.supplier === supplier)),
    )
    return { supplier, tokens, candidates }
  })
  // Bandingkan barang sejenis: pakai kategori dari sisi yang paling spesifik.
  const specific = [...sides].filter((side) => side.candidates.length).sort((a, b) => a.candidates.length - b.candidates.length)[0]
  const categories = new Set(specific?.candidates.map((product) => product.category))
  const resolved = sides.map(({ supplier, tokens, candidates }) => {
    const sameKind = candidates.filter((product) => categories.has(product.category))
    const offers = (sameKind.length ? sameKind : candidates)
      .flatMap((product) => latestPerSupplier(product, supplier).map((offer) => ({ product, offer })))
      .sort((a, b) => a.offer.basePrice - b.offer.basePrice)
    return {
      label: [titleCase(tokens.join(' ')), supplier ? `(${supplier})` : ''].filter(Boolean).join(' '),
      empty: !tokens.length && !supplier,
      best: offers[0],
    }
  })
  if (resolved.some((item) => item.empty)) return null
  const sources: Answer['sources'] = []
  const [a, b] = resolved
  let winner = ''
  if (a.best && b.best && a.best.product.baseUnit === b.best.product.baseUnit) {
    const diff = a.best.offer.basePrice - b.best.offer.basePrice
    winner = diff === 0 ? '' : diff < 0 ? a.label : b.label
  }
  const cards: Card[] = resolved.map((item) => {
    if (!item.best) return { title: item.label, rows: [row('Data', 'Belum ada')] }
    const { product, offer } = item.best
    sources.push(purchaseSource(offer))
    return {
      title: `${item.label}${winner === item.label ? ' ✓' : ''}`,
      rows: [
        row('Barang', product.name),
        row('Harga beli', costValue(product, offer), winner === item.label ? 'good' : undefined),
        row('Dari', fromText(offer)),
      ],
    }
  })
  const lines =
    a.best && b.best
      ? a.best.product.baseUnit !== b.best.product.baseUnit
        ? ['Satuannya beda, jadi tidak bisa dibandingkan langsung.']
        : winner
          ? [`Lebih murah: ${winner}, beda ${rupiah(Math.abs(Math.round(a.best.offer.basePrice - b.best.offer.basePrice)))}.`]
          : ['Harganya sama.']
      : []
  return { branch, lines, cards, sources }
}

/* ---------- pertanyaan tentang supplier ---------- */

function supplierAnswer(question: string, branch: Branch, data: TokoData, supplier: string): Answer {
  const q = question.toLowerCase()
  const invoices = data.invoices
    .filter((invoice) => invoice.branch === branch && invoice.supplier === supplier)
    .sort((a, b) => b.date.localeCompare(a.date))
  if (!invoices.length) return { branch, lines: [`Belum ada nota dari ${supplier}.`], sources: [] }
  const source = (invoice: (typeof invoices)[number]) => ({
    label: `Nota ${invoice.number} • ${tgl(invoice.date)}`,
    to: invoiceLink(invoice.id),
  })

  if (/bayar|lunas|tagihan|hutang|utang|tempo/.test(q)) {
    const open = invoices.filter((invoice) => invoice.status !== 'Lunas')
    if (!open.length) {
      const lastPaid = invoices.find((invoice) => invoice.paidDates.length)
      return {
        branch,
        lines: ['Sudah lunas semua ✓'],
        cards: lastPaid
          ? [{ title: supplier, rows: [row('Terakhir bayar', tgl(lastPaid.paidDates.at(-1)!), 'good'), row('Nota', lastPaid.number)] }]
          : [],
        sources: lastPaid ? [source(lastPaid)] : [],
      }
    }
    const total = open.reduce((sum, invoice) => sum + invoice.remainingBalance, 0)
    return {
      branch,
      tone: 'warning',
      lines: [`Belum lunas: ${open.length} nota.`],
      cards: [
        {
          title: supplier,
          sub: `Total sisa ${rupiah(total)}`,
          rows: open.map((invoice) => row(`${invoice.number} · tempo ${tgl(invoice.dueDate)}`, rupiah(invoice.remainingBalance), 'warn')),
        },
      ],
      sources: open.map(source),
    }
  }

  const recent = invoices.slice(0, 3)
  return {
    branch,
    lines: [`Barang ${supplier} terakhir datang ${tgl(recent[0].date)}.`],
    cards: [
      {
        title: supplier,
        sub: 'Barang datang',
        rows: recent.map((invoice) => row(`${tgl(invoice.date)} · ${invoice.items.length} barang`, invoice.status)),
      },
    ],
    sources: recent.map(source),
  }
}

/* ---------- jawaban utama ---------- */

export function answerQuestion(question: string, currentBranch: Branch, data: TokoData, pick?: string): Answer {
  const q = question.toLowerCase()
  const branch: Branch = /\bgading\b/.test(q) ? 'Gading' : /\bpalur\b/.test(q) ? 'Palur' : currentBranch
  const products = data.products.filter((product) => product.branch === branch)
  const invoices = data.invoices.filter((invoice) => invoice.branch === branch)

  const money = parseMoney(question)
  const wantsInput =
    money.some((item) => !item.shipping) &&
    (/\b(catat|catatkan|input|masukkan|masukin|tambah|tambahkan|update|simpan|ubah|ganti|jadi|jadikan|naik|turun|baru|sekarang)\b/.test(q) ||
      /harga\s+(beli|jual|baru)|\bhpp\b/.test(q))
  if (wantsInput) return inputAnswer(question, branch, data, money, pick)

  const suppliers = findSuppliers(question, data, branch)
  if (/murah|mahal/.test(q)) {
    const compared = compareAnswer(question, branch, data)
    if (compared) return compared
  }

  const withoutPack = question.replace(
    /\b(satu|1)\s+(koli|pack|pak|roll|rol|bal|lbr|lembar|meter|mtr|kg|krg|karung|dus|gross|pcs|gallon|galon)\b/gi,
    ' ',
  )
  const tokens = searchTokens(stripSuppliers(withoutPack, suppliers)).filter((token) => !STOP_WORDS.has(token))
  const found = pick
    ? products.filter((product) => product.id === pick)
    : tokens.length
      ? products.filter((product) => matchesQuery(product.name, tokens))
      : []
  const matches = narrowBySupplier(found, suppliers[0]?.name)
  if (matches.length) return productAnswer(question, branch, matches, suppliers[0]?.name, tokens)
  if (suppliers.length && !tokens.length) return supplierAnswer(question, branch, data, suppliers[0].name)

  if (/\buang\b|saldo|\bkas\b|cashflow|cash flow|\bduit\b/.test(q)) {
    const month = referenceDate(branch).slice(0, 7)
    const accounts = data.accounts.filter((account) => account.branch === branch)
    const total = accounts.reduce((sum, account) => sum + account.balance, 0)
    const incoming = data.income
      .filter((item) => item.branch === branch && item.date.startsWith(month))
      .reduce((sum, item) => sum + item.amount, 0)
    const outgoing = data.payments
      .filter((item) => item.branch === branch && item.date.startsWith(month))
      .reduce((sum, item) => sum + item.amount, 0)
    // Data ACOSYS: yang tercatat hanya penjualan dan nota belanja. Saldo kas/bank
    // tidak ada di ACOSYS, jadi tidak ditampilkan (tidak dikarang).
    if (isAcosys())
      return {
        branch,
        lines: [],
        cards: [
          {
            title: `Uang ${branch}`,
            rows: [
              row(`Penjualan ${monthYear(month)}`, rupiah(incoming), 'good'),
              row(`Belanja ke supplier ${monthYear(month)}`, rupiah(outgoing), 'warn'),
            ],
          },
        ],
        notes: ['Dari catatan ACOSYS. Saldo kas & bank tidak dicatat di ACOSYS.'],
        sources: [{ label: `Buku Uang • ${monthYear(month)}`, to: '/app/buku-uang' }],
      }
    return {
      branch,
      lines: [],
      cards: [
        {
          title: `Uang ${branch}`,
          rows: [
            row('Uang tercatat', rupiah(total), 'good'),
            row(`Masuk ${monthYear(month)}`, rupiah(incoming), 'good'),
            row(`Bayar supplier ${monthYear(month)}`, rupiah(outgoing), 'warn'),
          ],
        },
      ],
      notes: ['Uang tunai di laci belum termasuk.'],
      sources: [{ label: `Buku Uang • ${monthYear(month)}`, to: '/app/buku-uang' }],
    }
  }

  if (/laris|laku|kelarisan|klasifikasi|klaster/.test(q)) {
    const since = new Date(`${referenceDate(branch)}T12:00:00`)
    since.setDate(since.getDate() - 30)
    const from = since.toISOString().slice(0, 10)
    const ranked = products
      .map((product) => {
        const sales = product.movements.filter((item) => item.type === 'keluar' && item.date >= from)
        const sold = sales.reduce((sum, item) => sum + item.baseQuantity, 0)
        return { product, sold, value: sold * product.sellPrice, lastSale: sales[0] }
      })
      .sort((a, b) => b.value - a.value)
    const top = ranked.filter((item) => item.sold > 0).slice(0, 5)
    const slow = ranked.filter((item) => item.sold === 0).slice(0, 3)
    return {
      branch,
      lines: [],
      cards: [
        { title: 'Paling laris', sub: '30 hari terakhir', rows: top.map(({ product, sold }) => row(product.name, qty(sold, product.baseUnit), 'good')) },
        ...(slow.length ? [{ title: 'Belum laku', rows: slow.map(({ product }) => row(product.name, `stok ${qty(product.stock, product.baseUnit)}`)) }] : []),
      ],
      sources: top.filter((item) => item.lastSale).map(({ lastSale }) => movementSource(lastSale!)),
    }
  }

  if (/hampir habis|menipis|stok rendah|habis|minimum|rekomendasi beli|perlu beli/.test(q)) {
    // Stok minus di ACOSYS bukan tanda harus beli: catatannya belum lengkap.
    const unclear = products.filter((product) => product.stockRaw !== undefined).length
    const low = products
      .filter((product) => product.status !== 'Aman' && product.stockRaw === undefined)
      .sort((a, b) => a.stock / Math.max(1, a.minStock) - b.stock / Math.max(1, b.minStock))
    return {
      branch,
      tone: low.length ? 'warning' : undefined,
      lines: low.length ? [`${low.length} barang perlu dibeli di ${branch}.`] : ['Stok aman semua ✓'],
      cards: low.length
        ? [{ title: 'Perlu dibeli', rows: low.slice(0, 8).map((product) => row(product.name, stockValue(product), stockTone(product))) }]
        : [],
      notes: [
        ...(low.length > 8 ? [`Ada ${low.length - 8} barang lain.`] : []),
        ...(unclear ? [`${unclear} barang stoknya perlu dicek (catatan ACOSYS minus).`] : []),
      ],
      sources: low
        .slice(0, 8)
        .filter((product) => product.movements[0])
        .map((product) => movementSource(product.movements[0])),
    }
  }

  if (/\bbeli\b.*\bjual\b|\bjual\b.*\bbeli\b|banding|selisih/.test(q)) {
    const tight = products
      .filter((product) => product.latestCost)
      .map((product) => ({ product, cost: product.latestCost!, gap: (product.sellPrice - product.latestCost!.basePrice) / product.sellPrice }))
      .sort((a, b) => a.gap - b.gap)
      .slice(0, 5)
    return {
      branch,
      lines: tight.length ? ['Barang dengan selisih paling tipis:'] : ['Belum ada harga beli tercatat.'],
      cards: tight.length
        ? [{ title: 'Selisih jual − beli', rows: tight.map(({ product, gap }) => row(product.name, pct(gap), gap < 0.12 ? 'warn' : undefined)) }]
        : [],
      notes: tight.length ? ['Sebut nama barangnya untuk detail.', NOT_PROFIT] : [],
      sources: tight.map(({ cost }) => purchaseSource(cost)),
    }
  }

  if (/belum lunas|belum bayar|belum dibayar|tagihan/.test(q)) {
    const open = invoices.filter((invoice) => invoice.status !== 'Lunas')
    const remaining = open.reduce((sum, invoice) => sum + invoice.remainingBalance, 0)
    return {
      branch,
      lines: [open.length ? `${open.length} nota belum lunas.` : 'Semua nota sudah lunas ✓'],
      cards: open.length
        ? [
            {
              title: 'Belum lunas',
              sub: `Total sisa ${rupiah(remaining)}`,
              rows: open.map((invoice) => row(invoice.supplier, rupiah(invoice.remainingBalance), 'warn')),
            },
          ]
        : [],
      sources: open.map((invoice) => ({
        label: `${invoice.supplier} • ${invoice.number}`,
        to: invoiceLink(invoice.id),
      })),
    }
  }

  if (/transfer|qris|masuk hari|pemasukan/.test(q)) {
    const today = referenceDate(branch)
    const items = data.income.filter(
      (item) => item.branch === branch && item.date === today && (q.includes('qris') ? item.method === 'QRIS' : true),
    )
    const total = items.reduce((sum, item) => sum + item.amount, 0)
    return {
      branch,
      lines: items.length ? [] : ['Belum ada uang masuk hari ini.'],
      cards: items.length
        ? [{ title: 'Uang masuk hari ini', rows: [...items.map((item) => row(item.method, rupiah(item.amount))), row('Total', rupiah(total), 'good')] }]
        : [],
      sources: items.map((item) => ({ label: `${item.method} • ${tgl(item.date)}`, to: '/app/buku-uang' })),
    }
  }

  if (/modal|di bawah|rugi/.test(q)) {
    const under = products.filter((product) => product.latestCost && product.sellPrice < product.latestCost.basePrice)
    return {
      branch,
      tone: under.length ? 'warning' : undefined,
      lines: [under.length ? 'Barang ini dijual rugi:' : 'Tidak ada barang yang dijual rugi ✓'],
      cards: under.length
        ? [{ title: 'Dijual rugi', rows: under.map((product) => row(product.name, `jual ${rupiah(product.sellPrice)}`, 'bad')) }]
        : [],
      sources: under.map((product) => purchaseSource(product.latestCost!)),
    }
  }

  if (q.includes('acosys')) {
    const notRecorded = invoices.filter((invoice) => !invoice.acosysRecorded)
    return {
      branch,
      lines: [notRecorded.length ? `${notRecorded.length} nota belum masuk ACOSYS.` : 'Semua nota sudah di ACOSYS ✓'],
      sources: notRecorded.map((invoice) => ({ label: `Nota ${invoice.number} • ${tgl(invoice.date)}`, to: invoiceLink(invoice.id) })),
    }
  }

  if (suppliers.length) return supplierAnswer(question, branch, data, suppliers[0].name)

  const productish = ['harga', 'stok', 'beli', 'supplier', 'murah', 'kapan', 'isi'].some((word) => q.includes(word))
  return {
    branch,
    lines: productish && tokens.length
      ? [`"${tokens.join(' ')}" belum ketemu.`, 'Coba tulis nama barang seperti di nota.']
      : ['Maaf, belum paham.', 'Coba tekan salah satu contoh di atas.'],
    sources: [],
    understood: false,
  }
}

/* ---------- hasil AI → kalimat baku ---------- */

/** Formulir dari /api/ask (AI hanya mengisi ini; angka tetap dihitung di app). */
export type AiIntent = {
  intent: string
  barang: string | null
  supplier: string | null
  harga: number | null
  satuan: string | null
  ongkir: number | null
  periode: 'bulan_lalu' | 'riwayat' | null
  cabang: Branch | null
}

/**
 * Ubah formulir AI menjadi kalimat yang dipahami mesin aturan. Harga diambil
 * dari kalimat asli Ibu bila ada (parser lokal lebih bisa dipercaya).
 */
export function canonicalQuestion(ai: AiIntent, original: string): string | null {
  const money = parseMoney(original)
  const price = money.find((item) => !item.shipping)?.value ?? ai.harga
  const shipping = money.find((item) => item.shipping)?.value ?? ai.ongkir
  const unit = ai.satuan?.toLowerCase().replace(/^(se|per\s*)/, '').trim() || null
  const item = ai.barang?.trim() || ''
  const from = ai.supplier ? ` dari ${ai.supplier}` : ''
  const branch = ai.cabang ? ` ${ai.cabang}` : ''
  const rupiahText = (value: number) => `Rp ${Math.round(value).toLocaleString('id-ID')}`
  switch (ai.intent) {
    case 'harga_riwayat':
      return item ? `Harga ${item}${from} ${ai.periode === 'bulan_lalu' ? 'bulan lalu' : 'riwayat'}${branch}` : null
    case 'harga':
      return item ? `${item}${branch}` : null
    case 'stok':
      return item ? `Stok ${item}${branch}` : null
    case 'termurah':
      return item ? `${item} paling murah dari mana${branch}` : null
    case 'catat_harga_beli':
      if (!item || !price) return null
      return `Catat harga ${item}${from} ${rupiahText(price)}${unit ? ` per ${unit}` : ''}${shipping ? ` ongkir ${rupiahText(shipping)}` : ''}${branch}`
    case 'ubah_harga_jual':
      return item && price ? `Ubah harga jual ${item} jadi ${rupiahText(price)}${unit ? ` per ${unit}` : ''}${branch}` : null
    case 'hampir_habis':
      return `Apa yang hampir habis?${branch}`
    case 'laris':
      return `Barang apa yang laris?${branch}`
    case 'uang':
      return `Uang ada berapa?${branch}`
    case 'pemasukan':
      return `Pemasukan hari ini${branch}`
    case 'barang_datang':
      return ai.supplier ? `Barang ${ai.supplier} datang kapan?${branch}` : null
    default:
      return null
  }
}
