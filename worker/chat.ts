/**
 * Riwayat Tanya & Catat per HP per cabang (tabel app_chat, satu baris ditimpa).
 * Disimpan di D1, bukan di HP, karena jawabannya memuat data asli toko.
 * Pekan mulai Senin 00.00 WIB; baris pekan lalu dianggap kosong.
 */
import type { Env } from './auth'
import { json, rawJson, readJson } from './http'
import { overBudget, quotaReached } from './limits'
import type { AppRepo } from './repo'

export const CHAT_LIMIT = 60 // sama dengan src/lib/chat.ts
const DRAFT_LIMIT = 2000
const MAX_CHAT_BODY = 200_000
const DEVICE_ID = /^[a-z0-9][a-z0-9-]{7,63}$/
const BRANCHES = new Set(['Gading', 'Palur'])
const EMPTY = { items: [], draft: '' }
const WIB_MS = 7 * 60 * 60 * 1000

/** Tanggal Senin pekan ini menurut WIB, 'YYYY-MM-DD'. */
export function chatWeek(now: Date = new Date()) {
  const wib = new Date(now.getTime() + WIB_MS)
  wib.setUTCDate(wib.getUTCDate() - ((wib.getUTCDay() + 6) % 7))
  return wib.toISOString().slice(0, 10)
}

export async function getChat(url: URL, env: Env, repo: AppRepo) {
  const device = url.searchParams.get('device') ?? ''
  const branch = url.searchParams.get('branch') ?? ''
  if (!DEVICE_ID.test(device) || !BRANCHES.has(branch)) return json({ error: 'invalid' }, 422)
  if (await overBudget(env, 'chat_read')) return quotaReached()
  try {
    const row = await repo.getChat(device, branch)
    if (!row || row.week !== chatWeek()) return json(EMPTY)
    // items_json sudah berupa JSON: dirangkai apa adanya (hemat CPU).
    return rawJson(`{"items":${row.items_json},"draft":${JSON.stringify(row.draft)}}`)
  } catch {
    // Tabel belum ada (migrasi belum dijalankan): chat tetap jalan, hanya tidak tersimpan.
    return json(EMPTY)
  }
}

export async function saveChat(request: Request, env: Env, repo: AppRepo) {
  const body = await readJson<{ device?: unknown; branch?: unknown; items?: unknown; draft?: unknown }>(request, MAX_CHAT_BODY)
  if (!body) return json({ error: 'too_large_or_bad' }, 413)
  const { device, branch, items, draft } = body
  const valid =
    typeof device === 'string' && DEVICE_ID.test(device) &&
    typeof branch === 'string' && BRANCHES.has(branch) &&
    Array.isArray(items) && items.length <= CHAT_LIMIT &&
    typeof draft === 'string' && draft.length <= DRAFT_LIMIT
  if (!valid) return json({ error: 'invalid' }, 422)
  if (await overBudget(env, 'chat_write')) return quotaReached()
  try {
    await repo.putChat(device as string, branch as string, chatWeek(), JSON.stringify(items), draft as string)
  } catch {
    return json({ error: 'not_ready' }, 503)
  }
  return json({ ok: true })
}
