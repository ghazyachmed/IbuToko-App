import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BranchPickerView } from '../src/components/shell'
import { BRANCHES } from '../src/lib/toko-types'
import { injectShell, renderShells } from '../src/prerender'

const INDEX = '<!doctype html><html><head></head><body><div id="root"></div><script type="module" src="/assets/x.js"></script></body></html>'

describe('prerender', () => {
  const shells = renderShells()

  it('Pilih Toko di-hydrate dan markup-nya sama persis dengan render pertama di HP', () => {
    expect(shells['/pilih-toko'].mode).toBe('hydrate')
    // Render pertama di HP saat hydrate: tanpa tombol pasang/tautan masuk (useHydrated = false).
    const client = renderToString(createElement(BranchPickerView, { branches: BRANCHES }))
    expect(shells['/pilih-toko'].html).toBe(client)
    expect(shells['/pilih-toko'].html).toContain('Pilih Toko')
    expect(shells['/pilih-toko'].html).toContain('Gading')
    expect(shells['/pilih-toko'].html).toContain('Palur')
  })

  it('Beranda hanya mendapat header pink (diganti saat React siap)', () => {
    expect(shells['/app'].mode).toBe('replace')
    expect(shells['/app'].html).toContain('home-hero')
    expect(shells['/app'].html).not.toContain('Pilih Toko')
  })

  it('tidak ada data keuangan/stok di HTML hasil build', () => {
    for (const { html } of Object.values(shells)) expect(html).not.toMatch(/Rp|stok|nota|ACOSYS/i)
  })

  it('menyisipkan shell ke #root dengan penanda rute dan mode', () => {
    const out = injectShell(INDEX, '/pilih-toko', shells['/pilih-toko'])
    expect(out).toContain('<div id="root" data-route="/pilih-toko" data-shell="hydrate">')
    expect(out).toContain('Pilih Toko')
    expect(out).toContain('<script type="module" src="/assets/x.js">')
  })

  it('tampilan pertama tanpa animasi masuk (kelas shell-boot di <html>)', () => {
    const out = injectShell('<!doctype html><html lang="id"><body><div id="root"></div></body></html>', '/app', shells['/app'])
    expect(out).toContain('<html lang="id" class="shell-boot">')
  })

  it('gagal keras bila #root tidak ditemukan (tidak diam-diam)', () => {
    expect(() => injectShell('<html></html>', '/app', shells['/app'])).toThrow()
  })
})

describe('router saat hydrate', () => {
  it('nilai "server" usePathname memakai jalur browser, bukan selalu "/"', async () => {
    const src = (await import('node:fs')).readFileSync('src/router.tsx', 'utf8')
    const hook = src.slice(src.indexOf('export const usePathname'), src.indexOf('export const useNavigate'))
    expect(hook).toMatch(/typeof window === 'undefined' \? '\/' : normalize\(window\.location\.pathname\)/)
  })
})
