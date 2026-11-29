import { describe, expect, it } from 'vitest'
import { buildDataText, buildRecordsText, TtlCache } from '../worker/data'

describe('buildDataText', () => {
  it('kosong bila belum ada snapshot', () => {
    expect(buildDataText({ snapshot: [], products: [], invoices: [], payments: [], income: [], accounts: [] })).toBeNull()
  })
  it('menyusun JSON valid dan menyisipkan items mentah tanpa parse ulang', () => {
    const text = buildDataText({
      snapshot: [{ branch: 'Gading', as_of: '2026-10-23', since: '2025-10-23', source_db: 'x', products: 1, negative_stock: 0, future_dated: 0 }],
      products: [{ detail_json: '{"id":"p1","name":"Lem"}' }],
      invoices: [{ id: 'i1', branch: 'Gading', number: 'B/1', date: '2026-10-01', due_date: '2026-10-31', supplier: 'A', total: 5000, items_json: '[{"product":"Lem"}]' }],
      payments: [], income: [], accounts: [],
    })!
    const parsed = JSON.parse(text)
    expect(parsed.meta.asOf).toBe('2026-10-23')
    expect(parsed.invoices[0].items[0].product).toBe('Lem')
    expect(parsed.products[0].name).toBe('Lem')
  })
})

describe('buildRecordsText', () => {
  it('mengelompokkan payload mentah per jenis', () => {
    const text = buildRecordsText([{ group: 'prices', payload_json: '{"id":"a"}' }, { group: 'payments', payload_json: '{"id":"b"}' }])
    const parsed = JSON.parse(text)
    expect(parsed.prices).toHaveLength(1)
    expect(parsed.payments[0].id).toBe('b')
    expect(parsed.sells).toEqual([])
  })
})

describe('TtlCache', () => {
  it('kedaluwarsa setelah TTL', () => {
    let now = 0
    const cache = new TtlCache<string>(100, () => now)
    cache.set('x')
    expect(cache.get()).toBe('x')
    now = 150
    expect(cache.get()).toBeNull()
  })
})
