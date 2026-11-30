/**
 * Layar Tanya & Catat. Dimuat terpisah (lazy) agar mesin jawaban (tanya-data)
 * tidak memperbesar JavaScript layar awal; di-prefetch saat app senggang.
 */
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { matchesQuery, searchTokens } from '@/lib/catalog'
import { restoreChat } from '@/lib/chat'
import { loadChat, peekChat, saveChat } from '@/lib/chat-store'
import { dataLabel, isAcosys } from '@/lib/data-source'
import { askAiIntent, isCloudMode } from '@/lib/store'
import {
  type Answer,
  answerQuestion,
  canonicalQuestion,
  type Card,
  priceAnalysis,
  type SavedResult,
  sellAnalysis,
} from '@/lib/tanya-data'
import { todayISO } from '@/lib/toko-types'
import { Link } from '@/router'
import { AcosysChoice, type ConfirmOutcome, haptic, Icon, PageHeader, useStore } from './TokoApp'

/** "Rp 107.000/Lembar" boleh turun baris setelah "/", bukan di tengah angka atau kata. */
function breakAfterSlash(value: string) {
  const parts = value.split('/')
  return parts.flatMap((part, index) => (index < parts.length - 1 ? [`${part}/`, <wbr key={index} />] : [part]))
}

/** Hasil simpan (dari store) → kartu analisis untuk chat. */
function savedResult(outcome: ConfirmOutcome): SavedResult {
  if (!outcome.ok) return { lines: [outcome.message], cards: [] }
  if (!outcome.product) return { lines: ['Tersimpan ✓'], cards: [] }
  return outcome.kind === 'sell' ? sellAnalysis(outcome.product) : priceAnalysis(outcome.product, outcome.entryId ?? '')
}

