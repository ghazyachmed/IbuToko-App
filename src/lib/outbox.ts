/**
 * Antrian kirim (outbox) untuk catatan baru. Kerja satu per satu (leaky bucket)
 * agar server tidak dibanjiri, mengulang saat gagal sementara dengan jeda naik
 * (backoff), dan memberi tahu bila server menolak atau sudah menyerah. Dipakai
 * agar pencatatan tidak hilang walau jaringan sedang buruk.
 */
export type SendResult = 'ok' | 'retry' | 'reject'
type Options<T> = {
  intervalMs?: number
  retryMs?: number
  maxRetries?: number
  onDrop?: (item: T, reason: SendResult) => void
  wait?: (ms: number) => Promise<void>
}

export class Outbox<T> {
  private queue: Array<{ item: T; tries: number }> = []
  private running = false
  private done: Promise<void> = Promise.resolve()
  private resolveIdle: (() => void) | null = null
  private readonly intervalMs: number
  private readonly retryMs: number
  private readonly maxRetries: number
  private readonly onDrop: (item: T, reason: SendResult) => void
  private readonly wait: (ms: number) => Promise<void>

  constructor(private readonly send: (item: T) => Promise<SendResult>, options: Options<T> = {}) {
    this.intervalMs = options.intervalMs ?? 400
    this.retryMs = options.retryMs ?? 3_000
    this.maxRetries = options.maxRetries ?? 6
    this.onDrop = options.onDrop ?? (() => {})
    this.wait = options.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  push(item: T) {
    this.queue.push({ item, tries: 0 })
    if (!this.running) {
      this.done = this.run()
    }
  }

  /** Selesai saat antrian kosong (untuk tes dan untuk menunggu sebelum keluar). */
  idle() {
    return this.running ? this.done : Promise.resolve()
  }

  private async run() {
    this.running = true
    while (this.queue.length) {
      const entry = this.queue[0]
      let result: SendResult
      try {
        result = await this.send(entry.item)
      } catch {
        result = 'retry'
      }
      if (result === 'ok') {
        this.queue.shift()
        if (this.queue.length && this.intervalMs) await this.wait(this.intervalMs)
      } else if (result === 'reject') {
        this.queue.shift()
        this.onDrop(entry.item, 'reject')
      } else {
        entry.tries += 1
        if (entry.tries > this.maxRetries) {
          this.queue.shift()
          this.onDrop(entry.item, 'retry')
        } else {
          await this.wait(Math.min(this.retryMs * entry.tries, 30_000))
        }
      }
    }
    this.running = false
    this.resolveIdle?.()
    this.resolveIdle = null
  }
}
