/**
 * Repository: SEMUA akses D1 ada di sini, selalu dengan parameter terikat
 * (?1, ?2 …) — tidak ada SQL yang dirangkai dari input pengguna.
 * Handler/validator bergantung pada interface AppRepo, bukan D1 langsung,
 * sehingga mudah diuji dengan repo tiruan.
 */
import type { D1, D1Result } from './auth'

export type Row = Record<string, unknown>
export type RecordKind = 'payment' | 'price' | 'sell_price'
export type StoredRecord = { id: string; branch: string; kind: RecordKind; productKey: string | null; payload: Row; acosysRecorded: boolean }
/** Satu potongan unggahan agen PC kasir (gzip → base64 → dipotong). */
export type InboxPart = { batch: string; branch: string; part: number; parts: number; sha256: string; data: string }
export type AcosysTables = { snapshot: Row[]; products: Row[]; invoices: Row[]; payments: Row[]; income: Row[]; accounts: Row[] }

export interface AppRepo {
  invoiceTotal(id: string, branch: string): Promise<number | null>
  latestCost(branch: string, productKey: string): Promise<{ date: string; basePrice: number } | null | undefined>
  hasPriceSince(branch: string, productKey: string, date: string): Promise<boolean>
  insertRecord(record: StoredRecord): Promise<void>
  listRecords(limit: number): Promise<Array<{ kind: RecordKind; payload_json: string }>>
  acosysTables(): Promise<AcosysTables>
  ping(): Promise<boolean>
  saveInboxPart(part: InboxPart): Promise<void>
  getChat(device: string, branch: string): Promise<ChatRow | null>
  putChat(device: string, branch: string, week: string, itemsJson: string, draft: string): Promise<void>
}

/** Riwayat Tanya & Catat pekan ini untuk satu HP + cabang. */
export type ChatRow = { week: string; items_json: string; draft: string }

const rows = <T>(result: D1Result<T>) => result.results

export class D1Repo implements AppRepo {
  constructor(private readonly db: D1) {}

  async invoiceTotal(id: string, branch: string) {
    const found = rows(await this.db.prepare('SELECT total FROM acosys_invoice WHERE id = ?1 AND branch = ?2').bind(id, branch).all<{ total: number }>())
    return found.length ? Number(found[0].total) : null
  }

  /** undefined = barang tidak ada; null = barang ada tapi belum punya harga beli. */
  async latestCost(branch: string, productKey: string) {
    const found = rows(
      await this.db.prepare('SELECT detail_json FROM acosys_product WHERE branch = ?1 AND key = ?2').bind(branch, productKey).all<{ detail_json: string }>(),
    )
    if (!found.length) return undefined
    const cost = (JSON.parse(found[0].detail_json) as { latestCost?: { date: string; basePrice: number } | null }).latestCost
    return cost ?? null
  }

  async hasPriceSince(branch: string, productKey: string, date: string) {
    const found = rows(
      await this.db
        .prepare(
          "SELECT 1 FROM app_record WHERE kind = 'price' AND branch = ?1 AND product_key = ?2 AND json_extract(payload_json, '$.date') >= ?3 LIMIT 1",
        )
        .bind(branch, productKey, date)
        .all(),
    )
    return found.length > 0
  }

  async insertRecord(record: StoredRecord) {
    await this.db
      .prepare(
        "INSERT OR IGNORE INTO app_record (id, branch, kind, status, payload_json, acosys_recorded, product_key, confirmed_at) VALUES (?1, ?2, ?3, 'confirmed', ?4, ?5, ?6, datetime('now'))",
      )
      .bind(record.id, record.branch, record.kind, JSON.stringify(record.payload), record.acosysRecorded ? 1 : 0, record.productKey)
      .run()
  }

  async listRecords(limit: number) {
    return rows(
      await this.db
        .prepare("SELECT kind, payload_json FROM app_record WHERE status = 'confirmed' ORDER BY created_at DESC LIMIT ?1")
        .bind(limit)
        .all<{ kind: RecordKind; payload_json: string }>(),
    )
  }

  async acosysTables() {
    const [snapshot, products, invoices, payments, income, accounts] = await this.db.batch([
      this.db.prepare('SELECT * FROM acosys_snapshot'),
      this.db.prepare('SELECT detail_json FROM acosys_product ORDER BY name'),
      this.db.prepare('SELECT * FROM acosys_invoice ORDER BY date DESC'),
      this.db.prepare('SELECT * FROM acosys_payment ORDER BY date DESC'),
      this.db.prepare('SELECT * FROM acosys_income ORDER BY date DESC'),
      this.db.prepare('SELECT * FROM acosys_account'),
    ])
    const r = (x: D1Result<unknown>) => x.results as Row[]
    return { snapshot: r(snapshot), products: r(products), invoices: r(invoices), payments: r(payments), income: r(income), accounts: r(accounts) }
  }

  /** Idempoten: unggah ulang potongan yang sama menimpa, bukan menggandakan. */
  async saveInboxPart(part: InboxPart) {
    await this.db
      .prepare(
        'INSERT OR REPLACE INTO sync_inbox (batch_id, branch, part, parts, sha256, data, processed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)',
      )
      .bind(part.batch, part.branch, part.part, part.parts, part.sha256, part.data)
      .run()
  }

  async getChat(device: string, branch: string) {
    const found = rows(
      await this.db
        .prepare('SELECT week, items_json, draft FROM app_chat WHERE device = ?1 AND branch = ?2')
        .bind(device, branch)
        .all<ChatRow>(),
    )
    return found[0] ?? null
  }

  /** Satu baris per HP + cabang, ditimpa: jumlah baris tidak bertambah. */
  async putChat(device: string, branch: string, week: string, itemsJson: string, draft: string) {
    await this.db
      .prepare(
        "INSERT OR REPLACE INTO app_chat (device, branch, week, items_json, draft, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, datetime('now'))",
      )
      .bind(device, branch, week, itemsJson, draft)
      .run()
  }

  async ping() {
    try {
      await this.db.prepare('SELECT 1').all()
      return true
    } catch {
      return false
    }
  }
}