function AnswerCards({ cards }: { cards?: Card[] }) {
  if (!cards?.length) return null
  return (
    <div className="answer-cards">
      {cards.map((card, index) => (
        <section className="answer-card" key={`${card.title}-${index}`}>
          <h3>{card.title}</h3>
          {card.sub && <small>{card.sub}</small>}
          <dl>
            {card.rows.map((item, rowIndex) => (
              <div key={rowIndex} className={item.tone ?? ''}>
                <dt>{item.label}</dt>
                <dd>{breakAfterSlash(item.value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}

type ChatItem =
  | { id: number; role: 'user'; text: string }
  | { id: number; role: 'bot'; answer: Answer; state?: 'saved' | 'cancelled'; result?: SavedResult }

const EXAMPLES = [
  'Uang ada berapa?',
  'Apa yang hampir habis?',
  'Barang apa yang laris?',
  'Tagihan APP sudah lunas?',
  'Barang Kondang Jaya datang kapan?',
  'Isi 1 koli Africa 115 X 155?',
  'Spon ati 9mm dari Kondang Jaya kemarin berapa?',
  'Karpet Mitra sama Planet murah mana?',
  'Catat harga Busa Ati 9 mm Hitam dari Kondang Jaya Rp 86.000 per LBR',
  'Ubah harga jual Lem Fox Biru jadi Rp 54.000',
]

/** Tanya & Catat: tanya, atau catat harga baru dari WA supplier. */
export default function AskData() {
  const store = useStore()
  const { branch, invoices, payments, customerIncome, balances, products, confirmAction } = store
  // Riwayat pekan ini + ketikan yang belum terkirim (lihat chat-store.ts).
  const remembered = branch ? peekChat(branch) : null
  const [input, setInput] = useState(() => remembered?.draft ?? '')
  const [chat, setChat] = useState<ChatItem[]>(() => (remembered ? restoreChat<ChatItem>(remembered.items) : []))
  const [loaded, setLoaded] = useState(Boolean(remembered))
  const examples = useMemo(() => {
    if (!isAcosys()) return EXAMPLES
    // Data ACOSYS: contoh memakai barang asli cabang ini.
    const sample = products.find((product) => product.branch === branch && product.history.length > 1)
    return [
      'Uang ada berapa?',
      'Apa yang hampir habis?',
      'Barang apa yang laris?',
      ...(sample
        ? [
            `Harga ${sample.name} bulan lalu berapa?`,
            `Catat harga ${sample.name} dari ${sample.supplier} Rp ${Math.round(sample.history[0].unitPrice).toLocaleString('id-ID')} per ${sample.history[0].unit}`,
          ]
        : []),
    ]
  }, [products, branch])
  const [acosys, setAcosys] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)
  // Id berbasis waktu: pesan baru tidak bentrok dengan riwayat yang dimuat.
  const nextId = useRef(Date.now())
  const latest = useRef({ chat, input, loaded })
  useEffect(() => {
    latest.current = { chat, input, loaded }
  })

  // Muat riwayat pekan ini (cloud bila sudah masuk). Pesan yang terlanjur dikirim tetap ada.
  useEffect(() => {
    if (!branch) return
    let alive = true
    void loadChat(branch).then((stored) => {
      if (!alive) return
      const items = restoreChat<ChatItem>(stored.items)
      setChat((current) => {
        const known = new Set(items.map((item) => item.id))
        return [...items, ...current.filter((item) => !known.has(item.id))]
      })
      setInput((current) => current || stored.draft)
      setLoaded(true)
    })
    return () => {
      alive = false
    }
  }, [branch])

  // Simpan otomatis: percakapan segera, ketikan setelah berhenti mengetik.
  const previousChat = useRef(chat)
  useEffect(() => {
    if (!branch || !loaded) return
    const chatChanged = previousChat.current !== chat
    previousChat.current = chat
    const timer = setTimeout(() => saveChat(branch, chat, input), chatChanged ? 400 : 1500)
    return () => clearTimeout(timer)
  }, [chat, input, branch, loaded])

  // App ditutup / pindah aplikasi / pindah halaman: simpan saat itu juga.
  useEffect(() => {
    if (!branch) return
    const flush = () => {
      const { chat: items, input: draft, loaded: ready } = latest.current
      if (ready) saveChat(branch, items, draft, true)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [branch])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [chat])

  /*
   * Cache jawaban: pertanyaan yang sama (huruf besar/kecil, spasi, tanda tanya
   * diabaikan) tidak dihitung ulang selama data belum berubah dan masih hari
   * yang sama. Jawaban dibuat oleh aturan (rule-based) di HP: tanpa AI, tanpa
   * database, tanpa internet. Kalau nanti ada database/AI, urutannya tetap:
   * aturan → cache → baru panggil server.
   */
  const cache = useRef(new Map<string, Answer>())
  const cacheData = useRef<unknown[]>([])
  /** Pertanyaan balik yang sedang menunggu jawaban Ibu ("yang mana?"). */
  const pending = useRef<Answer['clarify'] | null>(null)
  /** Hasil terjemahan AI per kalimat (hemat kuota). */
  const aiCache = useRef(new Map<string, string | null>())

  function cachedAnswer(text: string, pick?: string) {
    const deps = [invoices, payments, customerIncome, balances, products]
    if (deps.some((dep, index) => dep !== cacheData.current[index])) {
      cache.current.clear()
      cacheData.current = deps
    }
    const key = `${todayISO()}|${branch}|${pick ?? ''}|${text.toLowerCase().replace(/[?!.,]+/g, ' ').replace(/\s+/g, ' ').trim()}`
    const hit = cache.current.get(key)
    if (hit) return hit
    const answer = answerQuestion(text, branch ?? 'Gading', {
      invoices,
      payments,
      income: customerIncome,
      accounts: balances,
      products,
    }, pick)
    // Pratinjau "Simpan?" tidak di-cache: tiap kali harus dikonfirmasi ulang.
    if (!answer.action) cache.current.set(key, answer)
    return answer
  }

  /** Cocokkan jawaban Ibu ("yang Fox", "2", atau nama lengkap) ke pilihan. */
  function resolvePick(reply: string) {
    const clarify = pending.current
    if (!clarify) return null
    // Hanya nomor: "2", "nomor 2", "yang ke-2".
    const number = reply.trim().match(/^(?:no(?:mor)?\.?\s*|(?:yang\s+)?ke-?\s*)?(\d)\s*[.)]?$/i)
    if (number) return clarify.options[Number(number[1]) - 1] ?? null
    const tokens = searchTokens(reply).filter((token) => !['yang', 'itu', 'merk', 'merek', 'dengan', 'pakai', 'ya', 'bu'].includes(token))
    if (!tokens.length) return null
    const hits = clarify.options.filter((option) => matchesQuery(option.label, tokens))
    return hits.length === 1 ? hits[0] : null
  }

  function ask(question: string, chosen?: { id: string; label: string }) {
    const text = question.trim()
    if (!text) return
    const option = chosen ?? resolvePick(text)
    const original = option && pending.current ? pending.current.question : null
    // "refine:fox" = Ibu memilih merk/jenis → persempit pertanyaan awal.
    let answer = !original
      ? cachedAnswer(text)
      : option!.id.startsWith('refine:')
        ? cachedAnswer(`${original} ${option!.id.slice(7)}`)
        : cachedAnswer(original, option!.id)
    // Jawaban Ibu lebih lengkap dari pilihan ("Fox Biru 1 kg"): gabungkan dengan
    // pertanyaan awal agar maksudnya (mis. "bulan lalu") tidak hilang.
    if (!option && pending.current) {
      const merged = cachedAnswer(`${pending.current.question} ${text}`)
      const narrower =
        merged.understood !== false &&
        (!merged.clarify || merged.clarify.options.length < pending.current.options.length)
      if (narrower) answer = merged
    }
    pending.current = answer.clarify ?? null
    // Urutan: aturan → cache → AI. AI hanya dipakai bila aturan tidak paham,
    // dan hanya menerjemahkan kalimat; angka tetap dihitung dari data.
    const useAi = answer.understood === false && isCloudMode()
    const botId = nextId.current + 1
    setChat((items) => [
      ...items.map((item) =>
        item.role === 'bot' && item.answer.action && !item.state ? { ...item, state: 'cancelled' as const } : item,
      ),
      { id: nextId.current++, role: 'user', text },
      {
        id: nextId.current++,
        role: 'bot',
        answer: useAi ? { branch: answer.branch, lines: ['Sebentar, Bu…'], sources: [] } : answer,
      },
    ])
    setInput('')
    setAcosys(false)
    if (useAi) void askWithAi(text, botId, answer)
  }

  /** Teks percakapan terakhir untuk AI (tanpa angka kartu/data keuangan). */
  function chatContext() {
    return chat.slice(-6).map((item) =>
      item.role === 'user'
        ? { role: 'user' as const, text: item.text }
        : {
            role: 'bot' as const,
            text: [...item.answer.lines, ...(item.answer.clarify?.options.map((option) => option.label) ?? [])].join(' / '),
          },
    )
  }

  async function askWithAi(text: string, botId: number, fallback: Answer) {
    const key = `${branch}|${text.toLowerCase()}|${pending.current?.question ?? ''}`
    let canonical = aiCache.current.get(key)
    if (canonical === undefined) {
      const intent = await askAiIntent(text, chatContext())
      canonical = intent ? canonicalQuestion(intent, text) : null
      aiCache.current.set(key, canonical)
    }
    const better = canonical ? cachedAnswer(canonical) : null
    const final = better && better.understood !== false ? better : fallback
    pending.current = final.clarify ?? null
    setChat((items) => items.map((item) => (item.id === botId && item.role === 'bot' ? { ...item, answer: final } : item)))
  }

  function decide(id: number, save: boolean) {
    const target = chat.find((item) => item.id === id)
    if (!target || target.role !== 'bot' || !target.answer.action || target.state) return
    // Simpan sekali saja di luar setState (setState bisa dijalankan dua kali di mode dev).
    const result = save ? savedResult(confirmAction(target.answer.action, acosys)) : undefined
    if (save) haptic()
    setChat((items) =>
      items.map((item) =>
        item.id === id && item.role === 'bot'
          ? { ...item, state: save ? 'saved' : 'cancelled', result }
          : item,
      ),
    )
  }

  return (
    <main className="page inner ask-page">
      <PageHeader title="Tanya & Catat" subtitle={`${branch} • ${dataLabel(branch)}`} />
      <section className="ask-panel">
        {!chat.length && (
          <div className="ask-intro">
            <span>
              <Icon name="ask" />
            </span>
            <h2>Mau tanya apa, Bu?</h2>
            <p>Bisa tanya, atau catat harga baru dari WA supplier.</p>
          </div>
        )}
        <div className="suggestions">
          {examples.map((text) => (
            <button key={text} onClick={() => ask(text)}>
              {text}
            </button>
          ))}
        </div>
        <div className="chat">
          {chat.map((item) =>
            item.role === 'user' ? (
              <p className="chat-user" key={item.id}>
                {item.text}
              </p>
            ) : (
              <div className={`answer ${item.answer.tone ?? ''}`} key={item.id}>
                {item.answer.lines.map((line, index) => (
                  <p key={index}>{line}</p>
                ))}
                <AnswerCards cards={item.answer.cards} />
                {item.answer.clarify && (
                  <div className="suggestions clarify">
                    {item.answer.clarify.options.map((option, index) => (
                      <button key={option.id} onClick={() => ask(option.label, option)}>
                        {index + 1}. {option.label}
                      </button>
                    ))}
                  </div>
                )}
                {item.answer.notes?.map((note, index) => (
                  <p className="answer-note" key={index}>
                    {note}
                  </p>
                ))}
                {item.answer.action && !item.state && (
                  <div className="confirm">
                    <AcosysChoice value={acosys} onChange={setAcosys} />
                    <div>
                      <button className="confirm-yes" onClick={() => decide(item.id, true)}>
                        Simpan
                      </button>
                      <button className="confirm-no" onClick={() => decide(item.id, false)}>
                        Batal
                      </button>
                    </div>
                  </div>
                )}
                {item.state === 'cancelled' && item.answer.action && <p className="muted">Tidak disimpan.</p>}
                {item.state === 'saved' && (
                  <div className="saved">
                    {item.result?.lines.map((line, index) => (
                      <p key={index}>{line}</p>
                    ))}
                    <AnswerCards cards={item.result?.cards} />
                  </div>
                )}
                {item.answer.sources.length > 0 && (
                  <div className="sources">
                    <b>Sumber</b>
                    {item.answer.sources.slice(0, 4).map((source, index) => (
                      <Link to={source.to} key={`${source.label}-${index}`}>
                        {source.label}
                        <span>›</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ),
          )}
          <div ref={endRef} />
        </div>
        <form
          className="ask-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault()
            ask(input)
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Tulis pertanyaan atau harga baru…"
            aria-label="Pertanyaan"
          />
          <button aria-label="Kirim">↑</button>
        </form>
      </section>
    </main>
  )
}

