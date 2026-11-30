/**
 * "Kirim Data ACOSYS": dibuka di Chrome pada Lenovo. Pilih cabang + folder
 * SALINAN database, lalu kirim ke cloud (sesi pemilik). Tanpa memasang apa pun
 * dan tanpa kunci tersimpan di Lenovo. Diolah GitHub Actions (22.00 / 07.00 WIB,
 * hanya bila secret Cloudflare sudah dipasang) atau dari Mac (sync_from_inbox.py).
 */
import { useEffect, useRef, useState } from 'react'
import { checkFolder, type FolderCheck, sendFolder } from '@/lib/acosys-upload'
import { dataSource } from '@/lib/data-source'
import { isCloudMode } from '@/lib/store'
import { type Branch, BRANCHES, shortDate } from '@/lib/toko-types'
import { Link } from '@/router'
import { haptic, PageHeader } from './TokoApp'

type Stage =
  | { kind: 'idle' }
  | { kind: 'sending'; done: number; total: number; label: string }
  | { kind: 'sent'; parts: number }
  | { kind: 'error'; message: string }

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString('id-ID', { maximumFractionDigits: 1 })} MB`
const dateTime = (ms: number) =>
  new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms)

export default function KirimAcosys() {
  const [branch, setBranch] = useState<Branch | null>(null)
  const [check, setCheck] = useState<FolderCheck | null>(null)
  const [stage, setStage] = useState<Stage>({ kind: 'idle' })
  const picker = useRef<HTMLInputElement>(null)

  // React belum punya prop untuk memilih folder; atribut ini didukung Chrome.
  useEffect(() => {
    picker.current?.setAttribute('webkitdirectory', '')
    picker.current?.setAttribute('directory', '')
  }, [])

  const source = dataSource()
  const busy = stage.kind === 'sending'

  if (!isCloudMode())
    return (
      <main className="page inner kirim">
        <PageHeader title="Kirim Data ACOSYS" subtitle="Perlu masuk dulu" back="/pilih-toko" />
        <section className="kirim-card">
          <p>Masuk dulu di Chrome ini dengan kata sandi, lalu buka halaman ini lagi.</p>
          <Link className="primary link-button" to="/masuk">
            Masuk
          </Link>
        </section>
      </main>
    )

  function choose(files: FileList | null) {
    setStage({ kind: 'idle' })
    if (!branch || !files?.length) return
    setCheck(checkFolder([...files], branch))
  }

  async function send() {
    if (!branch || !check?.ok) return
    try {
      const result = await sendFolder(check.files, branch, (done, total, label) => setStage({ kind: 'sending', done, total, label }))
      haptic()
      setStage({ kind: 'sent', parts: result.parts })
    } catch (error) {
      setStage({ kind: 'error', message: error instanceof Error ? error.message : 'Gagal mengirim.' })
    }
  }

  return (
    <main className="page inner kirim">
      <PageHeader title="Kirim Data ACOSYS" subtitle="Dari salinan di Lenovo" back="/pilih-toko" />

      <section className="kirim-card">
        <h2>1. Cabang</h2>
        <div className="kirim-branches" role="radiogroup" aria-label="Cabang">
          {BRANCHES.map((item) => (
            <button
              key={item}
              type="button"
              role="radio"
              aria-checked={branch === item}
              className={branch === item ? 'on' : ''}
              disabled={busy}
              onClick={() => {
                setBranch(item)
                setCheck(null)
                setStage({ kind: 'idle' })
                if (picker.current) picker.current.value = ''
              }}
            >
              {item}
              {source.kind === 'acosys' && source.branches[item] && <small>data sekarang per {shortDate(source.branches[item]!.asOf)}</small>}
            </button>
          ))}
        </div>
      </section>

      <section className="kirim-card">
        <h2>2. Folder salinan</h2>
        <p className="kirim-hint">
          Pilih folder SALINAN di <b>E:\data_acosys</b>, mis. <code>toko_santri_gading231026</code>. Jangan folder database
          aktif.
        </p>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => choose(event.target.files)}
          aria-label="Pilih folder salinan"
        />
        <button type="button" className="kirim-pick" disabled={!branch || busy} onClick={() => picker.current?.click()}>
          {branch ? 'Pilih folder…' : 'Pilih cabang dulu'}
        </button>
        {check && !check.ok && (
          <p className="form-error" role="alert">
            {check.message}
          </p>
        )}
        {check?.ok && (
          <dl className="kirim-summary">
            <div>
              <dt>Folder</dt>
              <dd>{check.folder}</dd>
            </div>
            <div>
              <dt>Data penjualan terakhir</dt>
              <dd className="nowrap">{dateTime(check.lastData)}</dd>
            </div>
            <div>
              <dt>Ukuran (7 tabel)</dt>
              <dd className="nowrap">{mb(check.bytes)}</dd>
            </div>
          </dl>
        )}
      </section>

      <section className="kirim-card">
        <h2>3. Kirim</h2>
        <button type="button" className="primary" disabled={!check?.ok || busy || stage.kind === 'sent'} onClick={() => void send()}>
          {stage.kind === 'sending' ? `${stage.label} ${stage.done}/${stage.total}` : `Kirim data ${branch ?? ''}`.trim()}
        </button>
        {stage.kind === 'sending' && <progress max={stage.total} value={stage.done} aria-label="Kemajuan kirim" />}
        {stage.kind === 'sent' && (
          <p className="kirim-ok" role="status">
            Terkirim ✓ ({stage.parts} bagian). Kiriman aman menunggu di cloud sampai diolah. Setelah diolah, app menulis{' '}
            <b>Data ACOSYS per</b> tanggal yang baru.
          </p>
        )}
        {stage.kind === 'error' && (
          <p className="form-error" role="alert">
            {stage.message}
          </p>
        )}
      </section>
    </main>
  )
}
