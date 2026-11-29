/**
 * Agen PC kasir harus jalan di Windows 7 (PowerShell 2.0, .NET 3.5) dan hanya
 * membaca tabel yang diizinkan. Tes statis ini mencegah regresi.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const agent = readFileSync('agent/windows/acosys-sync.ps1', 'utf8')
const processor = readFileSync('scripts/sync_from_inbox.py', 'utf8')
const workflow = readFileSync('.github/workflows/acosys-sync.yml', 'utf8')

describe('agen PowerShell (PC kasir, Windows 7)', () => {
  it.each([
    ['$PSScriptRoot (PS3+)', /\$PSScriptRoot/],
    ['ConvertTo-Json / ConvertFrom-Json (PS3+)', /Convert(To|From)-Json/],
    ['Invoke-WebRequest / Invoke-RestMethod (PS3+)', /Invoke-(WebRequest|RestMethod)/],
    ['[Type]::new() (PS5+)', /\]::new\(/],
    ['$env:TEMP (kosong di luar Windows; pakai GetTempPath)', /\$env:TEMP/],
    ['class (PS5+)', /^\s*class\s+\w+/m],
  ])('tidak memakai %s', (_label, pattern) => {
    expect(agent).not.toMatch(pattern)
  })
  it('hanya mengekspor 7 tabel yang dibutuhkan, tanpa tabel sandi/pelanggan', () => {
    expect(agent).toMatch(/barang jenisbarang supplier stock pembelian detailbeli/)
    expect(agent).not.toMatch(/pengguna|wewenang|customer/i)
  })
  it('sandi MySQL lewat file opsi sementara, bukan argumen baris perintah', () => {
    expect(agent).toMatch(/--defaults-extra-file=/)
    expect(agent).not.toMatch(/--password=/)
  })
  it('kesalahan konfigurasi (401/413/422) tidak diulang', () => {
    expect(agent).toMatch(/\$status -eq 401 -or \$status -eq 413 -or \$status -eq 422/)
  })
})

describe('pengolah inbox + workflow', () => {
  it('daftar tabel yang boleh dimuat tidak berisi tabel sandi/pelanggan', () => {
    const allowed = processor.match(/ALLOWED_TABLES = \{([^}]*)\}/)?.[1] ?? ''
    expect(allowed).not.toMatch(/pengguna|wewenang|customer/)
    expect(allowed.match(/"/g)?.length).toBe(14)
  })
  it('workflow tidak mencetak data dan memakai secret, bukan token tertulis', () => {
    expect(workflow).toMatch(/secrets\.CLOUDFLARE_API_TOKEN/)
    expect(workflow).not.toMatch(/cat .*snap|print.*detail_json|set -x/)
    expect(workflow).toMatch(/permissions:\s*\n\s*contents: read/)
  })
})
