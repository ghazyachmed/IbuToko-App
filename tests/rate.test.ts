import { describe, expect, it } from 'vitest'
import { TokenBucket } from '@/lib/rate'

describe('TokenBucket (batas AI di HP)', () => {
  it('mengizinkan sampai kapasitas, lalu menolak', () => {
    let now = 0
    const bucket = new TokenBucket(3, 0.1, () => now)
    expect([bucket.take(), bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, true, false])
  })
  it('terisi lagi sesuai waktu, tidak melebihi kapasitas', () => {
    let now = 0
    const bucket = new TokenBucket(2, 1, () => now)
    bucket.take()
    bucket.take()
    expect(bucket.take()).toBe(false)
    now = 1_000
    expect(bucket.take()).toBe(true)
    now = 60_000
    expect(bucket.available()).toBe(2)
  })
})
