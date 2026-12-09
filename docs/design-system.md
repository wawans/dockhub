# Dockhub — UI Design System Specification

> **Self-Contained Contract:** Every rule in this document is explicit and measurable. Do not rely on external websites or subjective aesthetics. All frontend code in `apps/web/` MUST strictly adhere to this specification to prevent UI drift across sessions, models, and contributors.

---

## 1. Visual Philosophy & Surface Hierarchy
* **Style:** *Precision Infrastructure UI* — neutral monochrome foundation, crisp contrast, high information density without visual clutter.
* **Border-First Elevation:** Separate panels and controls using thin `1px solid` borders (`border border-border`) and subtle surface luminance shifts rather than heavy drop shadows or decorative gradients. Limit `shadow-sm` strictly to floating layers (`Popover`, `DropdownMenu`, `Dialog`, `Toast`).
* **3-Tier Surface Model:**
  1. `bg-background` — primary page canvas.
  2. `bg-card` — content panels, metric cards, tables, forms, sidebar.
  3. `bg-muted` — secondary chrome (table headers, tab rails, passive chips, code containers, subtle hover states).

---

## 2. Semantic Color Tokens (`Light`, `Dark`, `System`)

### 2.1 Strict Token Rule
* **FORBIDDEN inside `apps/web/src/features/`:** Hardcoded hex colors (`#111111`), raw RGB/HSL values, or non-semantic Tailwind palette classes (`bg-white`, `bg-gray-900`, `text-black`, `border-slate-200`).
* **REQUIRED:** Semantic CSS variable tokens defined once in `apps/web/src/styles/tokens.css`.

### 2.2 Core Surface & Text Tokens
| CSS Variable | Tailwind Class | Light Mode | Dark Mode | Usage |
| :--- | :--- | :--- | :--- | :--- |
| `--background` | `bg-background` | `#FAFAFA` (zinc-50) | `#09090B` (zinc-950) | Page canvas |
| `--card` | `bg-card` | `#FFFFFF` | `#111113` | Cards, tables, sidebar, forms |
| `--muted` | `bg-muted` | `#F4F4F5` (zinc-100) | `#18181B` (zinc-900) | Sub-surfaces, table header, inactive tabs |
| `--border` | `border-border` | `#E4E4E7` (zinc-200) | `#27272A` (zinc-800) | All `1px` dividers & panel borders |
| `--foreground` | `text-foreground` | `#09090B` (zinc-950) | `#FAFAFA` (zinc-50) | Primary text |
| `--muted-foreground` | `text-muted-foreground` | `#71717A` (zinc-500) | `#A1A1AA` (zinc-400) | Labels, metadata, timestamps, hints |
| `--primary` | `bg-primary` | `#18181B` (zinc-900) | `#FAFAFA` (zinc-50) | Primary high-contrast CTA buttons |
| `--primary-foreground` | `text-primary-foreground` | `#FAFAFA` | `#09090B` | Text on primary CTA buttons |
| `--accent-brand` | `text-brand` / `ring-brand` | `#2563EB` (blue-600) | `#3B82F6` (blue-500) | Active nav indicator, links, focus ring |

### 2.3 Semantic Status Tokens (Centralized in `StatusBadge`)
| Status Group | States | Light Text / Dark Text | Background Tint | Border Tint |
| :--- | :--- | :--- | :--- | :--- |
| **Success** | `running`, `healthy`, `online`, `ssl_active`, `completed` | `emerald-600` / `emerald-400` | `emerald-500/10` | `emerald-500/20` |
| **Warning** | `deploying`, `building`, `restarting`, `pending`, `degraded` | `amber-600` / `amber-400` | `amber-500/10` | `amber-500/20` |
| **Destructive** | `failed`, `offline`, `unhealthy`, `oom_killed`, `error` | `rose-600` / `rose-400` | `rose-500/10` | `rose-500/20` |
| **Neutral** | `stopped`, `paused`, `unused`, `maintenance`, `draining` | `zinc-600` / `zinc-400` | `zinc-500/10` | `zinc-500/20` |

