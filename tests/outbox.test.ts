import { describe, expect, it, vi } from 'vitest'
import { Outbox } from '@/lib/outbox'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('Outbox (antrian kirim catatan, leaky bucket + retry)', () => {
  it('mengirim satu per satu sesuai urutan', async () => {
    const sent: number[] = []
    const box = new Outbox<number>(async (n) => (sent.push(n), 'ok'), { intervalMs: 0, retryMs: 1 })
    box.push(1)
    box.push(2)
    box.push(3)
    await box.idle()
    expect(sent).toEqual([1, 2, 3])
  })
  it('mengulang bila gagal sementara, lalu berhasil', async () => {
    let calls = 0
    const box = new Outbox<string>(async () => (++calls < 3 ? 'retry' : 'ok'), { intervalMs: 0, retryMs: 1, maxRetries: 5 })
    box.push('a')
    await box.idle()
    expect(calls).toBe(3)
  })
  it('memberi tahu bila ditolak server, dan tidak mengulang', async () => {
    const onDrop = vi.fn()
    const send = vi.fn(async () => 'reject' as const)
    const box = new Outbox<string>(send, { intervalMs: 0, retryMs: 1, onDrop })
    box.push('x')
    await box.idle()
    expect(send).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledWith('x', 'reject')
  })
  it('menyerah setelah batas ulang dan memberi tahu', async () => {
    const onDrop = vi.fn()
    const box = new Outbox<string>(async () => 'retry', { intervalMs: 0, retryMs: 1, maxRetries: 2, onDrop })
    box.push('y')
    await box.idle()
    await tick()
    expect(onDrop).toHaveBeenCalledWith('y', 'retry')
  })
})
