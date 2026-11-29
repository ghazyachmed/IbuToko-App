import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/fredoka/500.css'
import '@fontsource/fredoka/600.css'
import '@fontsource/nunito/400.css'
import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'
import '@fontsource/nunito/800.css'
import TokoApp from '@/components/TokoApp'
import { loadDevSnapshot } from '@/lib/store'
import '@/styles/styles.css'

async function start() {
  // Data asli ACOSYS hanya di dev server lokal; build produksi selalu simulasi.
  if (import.meta.env.DEV) await loadDevSnapshot()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TokoApp />
    </StrictMode>,
  )
}
void start()
