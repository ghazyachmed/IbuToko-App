/** Utilitas HTTP kecil yang dipakai semua handler. */

export const JSON_TYPE = 'application/json; charset=utf-8'

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store', ...headers },
  })
}

/** Respons dari teks JSON yang sudah jadi (tanpa parse/stringify ulang). */
export const rawJson = (text: string, status = 200) =>
  new Response(text, { status, headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store' } })

/** Baca body JSON dengan batas ukuran. Hasil null = body rusak/terlalu besar. */
export async function readJson<T>(request: Request, maxBytes: number): Promise<T | null> {
  const raw = await request.text()
  if (raw.length > maxBytes) return null
  try {
    const value = JSON.parse(raw) as unknown
    return value && typeof value === 'object' ? (value as T) : null
  } catch {
    return null
  }
}

/** Tolak permintaan tulis dari situs lain (CSRF). Tanpa header Origin = bukan browser lintas situs. */
export function sameOrigin(request: Request) {
  const origin = request.headers.get('Origin')
  return !origin || origin === new URL(request.url).origin
}

/** Perlambat jawaban salah agar tebak-tebakan kunci/sandi mahal. */
export const slowDown = (ms = 800) => new Promise((resolve) => setTimeout(resolve, ms))
