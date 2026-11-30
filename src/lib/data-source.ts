import { type Branch, shortDate, todayISO } from './toko-types'

/**
 * Asal data yang sedang dipakai app.
 * - 'simulasi': data sintetis di bundle (default, dan SELALU di produksi).
 * - 'acosys'  : snapshot data asli ACOSYS, hanya di dev server lokal
 *   (dilayani dari luar repo, lihat vite.config.ts). Tidak pernah di-deploy.
 */
export type AcosysBranchMeta = {
  database: string
  asOf: string
  since: string
  products: number
  negativeStock: number
  futureDated: number
}

export type DataSource =
  | { kind: 'simulasi' }
  | { kind: 'acosys'; asOf: string; exportedAt: string; branches: Partial<Record<Branch, AcosysBranchMeta>> }

let current: DataSource = { kind: 'simulasi' }

export const dataSource = () => current
export const setDataSource = (value: DataSource) => {
  current = value
}
export const isAcosys = () => current.kind === 'acosys'

/**
 * Tanggal acuan untuk tampilan "hari ini / bulan ini". Data ACOSYS berhenti di
 * tanggal snapshot, jadi acuannya tanggal data terakhir cabang itu.
 */
export function referenceDate(branch?: Branch | null) {
  if (current.kind !== 'acosys') return todayISO()
  return (branch && current.branches[branch]?.asOf) || current.asOf
}

/** Label kecil di bawah judul halaman. */
export function dataLabel(branch?: Branch | null) {
  if (current.kind !== 'acosys') return 'Data simulasi'
  return `Data ACOSYS per ${shortDate(referenceDate(branch))}`
}

/** Data lebih tua dari ini ditandai di Beranda agar Ibu tahu perlu diperbarui. */
const STALE_DAYS = 7

const dayMonth = (iso: string) =>
  new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

/**
 * Keterangan tanggal + umur data untuk Beranda, mis. "Data per 23 Okt" + "38 hari lalu".
 * Tahun hanya ditulis bila beda dengan tahun sekarang (baris ini harus muat di HP kecil).
 */
export function dataAge(branch?: Branch | null, today = todayISO()): { label: string; ago: string | null; stale: boolean } {
  if (current.kind !== 'acosys') return { label: 'Data simulasi', ago: null, stale: false }
  const asOf = referenceDate(branch)
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(asOf)) / 86_400_000))
  const date = asOf.slice(0, 4) === today.slice(0, 4) ? dayMonth(asOf) : shortDate(asOf)
  const ago = days === 0 ? 'hari ini' : days === 1 ? 'kemarin' : `${days} hari lalu`
  return { label: `Data per ${date}`, ago, stale: days > STALE_DAYS }
}

/** Kalimat sumber untuk jawaban Tanya & Catat. */
export function sourceNote(branch?: Branch | null) {
  if (current.kind !== 'acosys') return 'Data simulasi.'
  return `Data ACOSYS per ${shortDate(referenceDate(branch))} (salinan, bukan langsung).`
}
