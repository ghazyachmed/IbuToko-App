import { afterEach, describe, expect, it } from 'vitest'
import { dataAge, setDataSource } from '../src/lib/data-source'
import { invoiceStatus, monthYear } from '../src/lib/toko-types'

const meta = (asOf: string) => ({ database: 'x', asOf, since: '2025-10-23', products: 1, negativeStock: 0, futureDated: 0 })

describe('invoiceStatus (Beranda dan Buku Besar harus sama)', () => {
  it('nota Rp 0 tidak punya utang → Lunas, bukan "belum bayar"', () => {
    expect(invoiceStatus(0, 0)).toBe('Lunas')
  })
  it('belum ada bayaran → Belum Bayar', () => {
    expect(invoiceStatus(0, 1000)).toBe('Belum Bayar')
  })
  it('sebagian dibayar → Sebagian', () => {
    expect(invoiceStatus(400, 600)).toBe('Sebagian')
  })
  it('dibayar penuh → Lunas', () => {
    expect(invoiceStatus(1000, 0)).toBe('Lunas')
  })
})

describe('dataAge (keterangan tanggal data di Beranda)', () => {
  afterEach(() => setDataSource({ kind: 'simulasi' }))

  it('data simulasi diberi label jelas', () => {
    expect(dataAge('Gading', '2026-11-30')).toEqual({ label: 'Data simulasi', ago: null, stale: false })
  })
  it('data ACOSYS lama: tanggal + umur, ditandai perlu diperbarui', () => {
    setDataSource({ kind: 'acosys', asOf: '2026-10-27', exportedAt: 'x', branches: { Gading: meta('2026-10-23'), Palur: meta('2026-10-27') } })
    expect(dataAge('Gading', '2026-11-30')).toEqual({ label: 'Data per 23 Okt', ago: '38 hari lalu', stale: true })
    expect(dataAge('Palur', '2026-11-30')).toEqual({ label: 'Data per 27 Okt', ago: '34 hari lalu', stale: true })
  })
  it('data baru tidak ditandai', () => {
    setDataSource({ kind: 'acosys', asOf: '2026-11-29', exportedAt: 'x', branches: { Gading: meta('2026-11-29') } })
    expect(dataAge('Gading', '2026-11-30')).toEqual({ label: 'Data per 29 Nov', ago: 'kemarin', stale: false })
    expect(dataAge('Gading', '2026-11-29')).toEqual({ label: 'Data per 29 Nov', ago: 'hari ini', stale: false })
  })
  it('tahun ditulis bila data dari tahun lalu', () => {
    setDataSource({ kind: 'acosys', asOf: '2025-12-28', exportedAt: 'x', branches: { Gading: meta('2025-12-28') } })
    expect(dataAge('Gading', '2026-01-05')).toEqual({ label: 'Data per 28 Des 2025', ago: '8 hari lalu', stale: true })
  })
  it('lebih dari 7 hari baru ditandai', () => {
    setDataSource({ kind: 'acosys', asOf: '2026-11-23', exportedAt: 'x', branches: { Gading: meta('2026-11-23') } })
    expect(dataAge('Gading', '2026-11-30').stale).toBe(false)
    expect(dataAge('Gading', '2026-12-01').stale).toBe(true)
  })
})

describe('monthYear (pengganti "bulan ini")', () => {
  it('menulis nama bulan data, bukan "bulan ini" (data Oktober dibuka di November)', () => {
    expect(monthYear('2026-10-23')).toBe('Okt 2026')
    expect(monthYear('2026-11')).toBe('Nov 2026')
  })
})
