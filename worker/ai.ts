/**
 * Penerjemah kalimat bebas → permintaan baku (Workers AI, gratis dalam kuota).
 *
 * Yang dikirim ke model HANYA kalimat Ibu + beberapa baris percakapan terakhir.
 * Tidak ada data keuangan/stok yang dikirim. Model tidak menjawab angka; ia
 * hanya mengisi formulir (intent + barang + supplier + harga …). Angka tetap
 * dihitung aplikasi dari data, dan pencatatan tetap butuh tombol Simpan.
 */
import { type Env, json } from './auth'
import { overBudget, quotaReached } from './limits'

export const AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'

const INTENTS = [
  'harga_riwayat', // harga beli dulu/bulan lalu/sejak kapan/naik turun
  'harga', // harga jual/beli sekarang
  'stok',
  'termurah', // supplier paling murah untuk barang
  'catat_harga_beli', // harga baru dari supplier (mis. dari WA)
  'ubah_harga_jual',
  'hampir_habis',
  'laris',
  'uang',
  'pemasukan',
  'barang_datang', // kapan barang dari supplier datang
  'tidak_jelas',
] as const

const SCHEMA = {
  type: 'object',
  properties: {
    intent: { type: 'string', enum: INTENTS },
    barang: { type: ['string', 'null'] },
    supplier: { type: ['string', 'null'] },
    harga: { type: ['number', 'null'] },
    satuan: { type: ['string', 'null'] },
    ongkir: { type: ['number', 'null'] },
    periode: { type: ['string', 'null'], enum: ['bulan_lalu', 'riwayat', null] },
    cabang: { type: ['string', 'null'], enum: ['Gading', 'Palur', null] },
  },
  required: ['intent', 'barang', 'supplier', 'harga', 'satuan', 'ongkir', 'periode', 'cabang'],
}

const SYSTEM = `Kamu penerjemah pesan pemilik toko bahan jok/karpet/kain (Toko Santri, cabang Gading dan Palur) menjadi JSON.
JANGAN menjawab pertanyaannya dan JANGAN mengarang angka. Isi field hanya dari kata-kata pengguna/percakapan.
intent:
- harga_riwayat: tanya harga beli dulu, bulan lalu, sejak kapan, naik/turun, riwayat.
- harga: tanya harga (jual/beli) sekarang suatu barang.
- stok: tanya sisa/stok barang.
- termurah: supplier mana paling murah untuk barang.
- catat_harga_beli: memberi harga baru dari supplier (mis. "harga X dari Y sekarang 17rb", "diganti jadi").
- ubah_harga_jual: mengubah harga jual barang.
- hampir_habis, laris, uang (saldo/uang ada berapa), pemasukan (uang masuk/QRIS/transfer), barang_datang (kapan barang supplier datang).
- tidak_jelas: bukan salah satu di atas.
barang: nama barang seperti diucapkan, lengkap dengan merk/ukuran/warna (contoh "lem fox biru 1 kg"). Bila pengguna menjawab pertanyaan balik ("yang fox", "nomor 2"), gabungkan dengan barang dari percakapan sebelumnya.
supplier: nama supplier bila disebut. harga: angka rupiah (17rb=17000, 1,5jt=1500000). satuan: per apa (biji, meter, roll, lembar, kg, pack, dus…). ongkir: angka bila disebut.
periode: "bulan_lalu" bila menyebut bulan lalu; "riwayat" bila tanya dulu/sejak/berubah; selain itu null.
cabang: "Gading"/"Palur" hanya bila disebut.`

type Turn = { role: 'user' | 'bot'; text: string }

export async function askAi(request: Request, env: Env) {
  if (!env.AI) return json({ error: 'ai_unavailable' }, 503)
  const raw = await request.text()
  if (raw.length > 4_000) return json({ error: 'too_large' }, 413)
  let body: { question?: unknown; context?: unknown }
  try {
    body = JSON.parse(raw)
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 500) : ''
  if (!question) return json({ error: 'bad_request' }, 400)
  const context = (Array.isArray(body.context) ? body.context : [])
    .filter((turn): turn is Turn => Boolean(turn) && typeof (turn as Turn).text === 'string')
    .slice(-6)
    .map((turn) => ({
      role: turn.role === 'bot' ? ('assistant' as const) : ('user' as const),
      content: turn.text.slice(0, 300),
    }))
  if (await overBudget(env, 'ai')) return quotaReached()

  const result = (await env.AI.run(AI_MODEL, {
    messages: [{ role: 'system', content: SYSTEM }, ...context, { role: 'user', content: question }],
    response_format: { type: 'json_schema', json_schema: SCHEMA },
    max_tokens: 160,
    temperature: 0,
  })) as { response?: unknown }

  let parsed: Record<string, unknown> | null = null
  const response = result?.response
  if (response && typeof response === 'object') parsed = response as Record<string, unknown>
  else if (typeof response === 'string') {
    try {
      parsed = JSON.parse(response.slice(response.indexOf('{'), response.lastIndexOf('}') + 1))
    } catch {
      parsed = null
    }
  }
  if (!parsed || !INTENTS.includes(parsed.intent as (typeof INTENTS)[number]))
    return json({ intent: 'tidak_jelas' })

  const text = (value: unknown, max = 80) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null)
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 1e10 ? value : null)
  return json({
    intent: parsed.intent,
    barang: text(parsed.barang),
    supplier: text(parsed.supplier),
    harga: num(parsed.harga),
    satuan: text(parsed.satuan, 20),
    ongkir: num(parsed.ongkir),
    periode: parsed.periode === 'bulan_lalu' || parsed.periode === 'riwayat' ? parsed.periode : null,
    cabang: parsed.cabang === 'Gading' || parsed.cabang === 'Palur' ? parsed.cabang : null,
  })
}
