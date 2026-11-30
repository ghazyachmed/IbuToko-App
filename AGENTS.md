# Toko Santri

Mobile-first PWA for the Gading and Palur shops. React 19 + Vite 8 + TypeScript,
Tailwind CSS v4 (via `@tailwindcss/vite`) plus the hand-written styles in
`src/styles/styles.css`. Cloudflare Worker `ibutoko-app` (static assets + `/api` + D1 + Workers AI), deployed by Workers Builds from `main`.

**Read `docs/PRD.md` first** (product) and `docs/arsitektur.md` (architecture, ADRs, capacity vs Free plan) for the product requirements, the owner's glossary
and workflow, business rules, and the Phase 2 plan (database, login, AI chatbot,
OCR, ACOSYS). Update its decision log when a product decision changes.

## Commands

- `pnpm install`
- `pnpm dev` — local dev server
- `pnpm run typecheck`
- `pnpm test` — Vitest (36+ tests incl. `tests/security.test.ts`); write the test first for every new feature
- `pnpm run build` — typecheck + tests + production build into `dist/` (tests gate every deploy)
- `pnpm preview` — serve `dist/` locally

Toolchain: Node 22 (`.node-version`, `.nvmrc`), pnpm 10 (`packageManager`).

## Structure

- `src/components/TokoApp.tsx` — all screens. Flow: first open / after install →
  Pilih Toko → (browser only) Pasang Aplikasi → Beranda. Menu: Buku Besar (notes
  grouped per supplier → nota detail), Buku Uang (per day), Tanya & Catat (chat that
  answers questions and records new buy/sell prices after confirmation).
  There is no Harga Barang page; `/app/harga-barang` redirects to Tanya & Catat.
- `src/components/shell.tsx` — pure layout pieces (HomeHero, BranchPickerView,
  icons) shared by the app and the build-time prerender. No data, no `window`.
- `src/components/AskData.tsx` — Tanya & Catat screen, lazy-loaded (own chunk,
  prefetched when idle) so the answer engine is not in the first JS bundle.
- `src/prerender.tsx` + `scripts/prerender.mjs` — after `vite build`, write
  `dist/pilih-toko.html` (hydrated) and `dist/app.html` (pink header, replaced).
  The prerendered markup must equal the first client render: anything
  browser-dependent inside `BranchPickerView` must be gated by `useHydrated()`,
  and `usePathname`'s server snapshot must stay the real browser path.
  Never put data in a prerendered shell (tests enforce this).
- `src/components/KirimAcosys.tsx` + `src/lib/acosys-upload.ts` — `/kirim-acosys`:
  the owner (Chrome on the Lenovo) picks a COPY folder; the page sends only the
  7 tables' MyISAM files (TSFOLDER1 format, gzip, SHA-256, 800k-char parts) to
  `POST /api/sync/owner-upload` (owner session). Rejects wrong-branch folder
  names, incomplete folders, and files changed < 10 min ago (live database).
- `src/router.tsx` — tiny History-API router; keep existing paths.
- `src/data/katalog.ts` — products from the Toko Santri Nonongan catalogue
  (names, categories, sell units, retail prices) + simulated purchase units.
- `src/data/simulasi.ts` — deterministic SIMULATED suppliers, purchases, stock
  movements, notes, payments, income, and accounts per branch.
- `src/lib/store.ts` — merges simulated data with records made on the device
  (payments, price info from suppliers, sell-price changes; localStorage).
- `src/lib/tanya-data.ts` — rule-based answers; every answer cites its source.
  Keep answers SHORT and in plain everyday Indonesian for a non-technical owner.
- `public/` — manifest, icons, `sw.js`, Cloudflare `_headers`.

## Rules

- Visitors who are not logged in see only simulated data (`simulated: true`),
  clearly labelled. Ibu/Bapak get in with the password at `/masuk` (secret
  `APP_PASSWORD`, ≥ 8 chars; when set it is the only field on the page; no "pemilik" wording on screen) or a one-tap secret link
  (`/api/enter?k=…`, `scripts/make_access_link.sh`); then the app loads ACOSYS
  data from Cloudflare D1 via `/api/data` (Worker in `worker/`, config in
  `wrangler.toml`, deployed by Workers Builds on push to `main`; `[build]` runs `npm run build`). Every `/api` data
  route requires the signed session cookie; responses are `no-store`. Never
  store real data on the device or in the service worker cache.
- `acosys_*` D1 tables are read-only copies replaced on each sync; new records
  from the app go to `app_record` (POST `/api/records`, validated in the
  Worker, incl. sell price ≥ latest buy price). Never write to ACOSYS production.
