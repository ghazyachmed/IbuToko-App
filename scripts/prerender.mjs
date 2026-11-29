#!/usr/bin/env node
/**
 * Dijalankan setelah `vite build` (lihat package.json "build"). Merender
 * src/prerender.tsx dengan Vite (mode SSR) lalu menulis:
 *   dist/pilih-toko.html  (dilayani Workers Assets di /pilih-toko)
 *   dist/app.html         (dilayani di /app)
 * dist/index.html tetap kosong karena juga dipakai untuk semua rute SPA lain.
 * Keduanya juga mendapat CSS penting yang disematkan (beasties).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import Beasties from 'beasties'
import { createServer } from 'vite'

/**
 * CSS penting (untuk tampilan prerender) disematkan di <head>; file CSS penuh
 * dipindah ke akhir <body> sehingga tidak menahan tampilan pertama.
 * preload: 'body' tidak memakai onload/skrip inline (CSP script-src 'self').
 */
/** Salin persis dua @font-face yang dipakai tampilan pertama (sama dengan preload). */
function criticalFontFaces() {
  const index = readFileSync('dist/index.html', 'utf8')
  const cssFile = index.match(/href="\/(assets\/index-[\w-]+\.css)"/)?.[1]
  if (!cssFile) throw new Error('prerender: file CSS tidak ditemukan di index.html')
  const css = readFileSync(`dist/${cssFile}`, 'utf8')
  const wanted = [/fredoka-latin-600-normal-[\w-]+\.woff2/, /nunito-latin-400-normal-[\w-]+\.woff2/]
  const faces = css.match(/@font-face\{[^}]*\}/g) ?? []
  const picked = wanted.map((re) => faces.find((face) => re.test(face)))
  if (picked.some((face) => !face)) throw new Error('prerender: @font-face penting tidak ditemukan')
  return `<style>${picked.join('')}</style>`
}

const beasties = new Beasties({ path: 'dist', publicPath: '/', preload: 'body', pruneSource: false, inlineFonts: false, preloadFonts: false, logLevel: 'warn' })

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
try {
  const { renderShells, injectShell } = await vite.ssrLoadModule('/src/prerender.tsx')
  const index = readFileSync('dist/index.html', 'utf8')
  const fonts = criticalFontFaces()
  for (const [route, shell] of Object.entries(renderShells())) {
    const file = `dist${route}.html`
    const html = (await beasties.process(injectShell(index, route, shell))).replace('</head>', `${fonts}</head>`)
    writeFileSync(file, html)
    const inlined = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].reduce((sum, m) => sum + m[1].length, 0)
    console.log(`prerender: ${file} (${shell.mode}, shell ${shell.html.length} B, CSS penting ${inlined} B)`)
  }
} finally {
  await vite.close()
}
