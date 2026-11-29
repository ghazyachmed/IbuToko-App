import { describe, expect, it } from 'vitest'
import { validateRecord } from '../worker/records'
import { FakeRepo, TODAY } from './helpers'

const base = { id: 'R1', branch: 'Gading', date: '2026-10-20' }

describe('validateRecord', () => {
  it('menolak jenis yang tidak dikenal', async () => {
    expect((await validateRecord('hapus_semua', { ...base }, new FakeRepo(), TODAY)).ok).toBe(false)
  })
  it('menolak cabang di luar Gading/Palur (anti suntik data)', async () => {
    const out = await validateRecord('payment', { ...base, branch: 'Nonongan', invoiceId: 'I1', amount: 1, method: 'Tunai', proofName: 'x' }, new FakeRepo(), TODAY)
    expect(out.ok).toBe(false)
  })
  it('menolak tanggal masa depan', async () => {
    const out = await validateRecord('price', { ...base, date: '2027-01-01', productKey: 'lem', supplier: 'A', unit: 'biji', unitPrice: 1, shipping: 0 }, new FakeRepo(), TODAY)
    expect(out).toMatchObject({ ok: false, message: 'Tanggal tidak valid.' })
  })
  it('pembayaran melebihi nilai nota ditolak', async () => {
    const repo = new FakeRepo({ invoices: { I1: { branch: 'Gading', total: 1000 } } })
    const out = await validateRecord('payment', { ...base, invoiceId: 'I1', amount: 2000, method: 'Tunai', proofName: 'x.jpg' }, repo, TODAY)
    expect(out).toMatchObject({ ok: false, message: 'Jumlah melebihi nilai nota.' })
  })
  it('pembayaran sah dibulatkan dan disimpan', async () => {
    const repo = new FakeRepo({ invoices: { I1: { branch: 'Gading', total: 1000 } } })
    const out = await validateRecord('payment', { ...base, invoiceId: 'I1', amount: 999.6, method: 'Tunai', proofName: 'x.jpg' }, repo, TODAY)
    expect(out.ok).toBe(true)
    if (out.ok) expect(out.record.payload.amount).toBe(1000)
  })
  it('harga jual di bawah harga beli terakhir ditolak', async () => {
    const repo = new FakeRepo({ costs: { 'Gading|lemfox': { date: '2026-09-01', basePrice: 46000 } } })
    const out = await validateRecord('sell_price', { ...base, productKey: 'lemfox', sellPrice: 40000, previous: 53000 }, repo, TODAY)
    expect(out).toMatchObject({ ok: false, message: 'Harga jual di bawah harga beli terakhir.' })
  })
  it('harga jual rendah diterima bila ada info harga app yang lebih baru', async () => {
    const repo = new FakeRepo({ costs: { 'Gading|lemfox': { date: '2026-09-01', basePrice: 46000 } }, priceSince: new Set(['Gading|lemfox']) })
    const out = await validateRecord('sell_price', { ...base, productKey: 'lemfox', sellPrice: 40000, previous: 53000 }, repo, TODAY)
    expect(out.ok).toBe(true)
  })
  it('barang tak dikenal pada harga jual ditolak', async () => {
    const out = await validateRecord('sell_price', { ...base, productKey: 'hantu', sellPrice: 10, previous: 20 }, new FakeRepo({ costs: {} }), TODAY)
    expect(out).toMatchObject({ ok: false, message: 'Barang tidak ditemukan.' })
  })
})
