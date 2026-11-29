import { beforeEach, describe, expect, it } from 'vitest'
import { dispatch, resetCaches } from '../worker/routes'
import { FakeRepo } from './helpers'

const SYNC_KEY = 's'.repeat(48)
function makeEnv(over: Record<string, unknown> = {}) {
  const db = {
    prepare() {
      const stmt: any = { bind: () => stmt, all: async () => ({ results: [{ count: 1 }] }), run: async () => {} }
      return stmt
    },
    async batch() {
      return []
    },
  }
  return { DB: db, SESSION_SECRET: 'x'.repeat(40), ACCESS_KEY: 'k'.repeat(40), SYNC_KEY, ...over } as any
}
const sha = 'a'.repeat(64)
const part = (over: Record<string, unknown> = {}) => ({ batch: 'Gading-20261130-2100-ab12', branch: 'Gading', part: 0, parts: 2, sha256: sha, data: 'H4sIAAAAAAAAA+3BMQEAAAgDoK1/aGfx', ...over })
const upload = (body: unknown, key: string | null = SYNC_KEY, headers: Record<string, string> = {}) =>
  new Request('https://ibu.test/api/sync/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

beforeEach(() => resetCaches())

describe('POST /api/sync/upload (agen PC kasir)', () => {
  it('menyimpan potongan sah ke inbox', async () => {
    const repo = new FakeRepo()
    const res = await dispatch(upload(part()), makeEnv(), repo)
    expect(res.status).toBe(201)
    expect(repo.inbox).toHaveLength(1)
    expect(repo.inbox[0]).toMatchObject({ batch: 'Gading-20261130-2100-ab12', branch: 'Gading', part: 0, parts: 2 })
  })
  it('tanpa kunci atau kunci salah → 401 (tidak menyimpan apa pun)', async () => {
    const repo = new FakeRepo()
    expect((await dispatch(upload(part(), null), makeEnv(), repo)).status).toBe(401)
    expect((await dispatch(upload(part(), 'salah'.repeat(10)), makeEnv(), repo)).status).toBe(401)
    expect(repo.inbox).toHaveLength(0)
  })
  it('kunci pemilik (link WA) tidak bisa dipakai untuk mengunggah', async () => {
    expect((await dispatch(upload(part(), 'k'.repeat(40)), makeEnv(), new FakeRepo())).status).toBe(401)
  })
  it('sinkron belum disiapkan (tanpa SYNC_KEY) → 503', async () => {
    expect((await dispatch(upload(part()), makeEnv({ SYNC_KEY: '' }), new FakeRepo())).status).toBe(503)
  })
  it.each([
    ['cabang tak dikenal', { branch: 'Nonongan' }],
    ['nomor potongan di luar jumlah', { part: 2, parts: 2 }],
    ['jumlah potongan terlalu banyak', { parts: 65 }],
    ['sha256 bukan hex 64', { sha256: 'xyz' }],
    ['id batch aneh', { batch: '../../etc' }],
    ['data bukan base64', { data: '<script>alert(1)</script>' }],
  ])('menolak %s (422)', async (_label, over) => {
    const repo = new FakeRepo()
    expect((await dispatch(upload(part(over)), makeEnv(), repo)).status).toBe(422)
    expect(repo.inbox).toHaveLength(0)
  })
  it('potongan terlalu besar ditolak (413)', async () => {
    const res = await dispatch(upload(part({ data: 'A'.repeat(1_200_000) })), makeEnv(), new FakeRepo())
    expect(res.status).toBe(413)
  })
  it('unggahan dari browser situs lain ditolak (CSRF)', async () => {
    const res = await dispatch(upload(part(), SYNC_KEY, { Origin: 'https://jahat.example' }), makeEnv(), new FakeRepo())
    expect(res.status).toBe(403)
  })
})

describe('POST /api/sync/owner-upload (halaman Kirim Data ACOSYS di Chrome Lenovo)', () => {
  async function ownerCookie(env: any) {
    const res = await dispatch(
      new Request('https://ibu.test/api/enter', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'k'.repeat(40) }) }),
      env,
      new FakeRepo(),
    )
    return (res.headers.get('Set-Cookie') ?? '').split(';')[0]
  }
  const ownerUpload = (body: unknown, cookie = '') =>
    new Request('https://ibu.test/api/sync/owner-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    })

  it('tanpa sesi pemilik → 401', async () => {
    const repo = new FakeRepo()
    expect((await dispatch(ownerUpload(part()), makeEnv(), repo)).status).toBe(401)
    expect(repo.inbox).toHaveLength(0)
  })
  it('dengan sesi pemilik → tersimpan, validasi sama dengan agen', async () => {
    const env = makeEnv({ SYNC_KEY: '' }) // tidak butuh SYNC_KEY
    const cookie = await ownerCookie(env)
    const repo = new FakeRepo()
    expect((await dispatch(ownerUpload(part(), cookie), env, repo)).status).toBe(201)
    expect((await dispatch(ownerUpload(part({ branch: 'Nonongan' }), cookie), env, repo)).status).toBe(422)
    expect(repo.inbox).toHaveLength(1)
  })
})
