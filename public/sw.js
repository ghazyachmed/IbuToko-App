/*
 * Toko Santri service worker.
 * Caches ONLY public static files: the app shell (index.html), hashed build
 * assets under /assets/, icons, and the manifest. It never caches API calls,
 * cross-origin requests, or anything that is not a plain same-origin GET.
 * Prerendered pages (/pilih-toko, /app) contain only layout, never data.
 * Real ACOSYS data comes from /api/* after login and is never cached here.
 */
const VERSION = 'v9'
const CACHE = `toko-santri-static-${VERSION}`
// Halaman hasil prerender (tanpa data) disimpan per rute; rute lain = index.html.
const SHELL_ROUTES = new Set(['/', '/app', '/pilih-toko'])
const SHELL = [
  '/',
  '/app',
  '/pilih-toko',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/favicon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
]
const STATIC_FILES = new Set(SHELL.filter((path) => !SHELL_ROUTES.has(path) && path !== '/manifest.webmanifest'))

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

const isPrivate = (url) =>
  url.pathname.startsWith('/api/') ||
  url.pathname.startsWith('/admin') ||
  url.search.length > 0

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || isPrivate(url)) return
  if (request.headers.has('authorization')) return

  // Manifest: network first so install details update right after a deploy.
  if (url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() => caches.match(request).then((cached) => cached || Response.error())),
    )
    return
  }

  // Page navigations: network first, fall back to the cached app shell offline.
  if (request.mode === 'navigate') {
    const path = url.pathname.replace(/\/$/, '') || '/'
    const key = SHELL_ROUTES.has(path) ? path : '/'
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.type === 'basic' && !response.redirected) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(key, copy))
          }
          return response
        })
        .catch(() =>
          caches
            .match(key)
            .then((cached) => cached || caches.match('/'))
            .then((cached) => cached || Response.error()),
        ),
    )
    return
  }

  // Hashed build assets and icons: cache first.
  const isStatic = url.pathname.startsWith('/assets/') || STATIC_FILES.has(url.pathname)
  if (!isStatic) return
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        }),
    ),
  )
})
