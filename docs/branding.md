# Dockhub — Brand Identity & Visual Guidelines

> **Companion Specification:** [`docs/design-system.md`](design-system.md) (`shadcn/ui` · `radix-nova` · Preset `b1JUJxmibD`)  
> **Master Assets:** [`docs/brand/`](brand/) · **Web/PWA Assets:** [`apps/web/public/`](../apps/web/public/) · **UI Component:** [`DockhubLogo.tsx`](../apps/web/src/components/patterns/DockhubLogo.tsx)

---

## 1. Brand Essence & Positioning

* **Name:** **Dockhub** (always Sentence-case `Dockhub` in prose and UI; lowercase `dockhub` exclusively in CLI commands, packages, domains, and file paths; never `DockHub`, `DOCKHUB`, or `Dock Hub`).
* **Primary Tagline:** *Self-Hosted Multi-Server Docker Control Plane*
* **Short Descriptor:** *Precision container orchestration for your own servers.*
* **Design Character:** *Precision Infrastructure* — calm, border-first, high-contrast neutral monochrome paired with calibrated Cobalt Blue accents. No noisy gradients, heavy drop shadows, or cartoonish server/whale illustrations.

---

## 2. Logo & Icon System ("Modular D-Bay")

### 2.1 Concept & Construction
Built on a strict `32 × 32` coordinate grid, the Dockhub mark constructs a clean geometric **D** from three modular container blocks separated by uniform negative-space channels:

1. **Control Spine (Left Pillar):** The solid vertical backbone representing the central Control Plane and private mesh hub.
2. **Active Workload Module (Top-Right, Cobalt Blue):** The primary active deployment / edge-routed container module.
3. **Cluster Worker Module (Bottom-Right, Monochrome):** Managed multi-node Docker workloads docked cleanly into the hub.

Because the internal channels preserve the full silhouette even in single-color print or terminal contexts, the mark remains unmistakable from **16 px browser favicons** up to **512 px app icons**.

### 2.2 Approved Variants
| Variant | Master File | Usage |
| :--- | :--- | :--- |
| **App Icon (Primary Tile)** | `docs/brand/dockhub-icon.svg`, `docs/brand/dockhub-icon-512.png` | Browser favicons, PWA / iOS / Android home screen icons, GitHub avatar, Sidebar & Login brand tile |
| **Standalone Mark (Light Surface)** | `docs/brand/dockhub-mark.svg` | Light editorial headers, documentation badges, transparent overlays on light backgrounds |
| **Standalone Mark (Dark Surface)** | `docs/brand/dockhub-mark-dark.svg` | Dark documentation headers, splash screens, transparent overlays on dark backgrounds |
| **Monochrome Mark** | `docs/brand/dockhub-mark-mono.svg` | Single-ink print, watermarks, low-contrast badges (`currentColor`) |
| **Horizontal Lockup (Light / Dark)** | `docs/brand/dockhub-logo-light.svg`, `docs/brand/dockhub-logo-dark.svg` | `README.md`, release notes, documentation portals, presentation decks |
| **Social / Open Graph Card** | `apps/web/public/og-image.svg` | Link unfurls (`1200 × 630`) |

### 2.3 Clear Space, Sizing & Misuse
* **Minimum Clear Space:** Maintain at least `0.25 ×` the icon width on all four sides around the tile or lockup.
* **Minimum Sizes:**
  * App Icon Tile: `16 px` digital (`favicon`), `24 px` UI compact, `32 px` standard sidebar, `40 px` auth/splash.
  * Horizontal Lockup: `24 px` icon height (`110 px` minimum lockup width).
* **Do Not:**
  * Do not rotate, skew, stretch, or rearrange the three modules.
  * Do not substitute the Cobalt Blue accent with arbitrary rainbow gradients or off-palette hues.
  * Do not outline the mark in neon glows or place the dark tile directly on `#09090b` without its subtle hairline border (`--brand-tile-border`).
  * Do not alter wordmark capitalization (`DockHub`) or replace `Figtree` with a decorative or serif typeface.

---

## 3. Color Palette

All colors map 1-to-1 to semantic CSS variables in [`apps/web/src/styles/tokens.css`](../apps/web/src/styles/tokens.css):

