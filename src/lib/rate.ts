/**
 * Token bucket untuk membatasi laju di sisi HP (mis. panggilan AI), supaya
 * ketukan beruntun tidak menghabiskan kuota harian. Mengizinkan ledakan singkat
 * sampai `capacity`, lalu terisi `refillPerSec` token per detik.
 */
export class TokenBucket {
  private tokens: number
  private last: number
  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity
    this.last = now()
  }
  private refill() {
    const t = this.now()
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.refillPerSec)
    this.last = t
  }
  available() {
    this.refill()
    return Math.floor(this.tokens)
  }
  take(cost = 1) {
    this.refill()
    if (this.tokens < cost) return false
    this.tokens -= cost
    return true
  }
}
