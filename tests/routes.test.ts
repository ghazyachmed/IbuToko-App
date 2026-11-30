import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatch, resetCaches } from '../worker/routes'
import { FakeRepo } from './helpers'

// env tiruan: tanpa binding batas-laju (dilewati), dengan DB palsu untuk api_usage.
function makeEnv(over: Record<string, unknown> = {}) {
  const usage = new Map<string, number>()
  const db = {
    prepare(sql: string) {
      const stmt: any = {
        _args: [] as unknown[],
        bind(...a: unknown[]) { this._args = a; return stmt },
        async all() {
          if (sql.includes('api_usage')) {
            const key = String(this._args[0]) + String(this._args[1])
            const n = (usage.get(key) ?? 0) + 1
            usage.set(key, n)
            return { results: [{ count: n }] }
          }
          return { results: [] }
        },
        async run() {},
      }
      return stmt
    },
    async batch() { return [] },
  }
  return { DB: db, SESSION_SECRET: 'x'.repeat(40), ACCESS_KEY: 'k'.repeat(40), ...over } as any
}

const req = (path: string, init: RequestInit = {}) => new Request(`https://ibu.test${path}`, init)

beforeEach(() => resetCaches())

describe('dispatch (router API)', () => {
  it('404 untuk rute tak dikenal', async () => {
    expect((await dispatch(req('/api/nope'), makeEnv(), new FakeRepo())).status).toBe(404)
  })
  it('405 untuk metode salah, dengan header Allow', async () => {
    const res = await dispatch(req('/api/data', { method: 'DELETE' }), makeEnv(), new FakeRepo())
    expect(res.status).toBe(405)
    expect(res.headers.get('Allow')).toContain('GET')
  })
  it('data tanpa sesi → 401', async () => {
    expect((await dispatch(req('/api/data'), makeEnv(), new FakeRepo())).status).toBe(401)
  })
  it('session selalu boleh dan melaporkan status', async () => {
    const res = await dispatch(req('/api/session'), makeEnv(), new FakeRepo())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ configured: true, loggedIn: false })
  })
  it('POST lintas-origin ditolak (CSRF)', async () => {
    const res = await dispatch(req('/api/enter', { method: 'POST', headers: { Origin: 'https://jahat.example', 'Content-Type': 'application/json' }, body: '{}' }), makeEnv(), new FakeRepo())
    expect(res.status).toBe(403)
  })
  it('kunci link salah → 401; benar → cookie setahun', async () => {
    const bad = await dispatch(req('/api/enter', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'salah' }) }), makeEnv(), new FakeRepo())
    expect(bad.status).toBe(401)
    const ok = await dispatch(req('/api/enter', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'k'.repeat(40) }) }), makeEnv(), new FakeRepo())
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Set-Cookie')).toMatch(/ts_session=.*Max-Age=31536000/)
  })
  it('belum dikonfigurasi (tanpa kunci/sandi) → 503 untuk data', async () => {
    const res = await dispatch(req('/api/data'), makeEnv({ ACCESS_KEY: '', SESSION_SECRET: 'x'.repeat(40) }), new FakeRepo())
    expect(res.status).toBe(503)
  })
  it('health hidup', async () => {
    const res = await dispatch(req('/api/health'), makeEnv(), new FakeRepo())
    expect((await res.json()).ok).toBe(true)
  })
})

describe('catat dari Tanya & Catat lewat Worker (POST /api/records)', () => {
  const password = 'sandi-uji-lokal'
  const env = () => makeEnv({ APP_PASSWORD: password })
  const post = (path: string, body: unknown, cookie = '') =>
    req(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) })

  async function signIn(e: ReturnType<typeof env>, repo: FakeRepo) {
    const res = await dispatch(post('/api/login', { password }), e, repo)
    expect(res.status).toBe(200)
    return (res.headers.get('Set-Cookie') ?? '').split(';')[0]
  }

  // Bentuk catatan persis seperti yang dikirim app setelah Ibu menekan "Simpan".
  const price = {
    id: 'P-uji-1', branch: 'Gading', date: '2026-10-25', productKey: 'lemfox', productName: 'Lem Fox',
    supplier: 'Toko Uji', unit: 'dus', unitPrice: 480000, shipping: 10000, acosysRecorded: false,
  }

  it('tanpa masuk → 401 dan tidak menyimpan apa pun', async () => {
    const repo = new FakeRepo()
    const res = await dispatch(post('/api/records', { kind: 'price', record: price }), env(), repo)
    expect(res.status).toBe(401)
    expect(repo.saved).toHaveLength(0)
  })

  it('masuk dengan kata sandi → harga beli tersimpan dan terbaca lagi di HP lain', async () => {
    const repo = new FakeRepo()
    const e = env()
    const cookie = await signIn(e, repo)
    const saved = await dispatch(post('/api/records', { kind: 'price', record: price }, cookie), e, repo)
    expect(saved.status).toBe(201)
    expect(repo.saved).toMatchObject([{ id: 'P-uji-1', branch: 'Gading', kind: 'price', productKey: 'lemfox' }])
    const list = await dispatch(req('/api/records', { headers: { Cookie: cookie } }), e, repo)
    expect(list.status).toBe(200)
    expect(list.headers.get('Cache-Control')).toContain('no-store')
    expect(await list.text()).toContain('Toko Uji')
  })

  it('harga jual di bawah harga beli terakhir → 422 dengan pesan, tidak disimpan', async () => {
    const repo = new FakeRepo({ costs: { 'Gading|lemfox': { date: '2026-09-01', basePrice: 46000 } } })
    const e = env()
    const cookie = await signIn(e, repo)
    const sell = { id: 'S-uji-1', branch: 'Gading', date: '2026-10-25', productKey: 'lemfox', sellPrice: 40000, previous: 53000 }
    const res = await dispatch(post('/api/records', { kind: 'sell_price', record: sell }, cookie), e, repo)
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ message: 'Harga jual di bawah harga beli terakhir.' })
    expect(repo.saved).toHaveLength(0)
  })
})