| Role | Token | Light Mode | Dark Mode | Usage |
| :--- | :--- | :--- | :--- | :--- |
| **Obsidian Tile** | `--brand-tile` | `oklch(0.141 0.005 285.823)` (`#09090B`) | `oklch(0.21 0.006 285.885)` (`#18181B`) | App icon tile background |
| **Tile Foreground** | `--brand-tile-foreground` | `oklch(0.985 0 0)` (`#FAFAFA`) | `oklch(0.985 0 0)` (`#FAFAFA`) | Control spine & cluster module |
| **Primary Interactive** | `--primary` / `--sidebar-primary` | `oklch(0.546 0.245 262.881)` | `oklch(0.546 0.245 262.881)` | Primary buttons, `Switch`, `Checkbox`, `Slider`, `Progress` (WCAG AA 5.03:1 w/ `#FAFAFA`) |
| **Dockhub Cobalt Accent** | `--accent-brand` / `--ring` | `oklch(0.546 0.245 262.881)` | `oklch(0.623 0.214 259.815)` | Links, active nav/tab indicator, focus rings, active module in icon |
| **Cobalt Soft Surface** | `--accent-brand-soft` | `oklch(0.546 0.245 262.881 / 10%)` | `oklch(0.623 0.214 259.815 / 15%)` | Active sidebar route, selected presets, text selection |
| **Status Healthy** | `--status-success` | `#059669` | `#34D399` | Operational online / SSL active |
| **Status Warning** | `--status-warning` | `#D97706` | `#FBBF24` | Deploying / pending |
| **Status Destructive** | `--status-destructive` | `#E11D48` | `#FB7185` | Failed / offline / error |
| **Neutral Zinc** | `--muted-foreground` | `oklch(0.552 0.016 285.938)` | `oklch(0.705 0.015 286.067)` | Secondary text & metadata |

---

## 4. Typography

| Role | Font Family | Weight & Tracking | Usage |
| :--- | :--- | :--- | :--- |
| **Wordmark & Headings** | `Figtree Variable` (`--font-heading`) | `600`–`700`, `-0.025em` to `-0.03em` | Brand wordmark (`Dockhub`), page titles, card titles, dialogs |
| **Interface Body** | `Inter Variable` (`--font-sans`) | `400`–`600`, normal | Navigation, body text, forms, tables, tooltips |
| **Technical & Telemetry** | `JetBrains Mono` (`--font-mono`) | `400`–`600`, `tabular-nums` | CLI commands, domains, IPs, container IDs, commit SHAs, live metrics |

---

## 5. Voice & Copy Principles

Aligned with [`docs/design-system.md`](design-system.md) Section 5.1:
* **Calm & Direct:** Prefer clear operational nouns and action verbs (*Deploy Release*, *Add Server*, *Verify DNS*).
* **Human-Friendly:** Never expose internal database tables, backend framework names, or low-level RPC identifiers in user-facing copy (except diagnostic details in `Settings → About`).
* **Bilingual Parity:** All UI copy supports English (`en`, default) and Indonesian (`id`).

---

## 6. Asset & Component Inventory

### Web / PWA Public Assets (`apps/web/public/`)
* `favicon.svg` — Primary crisp vector favicon
* `favicon.ico` — Multi-frame legacy fallback (`16×16` + `32×32`)
* `favicon-16x16.png` & `favicon-32x32.png` — Standard raster favicons
* `apple-touch-icon.png` — `180×180` full-bleed iOS home screen icon
* `icon-192.png` & `icon-512.png` — PWA icons (`purpose: "any"`)
* `icon-maskable-512.png` — `512×512` Android adaptive safe-zone icon (`purpose: "maskable"`)
* `site.webmanifest` — Web App Manifest wired in `apps/web/index.html`
* `og-image.svg` — `1200×630` Open Graph preview card

### React Pattern Component (`apps/web/src/components/patterns/DockhubLogo.tsx`)
* `<DockhubMark size="xs|sm|md|lg|xl" variant="tile|glyph|monochrome" />` — Mounted in `AppShell` sidebar header, `LoginPage`, `AboutTab`, and app loading screen.
* `<DockhubLogo size="..." variant="..." subtitle="..." />` — Full horizontal brand lockup using `Figtree Variable` headings and semantic tokens.
