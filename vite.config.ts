import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * Stamp a unique version into dist/sw.js on every production build, so each
 * deploy ships a changed service worker. Installed apps then detect the update
 * and show "Versi baru tersedia" without anyone bumping VERSION by hand.
 */
function stampServiceWorker(): Plugin {
  return {
    name: 'stamp-service-worker',
    apply: 'build',
    closeBundle() {
      const file = fileURLToPath(new URL('./dist/sw.js', import.meta.url))
      const source = readFileSync(file, 'utf8')
      const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)
      writeFileSync(file, source.replace(/const VERSION = '([^']*)'/, `const VERSION = '$1-${stamp}'`))
    },
  }
}

/**
 * DEV ONLY: serve the real ACOSYS snapshot from OUTSIDE the repo at
 * /__acosys/snapshot.json, and only to this computer (loopback). It is never
 * part of `vite build`, so the deployed app keeps showing simulated data.
 * Override the file with ACOSYS_SNAPSHOT=/path, or disable with ACOSYS_SNAPSHOT=off.
 */
function acosysLocalSnapshot(): Plugin {
  return {
    name: 'acosys-local-snapshot',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__acosys/snapshot.json', (req, res) => {
        const setting = process.env.ACOSYS_SNAPSHOT
        const file = setting || join(homedir(), 'Ghazy/ACOSYS-Data/snapshot/acosys-snapshot.json')
        const remote = req.socket.remoteAddress ?? ''
        const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
        if (!loopback) {
          res.statusCode = 403
          res.end()
          return
        }
        if (setting === 'off' || !existsSync(file)) {
          res.statusCode = 404
          res.end()
          return
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), stampServiceWorker(), acosysLocalSnapshot()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
})