### 2.4 Theme Switching & Third-Party Sync
* Supported modes: `light`, `dark`, `system` (persisted in `localStorage` + synced to `users.theme_preference`).
* Include an inline pre-hydration script in `index.html` to apply `.dark` before first paint (**zero flash of unstyled content / no-FOUC**).
* The `useTheme()` hook exposes synchronized themes for:
  * **Monaco Editor:** `vs` (light) / `vs-dark` (dark)
  * **xterm.js Terminal:** calibrated high-contrast light & dark ANSI palettes
  * **React Flow Canvas:** dot grid, node card border, and edge stroke variables
  * **Recharts:** axis tick, grid line, and tooltip surface tokens

---

## 3. Typography, Spacing & Radius

### 3.1 Font Families
* **UI Sans:** `Inter`, fallback `system-ui, -apple-system, sans-serif` (`font-sans`).
* **Technical Mono:** `JetBrains Mono`, fallback `ui-monospace, SFMono-Regular, monospace` (`font-mono`).
  * **Mandatory `font-mono` usage:** IP addresses, hostnames/domains, container IDs, image tags/digests, commit SHAs, ports, cron expressions, file paths, logs, and terminal output.
  * **Mandatory `font-mono tabular-nums` usage:** All live numeric values (CPU %, RAM MB/GB, disk usage, network throughput, durations, table numeric columns) to prevent horizontal jitter during live updates.

### 3.2 Type Scale
* **Page Title:** `text-xl sm:text-2xl font-semibold tracking-tight`
* **Section Heading:** `text-base font-medium tracking-tight`
* **Card / Panel Title:** `text-sm font-medium`
* **Body & Table Cell:** `text-sm leading-relaxed`
* **Caption / Helper / Timestamp:** `text-xs text-muted-foreground`

### 3.3 Spacing & Border Radius
* **Standard Page Container:** `mx-auto w-full max-w-7xl px-4 py-4 sm:px-6 sm:py-6 lg:px-8 space-y-6`
  * Full-bleed exceptions (`max-w-none`): Visual Infrastructure Canvas, Compose YAML Editor split view, and Fullscreen Terminal/Logs.
* **Cards & Panels:** `rounded-lg border border-border bg-card p-4 sm:p-5`
* **Buttons, Inputs & Badges:** `rounded-md`; standard desktop height `h-9`, mobile primary tap targets `min-h-10` (≥ 40–44px effective touch area).
* **Grid Gaps:** `gap-4 sm:gap-5 xl:gap-6`

---

## 4. Responsive Layout Rules (Mobile-First Tailwind Breakpoints)

All layouts MUST be written **mobile-first** using standard Tailwind CSS breakpoints. Arbitrary pixel media queries are forbidden.

| Tailwind Breakpoint | Target Viewport | Mandatory Layout Behavior |
| :--- | :--- | :--- |
| **Base** (`< 640px`) | Mobile | Sidebar collapsed into Slide-over Drawer (opened from Topbar menu button). `PageHeader` stacks vertically (`flex-col gap-3`) with full-width primary CTA (`w-full`). Metric grids `grid-cols-1`. Forms `grid-cols-1`. Data lists render as **Compact Cards** (`block md:hidden`). Visual Canvas defaults to **List View** (with button to toggle Canvas). Web Terminal renders mobile helper key bar (`Ctrl`, `Tab`, `Esc`, `↑`, `↓`, `Clear`) with `md:hidden`. |
| **`sm:`** (`≥ 640px`) | Large Mobile / Landscape | `PageHeader` aligns horizontally (`sm:flex-row sm:items-center sm:justify-between`) with `sm:w-auto` buttons. Metric grids `sm:grid-cols-2`. Short form inputs use `sm:grid-cols-2`. |
| **`md:`** (`≥ 768px`) | Tablet | Full **DataTable** activates (`hidden md:block`). Horizontal detail tabs display in full. Visual Infrastructure Canvas activates as the default view. Mobile terminal helper bar hides (`md:hidden`). |
| **`lg:`** (`≥ 1024px`) | Laptop / Desktop | **Persistent Left Sidebar** activates (`hidden lg:flex`, `w-60` expanded / `w-16` icon-collapsed). Metric grids `lg:grid-cols-4`. Detail pages use 2-column layout (`lg:grid-cols-3`: primary `lg:col-span-2`, sidebar metadata/actions `lg:col-span-1`). |
| **`xl:`** (`≥ 1280px`) & **`2xl:`** (`≥ 1536px`) | Wide Desktop | Side-by-side split views (`xl:grid-cols-2`) for Compose Editor + Live Logs/Route Preview. Secondary table columns appear (`hidden xl:table-cell`, e.g., Image Digest, Created At). Generous spacing (`xl:gap-6`). |

