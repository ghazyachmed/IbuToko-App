import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHAT_LIMIT, restoreChat, trimChat, weekStart } from '../src/lib/chat'
import { chatWeek } from '../worker/chat'
import { dispatch, resetCaches } from '../worker/routes'
import { FakeRepo } from './helpers'

// env tiruan (sama seperti routes.test.ts): DB palsu hanya untuk hitungan api_usage.
function makeEnv() {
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
  return { DB: db, SESSION_SECRET: 'x'.repeat(40), APP_PASSWORD: 'sandi-uji-lokal' } as any
}
const req = (path: string, init: RequestInit = {}) => new Request(`https://ibu.test${path}`, init)
const post = (path: string, body: unknown, cookie = '') =>
  req(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) })
async function signIn(env: ReturnType<typeof makeEnv>, repo: FakeRepo) {
  const res = await dispatch(post('/api/login', { password: 'sandi-uji-lokal' }), env, repo)
  return (res.headers.get('Set-Cookie') ?? '').split(';')[0]
}
const DEVICE = 'hp-ibu-0123456789'
const items = [
  { id: 1, role: 'user', text: 'Spon ati 9mm dari Kondang Jaya kemarin berapa' },
  { id: 2, role: 'bot', answer: { branch: 'Palur', lines: [], cards: [{ title: 'Busa Ati 0,9 hitam', rows: [] }], sources: [] } },
]

beforeEach(() => resetCaches())
afterEach(() => vi.useRealTimers())

describe('pekan chat (WIB, mulai Senin)', () => {
  it('Senin pagi WIB sudah pekan baru walau di UTC masih Minggu', () => {
    // Senin 30 Nov 2026 05.00 WIB = Minggu 29 Nov 22.00 UTC
    expect(chatWeek(new Date('2026-11-29T22:00:00Z'))).toBe('2026-11-30')
    expect(chatWeek(new Date('2026-11-29T16:00:00Z'))).toBe('2026-11-23') // Minggu 23.00 WIB
    expect(chatWeek(new Date('2026-12-06T16:59:00Z'))).toBe('2026-11-30') // Minggu malam
  })
  it('hitungan di HP sama dengan di server', () => {
    for (const iso of ['2026-11-29T22:00:00Z', '2026-12-02T03:00:00Z', '2027-01-03T18:00:00Z'])
      expect(weekStart(new Date(iso))).toBe(chatWeek(new Date(iso)))
  })
})

