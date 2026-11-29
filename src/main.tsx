import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/fredoka/500.css'
import '@fontsource/fredoka/600.css'
import '@fontsource/nunito/400.css'
import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'
import '@fontsource/nunito/800.css'
import TokoApp from '@/components/TokoApp'
import { hasOwnerHint, loadCloudData, loadDevSnapshot } from '@/lib/store'
import '@/styles/styles.css'

function render() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TokoApp />
    </StrictMode>,
  )
}

async function start() {
  // ?masuk=1 datang dari link WA yang baru diketuk: muat data asli dulu.
  const params = new URLSearchParams(window.location.search)
  const justEntered = params.has('masuk')
  if (justEntered) window.history.replaceState(null, '', window.location.pathname)

  if (import.meta.env.DEV) {
    await loadDevSnapshot()
    return render()
  }
  if (justEntered || hasOwnerHint()) {
    // Pemilik: tunggu data asli agar tidak sempat melihat angka simulasi.
    await loadCloudData()
    return render()
  }
  // Pengunjung: tampil langsung (tidak menunggu server). Bila ternyata HP ini
  // sudah masuk (cookie lama tanpa penanda), muat ulang sekali dengan data asli.
  render()
  void loadCloudData().then((real) => {
    if (real) window.location.reload()
  })
}
void start()
