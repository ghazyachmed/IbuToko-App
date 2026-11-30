import { afterEach, describe, expect, it } from 'vitest'
import { matchesQuery } from '../src/lib/catalog'
import { setDataSource } from '../src/lib/data-source'
import { answerQuestion } from '../src/lib/tanya-data'
import type { Branch, InvoiceView, ProductView, PurchaseRecord, TokoData } from '../src/lib/toko-types'

// Nama barang & supplier persis gaya ACOSYS: "Busa Ati 0,9 hitam" (0,9 cm = 9 mm),
// supplier "PT Kondang Jaya" di Gading tetapi "KONDANG JAYA" di Palur.
const buy = (supplier: string, date: string, unitPrice: number, invoice: string): PurchaseRecord => ({
  date, source: 'Nota', invoice, supplier, quantity: 10, unit: 'LBR', unitPrice, shipping: 0, basePrice: unitPrice, acosysRecorded: true,
})
const product = (branch: Branch, name: string, history: PurchaseRecord[]): ProductView => ({
  id: `${branch}-${name}`, branch, key: name.toLowerCase(), name, category: 'Busa', baseUnit: 'LBR', purchaseUnit: 'LBR',
  conversion: 1, sellPrice: 20000, sellPriceChange: null, supplier: history[0]?.supplier ?? '',
  suppliers: [...new Set(history.map((item) => item.supplier))], minStock: 0, stock: 5, status: 'Aman', totalIn: 10, totalOut: 5,
  lastPurchase: history[0] ?? null, latestCost: history[0] ?? null, history, movements: [], simulated: false,
})
const invoice = (branch: Branch, number: string, supplier: string, date: string, total: number): InvoiceView => ({
  id: `${branch}-${number}`, branch, number, date, dueDate: date, supplier, status: 'Lunas', acosysRecorded: true, total,
  amountPaid: total, remainingBalance: 0, paidDates: [date], items: [], simulated: false,
})

const data: TokoData = {
  products: [
    // Harga dari Kondang Jaya sama tiga kali (persis data ACOSYS Palur).
    product('Palur', 'Busa Ati 0,9 hitam', [
      buy('KONDANG JAYA', '2026-07-30', 74250, 'PL-1'),
      buy('PT.ALTA JAYA', '2026-05-01', 76000, 'PL-0'),
      buy('KONDANG JAYA', '2026-03-09', 74250, 'PL-3'),
      buy('KONDANG JAYA', '2025-08-23', 74250, 'PL-4'),
      buy('KONDANG JAYA', '2025-05-02', 70000, 'PL-5'),
    ]),
    product('Palur', 'Busa Ati 0,4 hitam', [buy('KONDANG JAYA', '2026-07-30', 7000, 'PL-1')]),
    product('Palur', 'busa ati 10 mm', [buy('KONDANG JAYA', '2026-03-09', 14000, 'PL-2')]),
    // Di Gading ada supplier yang namanya persis "spon ati" (ACOSYS asli).
    product('Gading', 'Busa Ati 0,9 hitam', [buy('spon ati', '2022-09-08', 72000, 'GD-9'), buy('Alta jaya', '2026-02-11', 9000, 'GD-0')]),
    product('Gading', 'Busa ati 1 cm', [buy('PT Kondang Jaya', '2026-06-24', 15000, 'GD-1')]),
  ],
  invoices: [
    invoice('Palur', 'PL-1', 'KONDANG JAYA', '2026-07-30', 195000),
    invoice('Gading', 'GD-1', 'PT Kondang Jaya', '2026-06-24', 150000),
  ],
  payments: [],
  income: [],
  accounts: [],
}
const text = (answer: unknown) => JSON.stringify(answer)

describe('ukuran tebal di nama barang (mm = cm × 10)', () => {
  it('"9mm" cocok dengan "0,9" (cm, gaya ACOSYS)', () => {
    expect(matchesQuery('Busa Ati 0,9 hitam', 'busa ati 9mm')).toBe(true)
    expect(matchesQuery('Busa Ati 0,9 hitam', 'busa ati 9 mili')).toBe(true)
  })
  it('"1 cm" cocok dengan "10 mm", "20 mm" dengan "2 cm"', () => {
    expect(matchesQuery('busa ati 10 mm', 'busa ati 1 cm')).toBe(true)
    expect(matchesQuery('Busa ati 2 cm', 'busa ati 20mm')).toBe(true)
  })
  it('ukuran beda tidak ikut cocok', () => {
    expect(matchesQuery('Busa Ati 0,4 hitam', 'busa ati 9mm')).toBe(false)
    expect(matchesQuery('busa ati 10 mm', 'busa ati 9mm')).toBe(false)
    expect(matchesQuery('Busa Ati 0,9 hitam', 'busa ati 10mm')).toBe(false)
  })
})