describe('GET/POST /api/chat (riwayat Tanya & Catat di cloud, bukan di HP)', () => {
  it('tanpa masuk → 401, tidak menyimpan', async () => {
    const repo = new FakeRepo()
    const res = await dispatch(post('/api/chat', { device: DEVICE, branch: 'Palur', items, draft: '' }), makeEnv(), repo)
    expect(res.status).toBe(401)
    expect(repo.chats.size).toBe(0)
  })

  it('tersimpan dan kembali utuh: percakapan + ketikan yang belum terkirim', async () => {
    const repo = new FakeRepo()
    const env = makeEnv()
    const cookie = await signIn(env, repo)
    const saved = await dispatch(post('/api/chat', { device: DEVICE, branch: 'Palur', items, draft: 'catat harga lem fox' }, cookie), env, repo)
    expect(saved.status).toBe(200)
    const res = await dispatch(req(`/api/chat?branch=Palur&device=${DEVICE}`, { headers: { Cookie: cookie } }), env, repo)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toContain('no-store')
    expect(await res.json()).toEqual({ items, draft: 'catat harga lem fox' })
  })

  it('HP lain dan cabang lain tidak ikut melihat', async () => {
    const repo = new FakeRepo()
    const env = makeEnv()
    const cookie = await signIn(env, repo)
    await dispatch(post('/api/chat', { device: DEVICE, branch: 'Palur', items, draft: 'x' }, cookie), env, repo)
    const other = await dispatch(req('/api/chat?branch=Palur&device=hp-bapak-987654321', { headers: { Cookie: cookie } }), env, repo)
    expect(await other.json()).toEqual({ items: [], draft: '' })
    const gading = await dispatch(req(`/api/chat?branch=Gading&device=${DEVICE}`, { headers: { Cookie: cookie } }), env, repo)
    expect(await gading.json()).toEqual({ items: [], draft: '' })
  })

  it('pekan berikutnya (Senin) mulai kosong', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-02T03:00:00Z')) // Rabu
    const repo = new FakeRepo()
    const env = makeEnv()
    const cookie = await signIn(env, repo)
    await dispatch(post('/api/chat', { device: DEVICE, branch: 'Palur', items, draft: '' }, cookie), env, repo)
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z')) // Sabtu: masih ada
    const sameWeek = await dispatch(req(`/api/chat?branch=Palur&device=${DEVICE}`, { headers: { Cookie: cookie } }), env, repo)
    expect((await sameWeek.json()).items).toHaveLength(2)
    vi.setSystemTime(new Date('2026-12-07T01:00:00Z')) // Senin 08.00 WIB
    const nextWeek = await dispatch(req(`/api/chat?branch=Palur&device=${DEVICE}`, { headers: { Cookie: cookie } }), env, repo)
    expect(await nextWeek.json()).toEqual({ items: [], draft: '' })
  })

  it('menolak isian aneh: id HP, cabang, terlalu banyak pesan, ketikan terlalu panjang', async () => {
    const repo = new FakeRepo()
    const env = makeEnv()
    const cookie = await signIn(env, repo)
    const send = (body: unknown) => dispatch(post('/api/chat', body, cookie), env, repo)
    expect((await send({ device: '../x', branch: 'Palur', items, draft: '' })).status).toBe(422)
    expect((await send({ device: DEVICE, branch: 'Nonongan', items, draft: '' })).status).toBe(422)
    expect((await send({ device: DEVICE, branch: 'Palur', items: 'bukan daftar', draft: '' })).status).toBe(422)
    expect((await send({ device: DEVICE, branch: 'Palur', items: Array(CHAT_LIMIT + 1).fill(items[0]), draft: '' })).status).toBe(422)
    expect((await send({ device: DEVICE, branch: 'Palur', items, draft: 'a'.repeat(2001) })).status).toBe(422)
    expect(repo.chats.size).toBe(0)
  })

  it('tabel belum dibuat (migrasi belum jalan) → kosong, app tidak rusak', async () => {
    const repo = new FakeRepo()
    repo.chatBroken = true
    const env = makeEnv()
    const cookie = await signIn(env, repo)
    const res = await dispatch(req(`/api/chat?branch=Palur&device=${DEVICE}`, { headers: { Cookie: cookie } }), env, repo)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [], draft: '' })
  })
})

describe('restoreChat / trimChat (saat Tanya & Catat dibuka lagi)', () => {
  it('pratinjau "Simpan?" yang belum dijawab tidak bisa disimpan lagi (dianggap batal)', () => {
    const restored = restoreChat([
      { id: 1, role: 'user', text: 'catat harga lem fox 48rb dari APP' },
      { id: 2, role: 'bot', answer: { branch: 'Gading', lines: ['Simpan harga baru?'], sources: [], action: { kind: 'price' } } },
      { id: 3, role: 'bot', answer: { branch: 'Gading', lines: ['Simpan?'], sources: [], action: { kind: 'price' } }, state: 'saved' },
    ] as any)
    expect((restored[1] as any).state).toBe('cancelled')
    expect((restored[2] as any).state).toBe('saved')
  })
  it('jawaban AI yang belum sempat datang diganti pesan jelas', () => {
    const restored = restoreChat([{ id: 2, role: 'bot', answer: { branch: 'Gading', lines: ['Sebentar, Bu…'], sources: [] } }] as any)
    expect((restored[0] as any).answer.lines).toEqual(['Belum sempat terjawab. Tanya lagi ya, Bu.'])
  })
  it('isian rusak dibuang, bukan membuat layar error', () => {
    expect(restoreChat([null, 5, { id: 1, role: 'user', text: 'halo' }, { role: 'bot' }] as any)).toEqual([{ id: 1, role: 'user', text: 'halo' }])
  })
  it(`hanya ${CHAT_LIMIT} pesan terakhir yang disimpan`, () => {
    const many = Array.from({ length: CHAT_LIMIT + 10 }, (_, i) => ({ id: i + 1, role: 'user' as const, text: `t${i}` }))
    const kept = trimChat(many)
    expect(kept).toHaveLength(CHAT_LIMIT)
    expect(kept[0].id).toBe(11)
  })
})