- ACOSYS auto-sync: cashier-PC agents (`agent/windows/`, PowerShell 2.0, read-only
  MySQL user, 7 tables only) upload gzip+base64 parts to `POST /api/sync/upload`
  with `SYNC_KEY` (upload-only, separate from the owner link). GitHub Actions
  (`.github/workflows/acosys-sync.yml`) runs `scripts/sync_from_inbox.py`, which
  verifies SHA-256, rejects dumps with tables outside the allowlist, loads them
  into MySQL 5.5, reuses `acosys_snapshot.py`/`acosys_to_d1.py`, and replaces
  only the uploaded branch. Never let data move backwards (older batches are
  marked superseded). The repo is public: Actions logs must not print data.
- Stay inside the Cloudflare Free plan: keep `/api` behind the rate limits and
  daily budgets in `worker/limits.ts`, keep `/api/data` as raw-text assembly
  with the memory cache (10 ms CPU limit), and never route static files through
  the Worker. Update the README limits table when budgets change.
- Real ACOSYS data (`simulated: false`) exists ONLY as a local snapshot outside
  the repo (`~/Ghazy/ACOSYS-Data/snapshot/acosys-snapshot.json`, made by
  `python3 -I scripts/acosys_snapshot.py` from the isolated Docker restore). The
  Vite dev server serves it at `/__acosys/snapshot.json` to localhost only;
  `loadDevSnapshot()` runs only when `import.meta.env.DEV`. Never commit,
  bundle, cache, or deploy real data, and never read tables `pengguna`,
  `wewenang`, `maswewenang`, `customer` or `PICTURE` columns. The UI label comes
  from `dataLabel()` in `src/lib/data-source.ts`; "today" for read views comes
  from `referenceDate(branch)`.
- ACOSYS stock can be negative (incomplete records): keep `stock` at 0, set
  `stockRaw`, and show "Perlu dicek" — never treat it as a buy signal.
- Toko Santri Nonongan is only a catalogue reference, not a branch. Never copy
  its stock or transactions into Gading/Palur.
- Catalogue prices are SELL prices. Purchase prices are synthetic; never present
  sell−buy differences as net profit.
- Stock = sum of incoming − outgoing movements and must never go negative.
- Keep Gading and Palur data separate.
- Simulated dates are relative to today, but note numbers (e.g. `GDG-KJ-012`)
  are stable, so on-device payments keep pointing at the right note. Never build
  IDs or random seeds from dates.
- Font sizes are in `rem` so they follow the phone/browser text-size setting
  (iOS Dynamic Type via `-apple-system-body`). Never add `font-size` in `px`;
  keep body text ≥ 1rem and small notes ≥ 0.875rem (the owner reads on a phone).
- Tanya & Catat answers are short intro lines + `cards` (title + label/value
  rows) + small `notes`. No long sentences packed with numbers.
- Tanya & Catat keeps this week's chat (week starts Monday 00:00 WIB) and the
  unsent draft: logged in → D1 `app_chat` via `GET/POST /api/chat` (one row per
  random device id + branch, overwritten; `src/lib/chat-store.ts`); visitors →
  localStorage (simulated data only); dev snapshot → memory only. Never put real
  answers in localStorage. Migration `0005_app_chat.sql` is applied manually.
- Tanya & Catat order: rules (on device) → cache → AI. Only when the rules
  return `understood: false` (cloud mode) does the app call `/api/ask`
  (`worker/ai.ts`, Workers AI). The AI only fills a form (intent, item,
  supplier, price, unit, period); `canonicalQuestion()` turns it into a rule
  query, so numbers always come from data. Send only chat text to the AI, never
  financial data, and keep it inside the `ai` daily budget. Clarifying
  questions use the owner's own words ("Lem yang mana?") and brand groups.
- Layout must fit every size: phone portrait (Home = one screen), phone
  landscape (Kitty left, menu right), tablet portrait (2×2 menu), desktop
  (3 cards in a row, full-width pink header).
- Keep the pink theme, the existing Hello Kitty asset (do not redraw it; only
  decorate around it), animations, one-screen home, and the Ganti Toko flow.
- Glossary: harga beli = HPP + ongkir. A new sell price below the latest buy
  price must be rejected.
- `public/sw.js` may cache only public static files (shell, `/assets/*`, icons,
  manifest). Never cache API, authenticated, or financial responses. The build
  stamps a unique suffix onto `VERSION` in `dist/sw.js` (see `vite.config.ts`),
  so every deploy is detected by installed apps, which then show a
  "Versi baru tersedia" bar (`UpdateBanner` in `TokoApp.tsx`).
