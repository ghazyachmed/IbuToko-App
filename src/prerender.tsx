/**
 * Prerender saat build: HTML tampilan awal ditanam ke file HTML statis, jadi
 * layar muncul sebelum JavaScript selesai (LCP/FCP lebih cepat). Hanya
 * tampilan tanpa data — tidak pernah angka keuangan/stok.
 *
 * - /pilih-toko → markup lengkap, di-hydrate (DOM dipakai ulang, tanpa kedip).
 * - /app        → header pink saja, diganti React saat siap.
 * - / dan lainnya → kosong (rute ini langsung dialihkan/bergantung isi HP).
 */
import { renderToString } from 'react-dom/server'
import { BranchPickerView, HomeHero } from '@/components/shell'
import { BRANCHES } from '@/lib/toko-types'

export type Shell = { html: string; mode: 'hydrate' | 'replace' }

export function renderShells(): Record<'/pilih-toko' | '/app', Shell> {
  return {
    '/pilih-toko': { html: renderToString(<BranchPickerView branches={BRANCHES} />), mode: 'hydrate' },
    '/app': {
      html: renderToString(
        <main className="page home">
          <HomeHero />
        </main>,
      ),
      mode: 'replace',
    },
  }
}

const ROOT = '<div id="root"></div>'

/**
 * Tanam shell ke index.html hasil build. Kelas `shell-boot` di <html> membuat
 * tampilan pertama langsung terlihat penuh (tanpa animasi masuk dari opacity 0),
 * sehingga judul/header terhitung sebagai konten sejak gambar pertama (LCP).
 * Router menghapus kelas ini saat pindah layar, jadi animasi transisi tetap ada.
 */
export function injectShell(indexHtml: string, route: string, shell: Shell) {
  if (!indexHtml.includes(ROOT)) throw new Error('prerender: <div id="root"></div> tidak ditemukan di index.html')
  if (!/<html(\s[^>]*)?>/.test(indexHtml)) throw new Error('prerender: tag <html> tidak ditemukan')
  return indexHtml
    .replace(/<html(\s[^>]*)?>/, (_tag, attrs = '') => `<html${attrs} class="shell-boot">`)
    .replace(ROOT, `<div id="root" data-route="${route}" data-shell="${shell.mode}">${shell.html}</div>`)
}
