/**
 * Kirim salinan ACOSYS dari Chrome di Lenovo (halaman "Kirim Data ACOSYS").
 *
 * Format kiriman SAMA dengan agen PowerShell (mode folder) dan dipahami
 * scripts/sync_from_inbox.py: "TSFOLDER1\n" lalu per file
 * "nama<TAB>panjang<LF>" + isi. Hanya 7 tabel × (.frm, .MYD, .MYI); file lain
 * di folder (mis. tabel sandi/pelanggan) tidak pernah dibaca.
 */
import type { Branch } from './toko-types'

export const SYNC_TABLES = ['barang', 'jenisbarang', 'supplier', 'stock', 'pembelian', 'detailbeli', 'penjualan'] as const
const EXTS = ['frm', 'MYD', 'MYI'] as const
const BRANCH_PATTERN: Record<Branch, string> = { Gading: 'gad', Palur: 'palur' }
const FRESH_MS = 10 * 60 * 1000
/** Folder database AKTIF di datadir MySQL Lenovo (docs/acosys-temuan.md): jangan pernah dikirim langsung. */
const ACTIVE_DB_FOLDERS = new Set(['toko_santri_gading', 'santri_palur'])
const PART_SIZE = 800_000
/** Byte yang dimiliki penuh (bukan view SharedArrayBuffer) — diterima Blob & crypto. */
type Bytes = Uint8Array<ArrayBuffer>

export type FolderCheck =
  | { ok: true; folder: string; files: File[]; lastData: number; bytes: number }
  | { ok: false; message: string }

const folderOf = (file: File) => (file.webkitRelativePath || file.name).split('/')[0] ?? ''

/** Periksa folder yang dipilih sebelum mengirim (tanpa membaca isi file). */
export function checkFolder(all: File[], branch: Branch, now = Date.now()): FolderCheck {
  const folders = [...new Set(all.map(folderOf))]
  if (folders.length !== 1) return { ok: false, message: 'Pilih SATU folder salinan saja.' }
  const folder = folders[0]
  const name = folder.toLowerCase()
  if (ACTIVE_DB_FOLDERS.has(name.trim()))
    return { ok: false, message: `"${folder}" adalah database aktif ACOSYS. Pilih folder SALINANNYA (yang ada tanggalnya).` }
  const other = (Object.keys(BRANCH_PATTERN) as Branch[]).find((b) => b !== branch && name.includes(BRANCH_PATTERN[b]))
  if (!name.includes(BRANCH_PATTERN[branch]) || other)
    return { ok: false, message: `Folder "${folder}" bukan milik ${branch}. Data dua toko tidak boleh tercampur.` }

  const byName = new Map(all.map((file) => [file.name.toLowerCase(), file]))
  const files: File[] = []
  const missing: string[] = []
  for (const table of SYNC_TABLES)
    for (const ext of EXTS) {
      const file = byName.get(`${table}.${ext}`.toLowerCase())
      if (file) files.push(file)
      else missing.push(`${table}.${ext}`)
    }
  if (missing.length) return { ok: false, message: `File tabel kurang: ${missing.slice(0, 4).join(', ')}` }
  if (files.some((file) => now - file.lastModified < FRESH_MS))
    return { ok: false, message: 'Folder ini sedang dipakai (baru berubah). Pilih folder SALINAN, bukan database aktif.' }
  const sales = files.find((file) => file.name.toLowerCase() === 'penjualan.myd')!
  return { ok: true, folder, files, lastData: sales.lastModified, bytes: files.reduce((sum, file) => sum + file.size, 0) }
}

/** Nama file dinormalkan seperti di MySQL (barang.MYD, barang.frm). */
const canonical = (file: File) => {
  const [table, ext] = file.name.split('.')
  const fixed = EXTS.find((e) => e.toLowerCase() === (ext ?? '').toLowerCase()) ?? ext
  return `${table.toLowerCase()}.${fixed}`
}

export async function buildFolderPayload(files: File[]): Promise<Bytes> {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = [encoder.encode('TSFOLDER1\n')]
  for (const file of files) {
    chunks.push(encoder.encode(`${canonical(file)}\t${file.size}\n`))
    chunks.push(new Uint8Array(await file.arrayBuffer()))
  }
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

export async function gzipBytes(bytes: Bytes): Promise<Bytes> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function sha256Hex(bytes: Bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Base64 dipotong per 800 ribu karakter (batas server 900 ribu). */
export function splitBase64(bytes: Uint8Array, size = PART_SIZE): string[] {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step))
  const b64 = btoa(binary)
  const parts: string[] = []
  for (let i = 0; i < b64.length; i += size) parts.push(b64.slice(i, i + size))
  return parts
}

const randomHex = (n: number) =>
  [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, n)

/** Kirim ke /api/sync/owner-upload (sesi pemilik). Mengulang potongan yang gagal sementara. */
export async function sendFolder(
  files: File[],
  branch: Branch,
  onProgress: (done: number, total: number, stage: string) => void,
): Promise<{ batch: string; parts: number }> {
  onProgress(0, 1, 'Membaca file…')
  const gz = await gzipBytes(await buildFolderPayload(files))
  const sha256 = await sha256Hex(gz)
  const parts = splitBase64(gz)
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
  const batch = `${branch}-${stamp}-${randomHex(6)}`
  for (let part = 0; part < parts.length; part++) {
    onProgress(part, parts.length, 'Mengirim…')
    let lastError = ''
    for (const wait of [0, 3000, 10000]) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
      try {
        const response = await fetch('/api/sync/owner-upload', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ batch, branch, part, parts: parts.length, sha256, data: parts[part] }),
        })
        if (response.ok) {
          lastError = ''
          break
        }
        if (response.status === 401) throw new Error('Sesi habis. Masuk lagi dengan kata sandi.')
        if (response.status < 500 && response.status !== 429) throw new Error(`Server menolak (${response.status}).`)
        lastError = `Server sibuk (${response.status}).`
      } catch (error) {
        if (error instanceof Error && /Sesi habis|menolak/.test(error.message)) throw error
        lastError = 'Koneksi terputus.'
      }
    }
    if (lastError) throw new Error(`${lastError} Coba kirim lagi.`)
  }
  onProgress(parts.length, parts.length, 'Selesai')
  return { batch, parts: parts.length }
}
