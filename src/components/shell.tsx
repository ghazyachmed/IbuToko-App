/**
 * Komponen tampilan murni (tanpa data, tanpa window) yang dipakai bersama oleh
 * app dan oleh prerender saat build (scripts/prerender.mjs). Karena markup
 * HTML hasil build sama persis, React bisa "hydrate" layar Pilih Toko tanpa
 * menggambar ulang — tampilan muncul sebelum JavaScript selesai.
 */
import { type ReactNode, useSyncExternalStore } from 'react'
import type { Branch } from '@/lib/toko-types'

const noop = () => () => {}
/** false selama hydrate (sama dengan HTML prerender), true setelahnya. */
export const useHydrated = () => useSyncExternalStore(noop, () => true, () => false)

export function Brand() {
  return (
    <span className="brand" aria-label="Toko Santri">
      <span />
      <i />
    </span>
  )
}

export function StoreIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 46" aria-hidden="true">
      <path className="store-awning" d="M8 5h32l5 11H3Z" />
      <path className="store-stripe" d="M16 5h8v11h-10ZM32 5h-8v11h10Z" />
      <path
        className="store-line"
        d="M8 5h32l5 11H3ZM3 16c0 3 2.4 5.5 5.3 5.5S13.7 19 13.7 16c0 3 2.4 5.5 5.2 5.5S24 19 24 16c0 3 2.3 5.5 5.2 5.5s5.1-2.5 5.1-5.5c0 3 2.4 5.5 5.3 5.5S45 19 45 16M16 5l-2.3 11M24 5v11M32 5l2.3 11M7.5 22v19h33V22M20 41V31.5h8V41"
      />
    </svg>
  )
}

export function Heart({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 22" aria-hidden="true">
      <path d="M12 20.5S2 14.3 2 7.6A5.1 5.1 0 0 1 12 5.4a5.1 5.1 0 0 1 10 2.2c0 6.7-10 12.9-10 12.9Z" />
    </svg>
  )
}

export function Rays({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 30 30" aria-hidden="true">
      <path d="M15 10V3M21 13l5-4M22 20h6" />
    </svg>
  )
}

export function HomeHero() {
  return (
    <header className="home-hero">
      <Rays className="hero-rays" />
      <StoreIcon className="hero-store" />
      <b>Toko Santri</b>
      <Heart className="hero-heart" />
      <svg className="hero-wave" viewBox="0 0 400 28" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 14C55 2 105 2 160 12s110 14 160 4 60-10 80-8V28H0Z" />
      </svg>
    </header>
  )
}

/** Layar Pilih Toko. `children` (tombol pasang, tautan masuk) hanya di HP. */
export function BranchPickerView({
  branches,
  onChoose,
  children,
}: {
  branches: readonly Branch[]
  onChoose?: (branch: Branch) => void
  children?: ReactNode
}) {
  return (
    <main className="page home branch-home">
      <HomeHero />
      <section className="branch-content">
        <h1>Pilih Toko</h1>
        <div className="branch-options">
          {branches.map((item) => (
            <button className="branch-card" key={item} onClick={onChoose ? () => onChoose(item) : undefined}>
              <StoreIcon className="branch-store" />
              <b>{item}</b>
              <em>›</em>
            </button>
          ))}
        </div>
        {children}
      </section>
    </main>
  )
}