describe('Tanya & Catat: kalimat Ibu sehari-hari', () => {
  it('Palur: "Spon ati 9mm dari Kondang Jaya kemarin harga berapa" → harga Busa Ati 0,9 dari Kondang Jaya', () => {
    const answer = answerQuestion('Spon ati 9mm dari Kondang Jaya itu kemarin harga berapa ya', 'Palur', data)
    expect(text(answer)).not.toContain('Belum ada nota')
    expect(text(answer)).toContain('Busa Ati 0,9 hitam')
    expect(text(answer)).toContain('74.250')
    expect(text(answer)).not.toContain('busa ati 10 mm')
  })
  it('harga yang sama berturut-turut digabung jadi satu rentang: "23 Agu 2025 – 30 Jul … masih sama"', () => {
    const answer = answerQuestion('Spon ati 9mm dari Kondang Jaya itu kemarin harga berapa ya', 'Palur', data)
    const rows = answer.cards![0].rows
    const same = rows.filter((item) => item.value.includes('74.250'))
    expect(same).toHaveLength(1)
    // Spasi di dalam tanggal tidak boleh patah (spasi tak-terputus); patah hanya di " – ".
    expect(same[0].label.replace(/\u00a0/g, ' ')).toMatch(/^23 Agu 2025 – 30 Jul/)
    expect(same[0].label).toContain('23\u00a0Agu\u00a02025')
    expect(rows.some((item) => item.value.includes('70.000'))).toBe(true) // harga sebelumnya tetap ada
    expect(answer.lines.join(' ')).toContain('Masih sama sejak 23 Agu 2025')
  })
  it('Gading: "Kondang Jaya" dikenali walau di ACOSYS tertulis "PT Kondang Jaya"', () => {
    const answer = answerQuestion('harga busa ati 1 cm dari kondang jaya', 'Gading', data)
    expect(text(answer)).toContain('15.000')
    expect(text(answer)).not.toContain('Belum ada nota')
  })
  it('Gading: supplier setelah "dari" yang dipakai, bukan supplier bernama "spon ati"', () => {
    const answer = answerQuestion('Spon ati 9mm dari Kondang Jaya itu kemarin harga berapa ya', 'Gading', data)
    expect(text(answer)).toContain('Harga beli dari PT Kondang Jaya')
    expect(text(answer)).toContain('Belum ada')
    expect(text(answer)).not.toContain('Harga beli dari spon ati')
  })
  it('Gading: tanya nota supplier tanpa "PT" tetap ketemu', () => {
    const answer = answerQuestion('nota kondang jaya', 'Gading', data)
    expect(text(answer)).not.toContain('Belum ada nota')
    expect(text(answer)).toContain('GD-1')
  })
})

describe('"Uang ada berapa?" dengan data ACOSYS: hanya yang benar-benar dicatat', () => {
  const meta = (asOf: string) => ({ database: 'x', asOf, since: '2025-10-23', products: 1, negativeStock: 0, futureDated: 0 })
  afterEach(() => setDataSource({ kind: 'simulasi' }))
  const money: TokoData = {
    ...data,
    income: [{ id: 'J1', branch: 'Gading', date: '2026-10-05', customer: 'Penjualan toko (40 nota)', method: 'Penjualan', amount: 1_000_000, reference: 'ACOSYS', accountId: 'gading-cash', simulated: false }],
    payments: [{ id: 'P1', branch: 'Gading', invoiceId: 'Gading-GD-1', date: '2026-10-06', amount: 400_000, method: 'Tunai', proofName: 'Tercatat di ACOSYS', proofUrl: null, acosysRecorded: true, simulated: false }],
    accounts: [{ id: 'gading-cash', branch: 'Gading', name: 'Kas tercatat ACOSYS', openingBalance: 0, balance: 600_000, simulated: false }],
  }
  it('tidak mengarang saldo kas atau "uang di laci"', () => {
    setDataSource({ kind: 'acosys', asOf: '2026-10-23', exportedAt: 'x', branches: { Gading: meta('2026-10-23') } })
    const answer = answerQuestion('Uang ada berapa?', 'Gading', money)
    expect(text(answer)).not.toContain('laci')
    expect(text(answer)).not.toContain('Uang tercatat')
    expect(text(answer)).toContain('Penjualan Okt 2026')
    expect(text(answer)).toContain('1.000.000')
    expect(text(answer)).toContain('Belanja ke supplier Okt 2026')
    expect(text(answer)).toContain('Saldo kas & bank tidak dicatat di ACOSYS')
  })
})
