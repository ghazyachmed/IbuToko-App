/**
 * Worker Toko Santri. File statis (dist/) dilayani Workers Assets di CDN (gratis,
 * tidak lewat sini); hanya /api/* yang menjalankan Worker (run_worker_first).
 * Rute, perlindungan, dan handler: routes.ts. Akses D1: repo.ts.
 */
import type { Env } from './auth'
import { json } from './http'
import { dispatch } from './routes'

/** Header keamanan untuk semua respons API (JSON, tidak pernah di-render). */
const API_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request)
    const started = Date.now()
    let response: Response
    let failure: string | undefined
    try {
      response = await dispatch(request, env)
    } catch (error) {
      failure = error instanceof Error ? error.name : 'Error'
      response = json({ error: 'server_error' }, 500)
    }
    const headers = new Headers(response.headers)
    for (const [key, value] of Object.entries(API_HEADERS)) headers.set(key, value)
    // Log terstruktur (Workers Logs): tanpa IP, cookie, body, atau data keuangan.
    console.log(
      JSON.stringify({
        t: 'api',
        method: request.method,
        path: url.pathname,
        status: response.status,
        ms: Date.now() - started,
        colo: (request as Request & { cf?: { colo?: string } }).cf?.colo,
        ...(failure ? { error: failure } : {}),
      }),
    )
    return new Response(response.body, { status: response.status, headers })
  },
}
