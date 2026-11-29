#!/usr/bin/env node
/**
 * Dijalankan setelah `vite build` (lihat package.json "build"). Merender
 * src/prerender.tsx dengan Vite (mode SSR) lalu menulis:
 *   dist/pilih-toko.html  (dilayani Workers Assets di /pilih-toko)
 *   dist/app.html         (dilayani di /app)
 * dist/index.html tetap kosong karena juga dipakai untuk semua rute SPA lain.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
try {
  const { renderShells, injectShell } = await vite.ssrLoadModule('/src/prerender.tsx')
  const index = readFileSync('dist/index.html', 'utf8')
  for (const [route, shell] of Object.entries(renderShells())) {
    const file = `dist${route}.html`
    writeFileSync(file, injectShell(index, route, shell))
    console.log(`prerender: ${file} (${shell.mode}, ${shell.html.length} B)`)
  }
} finally {
  await vite.close()
}
