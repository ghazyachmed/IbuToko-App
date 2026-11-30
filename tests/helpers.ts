import type { AppRepo, ChatRow, InboxPart, RecordKind, StoredRecord } from '../worker/repo'

/** Repo tiruan di memori: tidak menyentuh D1, untuk menguji validasi & handler. */
export class FakeRepo implements AppRepo {
  saved: StoredRecord[] = []
  inbox: InboxPart[] = []
  chats = new Map<string, ChatRow>()
  /** true = tabel app_chat belum ada (migrasi belum dijalankan). */
  chatBroken = false
  constructor(
    private readonly data: {
      invoices?: Record<string, { branch: string; total: number }>
      costs?: Record<string, { date: string; basePrice: number } | null>
      priceSince?: Set<string>
      tables?: Partial<Parameters<AppRepo['acosysTables']> extends [] ? Awaited<ReturnType<AppRepo['acosysTables']>> : never>
    } = {},
  ) {}
  async invoiceTotal(id: string, branch: string) {
    const inv = this.data.invoices?.[id]
    return inv && inv.branch === branch ? inv.total : null
  }
  async latestCost(branch: string, key: string) {
    return this.data.costs ? this.data.costs[`${branch}|${key}`] : undefined
  }
  async hasPriceSince(branch: string, key: string, _date: string) {
    return Boolean(this.data.priceSince?.has(`${branch}|${key}`))
  }
  async insertRecord(record: StoredRecord) {
    if (!this.saved.some((r) => r.id === record.id)) this.saved.push(record)
  }
  async listRecords() {
    return this.saved.map((r) => ({ kind: r.kind as RecordKind, payload_json: JSON.stringify(r.payload) }))
  }
  async acosysTables() {
    return { snapshot: [], products: [], invoices: [], payments: [], income: [], accounts: [], ...(this.data.tables ?? {}) }
  }
  async ping() {
    return true
  }
  async getChat(device: string, branch: string) {
    if (this.chatBroken) throw new Error('no such table: app_chat')
    return this.chats.get(`${device}|${branch}`) ?? null
  }
  async putChat(device: string, branch: string, week: string, itemsJson: string, draft: string) {
    if (this.chatBroken) throw new Error('no such table: app_chat')
    this.chats.set(`${device}|${branch}`, { week, items_json: itemsJson, draft })
  }
  async saveInboxPart(part: InboxPart) {
    this.inbox = this.inbox.filter((p) => !(p.batch === part.batch && p.part === part.part))
    this.inbox.push(part)
  }
}

export const TODAY = new Date('2026-10-27T00:00:00Z')
