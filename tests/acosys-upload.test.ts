import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { buildFolderPayload, checkFolder, gzipBytes, sha256Hex, splitBase64, SYNC_TABLES } from '../src/lib/acosys-upload'

const NOW = Date.parse('2026-12-01T10:00:00Z')
const OLD = NOW - 3 * 864e5
const EXTS = ['frm', 'MYD', 'MYI']

/** File tiruan seperti dari <input webkitdirectory>: punya webkitRelativePath. */
function fakeFolder(folder: string, opts: { extra?: string[]; skip?: string; fresh?: string } = {}) {
  const names = SYNC_TABLES.flatMap((t) => EXTS.map((e) => `${t}.${e}`)).filter((n) => n !== opts.skip)
  return [...names, ...(opts.extra ?? []), 'pengguna.MYD', 'customer.MYD'].map((name) => {
    const file = new File([`isi ${name}`], name, { lastModified: name === opts.fresh ? NOW - 60_000 : OLD })
    Object.defineProperty(file, 'webkitRelativePath', { value: `${folder}/${name}` })
    return file
  })
}

describe('checkFolder (sebelum mengirim dari Lenovo)', () => {
  it('memilih tepat 21 file 7 tabel, mengabaikan tabel sandi/pelanggan', () => {
    const out = checkFolder(fakeFolder('toko_santri_gading231026'), 'Gading', NOW)
    expect(out.ok).toBe(true)
    if (out.ok) {
      expect(out.files).toHaveLength(21)
      expect(out.files.map((f) => f.name)).not.toContain('pengguna.MYD')
      expect(out.folder).toBe('toko_santri_gading231026')
      expect(out.lastData).toBe(OLD)
    }
  })
  it('menolak folder Palur yang dikirim sebagai Gading', () => {
    expect(checkFolder(fakeFolder('santri_palur 271026 - Copy'), 'Gading', NOW)).toMatchObject({ ok: false })
  })
  it('menolak bila ada file tabel yang kurang', () => {
    const out = checkFolder(fakeFolder('toko_santri_gading231026', { skip: 'stock.MYD' }), 'Gading', NOW)
    expect(out).toMatchObject({ ok: false })
    if (!out.ok) expect(out.message).toMatch(/stock\.MYD/)
  })
  it('menolak database aktif (file berubah < 10 menit)', () => {
    const out = checkFolder(fakeFolder('toko_santri_gading011226', { fresh: 'penjualan.MYD' }), 'Gading', NOW)
    expect(out).toMatchObject({ ok: false })
    if (!out.ok) expect(out.message).toMatch(/aktif|dipakai/)
  })
  it('menolak folder database aktif ACOSYS walau sudah lama tidak berubah', () => {
    for (const [folder, branch] of [['toko_santri_gading', 'Gading'], ['santri_palur', 'Palur'], ['Toko_Santri_Gading', 'Gading']] as const) {
      const out = checkFolder(fakeFolder(folder), branch, NOW)
      expect(out).toMatchObject({ ok: false })
      if (!out.ok) expect(out.message).toMatch(/database aktif/)
    }
    expect(checkFolder(fakeFolder('santri_palur 271026 - Copy'), 'Palur', NOW).ok).toBe(true)
  })
  it('menolak bila memilih lebih dari satu folder sekaligus', () => {
    const files = [...fakeFolder('toko_santri_gading231026'), ...fakeFolder('toko_santri_gading010426')]
    expect(checkFolder(files, 'Gading', NOW)).toMatchObject({ ok: false })
  })
})

describe('buildFolderPayload (format sama dengan agen & pengolah)', () => {
  it('TSFOLDER1 + "nama<TAB>panjang<LF>isi" untuk tiap file', async () => {
    const check = checkFolder(fakeFolder('toko_santri_gading231026'), 'Gading', NOW)
    if (!check.ok) throw new Error('setup')
    const bytes = await buildFolderPayload(check.files)
    const text = new TextDecoder('latin1').decode(bytes)
    expect(text.startsWith('TSFOLDER1\n')).toBe(true)
    expect(text).toContain('barang.MYD\t14\nisi barang.MYD')
    expect(text.match(/\t\d+\n/g)).toHaveLength(21)
  })
  it('gzip bisa dibuka ulang, sha256 hex 64, dipotong ≤ 800 ribu karakter', async () => {
    const raw = new Uint8Array(new TextEncoder().encode('TSFOLDER1\n' + 'x'.repeat(2_000_000)))
    const gz = await gzipBytes(raw)
    expect(Buffer.from(gunzipSync(gz)).equals(Buffer.from(raw))).toBe(true)
    expect(await sha256Hex(gz)).toMatch(/^[a-f0-9]{64}$/)
    const parts = splitBase64(new Uint8Array(1_500_000).fill(7))
    expect(parts.length).toBe(3)
    expect(parts.every((p) => p.length <= 800_000 && /^[A-Za-z0-9+/]+=*$/.test(p))).toBe(true)
    expect(Buffer.from(parts.join(''), 'base64')).toHaveLength(1_500_000)
  })
  it('penanda format sama dengan pengolah Python', async () => {
    const py = (await import('node:fs')).readFileSync('scripts/sync_from_inbox.py', 'utf8')
    expect(py).toContain('FOLDER_MAGIC = b"TSFOLDER1\\n"')
  })
})