---

## 5. Internationalization (`i18n`)
* Library: `react-i18next` with namespace files in `apps/web/src/locales/en/` and `apps/web/src/locales/id/`.
* Default language: **English (`en`)**; user can switch to **Bahasa Indonesia (`id`)** from Topbar / Profile Settings (persisted to `localStorage` + `users.locale_preference`).
* Never hardcode user-facing copy in components—always use translation keys (`t('nodes.actions.addServer')`).

---

## 6. Mandatory Pattern Components (`apps/web/src/components/patterns/`)
Feature folders (`apps/web/src/features/*`) MUST compose pages using these shared primitives instead of re-implementing local variants:
1. **`AppShell`**: Persistent `lg:flex` collapsible sidebar, mobile slide-over drawer, topbar breadcrumbs, theme toggle (`Light/Dark/System`), locale toggle (`EN/ID`), and Command Palette (`Ctrl/Cmd + K`).
2. **`PageHeader`**: Breadcrumb, page title, optional subtitle, and right-aligned action slot (`flex-col sm:flex-row`).
3. **`ResponsiveDataTable`**: Single abstraction rendering a card list on `base`/`sm:` and a dense sortable table on `md:`+.
4. **`StatusBadge`**: Canonical badge with status dot + semantic color mapping.
5. **`MetricCard`**: Label, live `font-mono tabular-nums` value, progress bar or mini sparkline, and optional warning threshold state.
6. **`EmptyState`**, **`ErrorState`** (with Retry action), and **`SkeletonList`**.
7. **`SecretField`**: Masked input with reveal toggle and one-click copy feedback.
8. **`ConfirmDestructiveDialog`**: Requires explicit *type-to-confirm* input (e.g., node/volume/database name) for destructive operations.
9. **`ProviderPresetPicker`**: Standardized preset selector cards used for both **SMTP Presets (6)** (`Custom`, `Gmail`, `Resend`, `Mailgun`, `Postmark`, `Brevo`) and **S3 Presets (6)** (`Custom S3`, `AWS S3`, `Backblaze B2`, `Cloudflare R2`, `Oracle Cloud`, `MinIO`).

---

## 7. Golden Reference Feature & UI Definition of Done (DoD)
* **`apps/web/src/features/nodes/`** (built in Milestone 2) is the **Golden Reference Feature**. Every subsequent CRUD/detail page must follow its exact layout rhythm, spacing, state handling, and component composition.
* **UI DoD Checklist (verify on every frontend task):**
  * [ ] Zero hardcoded color hexes or non-semantic Tailwind color classes in `src/features/`.
  * [ ] Verified cleanly in both **Light** and **Dark** themes (including Monaco, xterm.js, React Flow, Recharts).
  * [ ] Verified responsive across Tailwind breakpoints (`base` 375px mobile through `xl:` 1440px desktop) with zero broken horizontal overflow.
  * [ ] Handles all 4 UI states: **Loading (Skeleton)**, **Empty**, **Error (+ Retry)**, and **Populated Data**.
  * [ ] All user-facing strings wired through `i18n` (`en` and `id`).
  * [ ] Destructive actions guarded by `ConfirmDestructiveDialog` + Toast notification feedback.
  * [ ] Technical identifiers use `font-mono`; live numbers use `font-mono tabular-nums`.
