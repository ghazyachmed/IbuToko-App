import { type Env, json } from './auth'

/**
 * Batas agar tetap di Cloudflare Free Tier (reset 00:00 UTC):
 *   Workers 100.000 request/hari, 10 ms CPU/request
 *   D1 5 juta baris dibaca/hari, 100.000 baris ditulis/hari, 5 GB
 * Satu muat data penuh membaca ±3.000 baris, jadi 1.200 muat/hari ≈ 3,6 juta baris.
 * Workers AI 10.000 neuron/hari (AI hanya dipanggil bila aturan tidak paham).
 * File statis (dist/) gratis dan tidak lewat Worker.
 */
export const DAILY_BUDGET = {
  data: 1_200, // muat data penuh dari D1 (cache memori tidak dihitung)
  records_read: 3_000, // daftar catatan app
  records_write: 2_000, // catatan baru (WA, bayar, harga)
  login: 300, // percobaan masuk
  // Workers AI gratis 10.000 neuron/hari; 1 terjemahan ±30–40 neuron (Llama 3.3 70B).
  ai: 250,
  sync: 300, // potongan unggahan agen PC kasir (±10 per cabang per malam)
  chat_read: 2_000, // buka Tanya & Catat (muat riwayat pekan ini)
  chat_write: 5_000, // simpan riwayat/ketikan (1 baris per HP+cabang, ditimpa)
} as const
export type BudgetKind = keyof typeof DAILY_BUDGET

export const MAX_BODY_BYTES = 8_192

/** Rate limit per IP per lokasi Cloudflare (binding gratis, tidak memakai D1). */
export async function rateLimited(env: Env, request: Request, kind: 'login' | 'api') {
  const limiter = kind === 'login' ? env.LOGIN_LIMIT : env.API_LIMIT
  if (!limiter) return false
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  const { success } = await limiter.limit({ key: `${kind}:${ip}` })
  return !success
}

/** Tambah hitungan harian; true bila kuota hari ini sudah habis. 1 baris ditulis. */
export async function overBudget(env: Env, kind: BudgetKind) {
  const day = new Date().toISOString().slice(0, 10)
  const { results } = await env.DB.prepare(
    `INSERT INTO api_usage (day, kind, count) VALUES (?1, ?2, 1)
     ON CONFLICT(day, kind) DO UPDATE SET count = count + 1
     RETURNING count`,
  )
    .bind(day, kind)
    .all<{ count: number }>()
  return (results[0]?.count ?? 0) > DAILY_BUDGET[kind]
}

export const tooMany = () =>
  json({ error: 'rate_limited', message: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, 429, { 'Retry-After': '60' })
export const quotaReached = () =>
  json({ error: 'daily_quota', message: 'Batas harian tercapai. Coba lagi besok (07.00 WIB).' }, 429)
