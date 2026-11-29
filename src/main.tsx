import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/fredoka/500.css'
import '@fontsource/fredoka/600.css'
import '@fontsource/nunito/400.css'
import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'
import '@fontsource/nunito/800.css'
import TokoApp from '@/components/TokoApp'
import { loadCloudData, loadDevSnapshot } from '@/lib/store'
import '@/styles/styles.css'

async function start() {
  // Dev lokal: snapshot ACOSYS dari luar repo. Produksi: data dari D1 hanya
  // setelah pemilik masuk; selain itu tetap data simulasi.
  if (import.meta.env.DEV) await loadDevSnapshot()
  else await loadCloudData()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TokoApp />
    </StrictMode>,
  )
}
void start()
