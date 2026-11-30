/**
 * Riwayat Tanya & Catat: percakapan pekan ini + ketikan yang belum terkirim.
 * Data asli (sudah masuk) disimpan di cloud per HP, bukan di HP; lihat store.ts.
 * Pekan dimulai Senin 00.00 WIB, lalu riwayat mulai kosong lagi.
 */

/** Pesan maksimal yang disimpan (yang terbaru). Sama dengan batas di Worker. */
export const CHAT_LIMIT = 60
export const DRAFT_LIMIT = 2000

const WIB_MS = 7 * 60 * 60 * 1000

/** Tanggal Senin pekan ini menurut WIB, 'YYYY-MM-DD'. Sama dengan worker/chat.ts. */
export function weekStart(now: Date = new Date()) {
  const wib = new Date(now.getTime() + WIB_MS)
  const sinceMonday = (wib.getUTCDay() + 6) % 7
  wib.setUTCDate(wib.getUTCDate() - sinceMonday)
  return wib.toISOString().slice(0, 10)
}

type Item = { id: number; role: 'user' | 'bot'; text?: string; answer?: { lines?: string[]; action?: unknown }; state?: string }

const isItem = (value: unknown): value is Item => {
  if (!value || typeof value !== 'object') return false
  const item = value as Item
  if (typeof item.id !== 'number') return false
  if (item.role === 'user') return typeof item.text === 'string'
  return item.role === 'bot' && Boolean(item.answer) && typeof item.answer === 'object'
}

/**
 * Siapkan riwayat yang dimuat ulang:
 * - pratinjau "Simpan?" yang belum dijawab dianggap batal (harga bisa sudah basi);
 * - jawaban AI yang belum sempat datang diganti pesan jelas;
 * - isian rusak dibuang.
 */
export function restoreChat<T>(items: unknown[]): T[] {
  return items.filter(isItem).map((item) => {
    if (item.role !== 'bot') return item
    if (item.answer?.action && !item.state) return { ...item, state: 'cancelled' }
    if (item.answer?.lines?.length === 1 && item.answer.lines[0] === 'Sebentar, Bu…')
      return { ...item, answer: { ...item.answer, lines: ['Belum sempat terjawab. Tanya lagi ya, Bu.'] } }
    return item
  }) as T[]
}

/** Simpan hanya pesan terbaru agar kecil dan cepat. */
export const trimChat = <T>(items: T[]) => items.slice(-CHAT_LIMIT)
