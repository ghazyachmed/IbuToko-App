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
