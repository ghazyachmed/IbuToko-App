/**
 * Tempat menyimpan riwayat Tanya & Catat:
 * - sudah masuk (data asli) → cloud D1 lewat /api/chat, per HP + cabang. Tidak di HP.
 * - pengunjung (data simulasi) → localStorage HP ini.
 * - dev lokal dengan snapshot asli → hanya di memori (tidak pernah ke disk).
 * Di semua mode ada salinan di memori, jadi pindah halaman lalu kembali tetap utuh.
 */
import { CHAT_LIMIT, DRAFT_LIMIT, trimChat, weekStart } from './chat'
import { isAcosys } from './data-source'
import { isCloudMode } from './store'
import type { Branch } from './toko-types'

export type SavedChat = { items: unknown[]; draft: string }

const EMPTY: SavedChat = { items: [], draft: '' }
const DEVICE_KEY = 'toko-santri-perangkat-v1'
const DEVICE_ID = /^[a-z0-9][a-z0-9-]{7,63}$/
const simKey = (branch: Branch) => `toko-santri-simulasi-chat-v1:${branch}`
/** fetch keepalive (saat app ditutup) hanya boleh membawa body ±64 KB. */
const KEEPALIVE_MAX = 60_000

const memory = new Map<string, SavedChat>()
const lastSent = new Map<string, string>()
const mode = () => (isCloudMode() ? 'cloud' : isAcosys() ? 'dev' : 'sim')
const slot = (branch: Branch) => `${mode()}|${branch}`

let fallbackDevice = ''
/** Id acak HP ini (bukan data pribadi), agar riwayat HP Ibu dan HP Bapak terpisah. */
function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY) ?? ''
    if (!DEVICE_ID.test(id)) {
      id = `hp-${crypto.randomUUID()}`
      localStorage.setItem(DEVICE_KEY, id)
    }
    return id
  } catch {
    fallbackDevice ||= `hp-${crypto.randomUUID()}`
    return fallbackDevice
  }
}

/** Salinan di memori (instan), atau null bila belum pernah dimuat. */
export const peekChat = (branch: Branch) => memory.get(slot(branch)) ?? null

export async function loadChat(branch: Branch): Promise<SavedChat> {
  const key = slot(branch)
  const cached = memory.get(key)
  if (cached) return cached
  let saved = EMPTY
  if (isCloudMode()) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 6000)
      const response = await fetch(`/api/chat?branch=${branch}&device=${deviceId()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      })
      clearTimeout(timer)
      const body = response.ok ? ((await response.json()) as Partial<SavedChat>) : null
      if (body && Array.isArray(body.items)) saved = { items: body.items, draft: typeof body.draft === 'string' ? body.draft : '' }
    } catch {
      /* offline: mulai kosong, chat tetap bisa dipakai */
    }
  } else if (!isAcosys()) {
    try {
      const raw = JSON.parse(localStorage.getItem(simKey(branch)) ?? 'null') as (SavedChat & { week?: string }) | null
      if (raw && raw.week === weekStart() && Array.isArray(raw.items)) saved = { items: raw.items, draft: String(raw.draft ?? '') }
    } catch {
      /* rusak: mulai kosong */
    }
  }
  memory.set(key, saved)
  lastSent.set(key, JSON.stringify(saved))
  return saved
}

/** Simpan percakapan + ketikan. Isi yang sama tidak dikirim ulang (hemat kuota). */
export function saveChat(branch: Branch, items: unknown[], draft: string, closing = false) {
  const key = slot(branch)
  const saved: SavedChat = { items: trimChat(items).slice(0, CHAT_LIMIT), draft: draft.slice(0, DRAFT_LIMIT) }
  memory.set(key, saved)
  const text = JSON.stringify(saved)
  if (lastSent.get(key) === text) return
  lastSent.set(key, text)
  if (isCloudMode()) {
    const body = JSON.stringify({ device: deviceId(), branch, ...saved })
    void fetch('/api/chat', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: closing && body.length < KEEPALIVE_MAX,
    }).catch(() => lastSent.delete(key))
  } else if (!isAcosys()) {
    try {
      localStorage.setItem(simKey(branch), JSON.stringify({ week: weekStart(), ...saved }))
    } catch {
      /* penyimpanan penuh: tetap ada di memori */
    }
  }
}
