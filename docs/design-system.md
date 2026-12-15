# Dockhub — UI Design System Specification (`shadcn/ui` · Preset `b1JUJxmibD`)

> **Canonical Reference:** **`shadcn/ui` (`radix-nova`, Preset `b1JUJxmibD`)** configured in [`apps/web/components.json`](../apps/web/components.json) and styled in [`apps/web/src/styles/tokens.css`](../apps/web/src/styles/tokens.css).  
> **Brand Identity:** See [`docs/branding.md`](branding.md) for the official Dockhub "Modular D-Bay" icon mark, lockups, favicons/PWA icons, and `<DockhubMark />` / `<DockhubLogo />` usage.  
> **Agent Skill:** Always consult `.agents/skills/shadcn/SKILL.md` and run `npx shadcn@latest info --json` / `npx shadcn@latest docs <component>` when adding or composing UI. All frontend code in `apps/web/` MUST strictly adhere to this specification to prevent UI drift across sessions, models, and contributors.

---

## 1. Visual Philosophy & Preset Specification (`b1JUJxmibD`)

* **Style:** *Precision Infrastructure UI* built on `shadcn/ui` **`radix-nova`** — compact high-density layout rhythm, crisp neutral monochrome zinc foundation, blue operational chart/brand accents, subtle translucent floating menus, and clear visual hierarchy.
* **Locked `shadcn/ui` Preset (`b1JUJxmibD`):**
  | Setting | Value |
  | :--- | :--- |
  | **Preset Code** | `b1JUJxmibD` (`https://ui.shadcn.com/create?preset=b1JUJxmibD`) |
  | **Style / Base** | `radix-nova` (`radix-ui` unified package, `asChild` composition) |
  | **Base Color & Theme** | `zinc` (OKLCH semantic CSS variables, Light & Dark) |
  | **Chart Color** | `blue` (`--chart-1` through `--chart-5`) |
  | **Icon Library** | `lucide` (`lucide-react`) |
  | **Body Font (`--font-sans`)** | `Inter Variable` (`@fontsource-variable/inter`) |
  | **Heading Font (`--font-heading`)** | `Figtree Variable` (`@fontsource-variable/figtree`) |
  | **Technical Mono (`--font-mono`)** | `JetBrains Mono` |
  | **Radius Scale** | `small` (`--radius: 0.45rem`) |
  | **Menu Chrome** | `menuColor: default` (theme-aware `bg-popover`), `menuAccent: subtle` |
  | **CSS Engine** | Tailwind CSS v4 (`@tailwindcss/vite`), `tw-animate-css`, `shadcn/tailwind.css` |
* **Border-First Surface Elevation:** Separate panels and controls with crisp `1px` borders (`border-border`, `ring-1 ring-foreground/10` on `Card`) and subtle OKLCH surface shifts rather than decorative gradients or heavy shadows. Floating layers (`Popover`, `DropdownMenu`, `Dialog`, `AlertDialog`, `Sheet`, `CommandDialog`, `Sonner`) own their own elevation and `z-index` (never hardcode manual `z-index` overrides on shadcn overlays).

---

## 2. Semantic Color Tokens (`Light`, `Dark`, `System`)

### 2.1 Strict Token Discipline
* **FORBIDDEN inside `apps/web/src/features/`:** Hardcoded hex colors (`#111111`), raw RGB/HSL/OKLCH literals, manual `dark:` color overrides, or non-semantic Tailwind palette classes (`bg-white`, `bg-gray-900`, `text-black`, `bg-blue-500`, `border-slate-200`).
* **REQUIRED:** Semantic `shadcn/ui` CSS variables defined once in `apps/web/src/styles/tokens.css` and exposed via `@theme inline`.

### 2.2 Core `shadcn/ui` OKLCH Tokens (Preset `b1JUJxmibD` — `zinc` + `blue`)
| CSS Variable | Tailwind Class | Light Mode (`:root`) | Dark Mode (`.dark`) | Usage |
| :--- | :--- | :--- | :--- | :--- |
| `--background` | `bg-background` | `oklch(1 0 0)` | `oklch(0.141 0.005 285.823)` | Primary page canvas |
| `--foreground` | `text-foreground` | `oklch(0.141 0.005 285.823)` | `oklch(0.985 0 0)` | Primary text |
| `--card` / `--card-foreground` | `bg-card` / `text-card-foreground` | `oklch(1 0 0)` / `0.141` | `oklch(0.21 0.006 285.885)` / `0.985` | Cards, panels, tables |
| `--popover` / `--popover-foreground` | `bg-popover` / `text-popover-foreground` | `oklch(1 0 0)` / `0.141` | `oklch(0.21 0.006 285.885)` / `0.985` | Dialogs, menus, popovers, Sonner |
| `--primary` / `--primary-foreground` | `bg-primary` / `text-primary-foreground` | `oklch(0.546 0.245 262.881)` / `0.985` | `oklch(0.546 0.245 262.881)` / `0.985` | Dockhub Cobalt primary CTA, `Switch`, `Checkbox`, `Radio`, `Progress`, `Slider` (WCAG AA 5.03:1) |
| `--secondary` / `--secondary-foreground` | `bg-secondary` / `text-secondary-foreground` | `oklch(0.967 0.001 286.375)` / `0.21` | `oklch(0.274 0.006 286.033)` / `0.985` | Secondary buttons & subtle badges |
| `--muted` / `--muted-foreground` | `bg-muted` / `text-muted-foreground` | `oklch(0.967 0.001 286.375)` / `0.552` | `oklch(0.274 0.006 286.033)` / `0.705` | Sub-surfaces, table headers, hints, metadata |
| `--accent` / `--accent-foreground` | `bg-accent` / `text-accent-foreground` | `oklch(0.967 0.001 286.375)` / `0.21` | `oklch(0.274 0.006 286.033)` / `0.985` | Interactive hover/selected menu items |
| `--destructive` | `text-destructive` / `bg-destructive/10` | `oklch(0.577 0.245 27.325)` | `oklch(0.704 0.191 22.216)` | Destructive actions & validation errors |
| `--border` / `--input` / `--ring` | `border-border` / `border-input` / `ring-ring` | `0.92` / `0.92` / `oklch(0.546 0.245 262.881)` | `oklch(1 0 0 / 10%)` / `15%` / `oklch(0.623 0.214 259.815)` | Borders, form inputs, Cobalt focus rings |
| `--sidebar*` | `bg-sidebar`, `bg-sidebar-accent`, `border-sidebar-border` | `oklch(0.985 0 0)` (`--sidebar-primary`: Cobalt) | `oklch(0.21 0.006 285.885)` (`--sidebar-primary`: Cobalt) | Official `shadcn/ui` Sidebar chrome (active route uses `bg-brand-soft` + `text-brand`) |
| `--chart-1` .. `--chart-5` | `var(--chart-1)` .. `var(--chart-5)` | Blue OKLCH ramp (`0.809` → `0.424`) | Same calibrated blue ramp | Recharts / `ChartContainer` series |

### 2.3 Dockhub Operational Semantic Extensions (`tokens.css`)
Defined alongside shadcn tokens in `apps/web/src/styles/tokens.css` for infrastructure observability:
* **Brand Accent & Tile:** `--accent-brand` (`text-brand`, `border-brand`, `bg-brand-soft`), unified with `--primary` (`oklch(0.546 0.245 262.881)` light/button, `oklch(0.623 0.214 259.815)` dark link/icon/focus) and `--brand-tile*` for active infrastructure highlights, active navigation/tab indicators, focus rings, and `<DockhubMark />`.
* **Status Tokens (Centralized in `StatusBadge`):**
  * **Success (`--status-success*`):** `running`, `healthy`, `online`, `ssl_active`, `verified`, `completed`, `active`
  * **Warning (`--status-warning*`):** `deploying`, `building`, `restarting`, `pending`, `degraded`, `unmanaged`
  * **Destructive (`--status-destructive*`):** `failed`, `offline`, `unhealthy`, `oom_killed`, `error`
  * **Neutral (`--status-neutral*`):** `stopped`, `paused`, `unused`, `maintenance`, `draining`
* **Specialized Tooling Tokens:** `--canvas-dot` (React Flow grid), `--terminal-bg` & `--terminal-fg` (xterm.js PTY).

### 2.4 Theme Switching & Third-Party Sync
* Supported modes: `light`, `dark`, `system` (persisted in `localStorage` + synced to `users.theme_preference`).
* Inline pre-hydration script in `apps/web/index.html` applies `.dark` before first paint (**zero FOUC**).
* `useTheme()` (`@/lib/theme`) synchronizes:
  * **Sonner (`<Toaster />`):** reads `mode` directly from `useTheme()`
  * **Monaco Editor:** `vs` (light) / `vs-dark` (dark)
  * **xterm.js Terminal:** calibrated high-contrast light & dark ANSI palettes
  * **React Flow Canvas:** CSS variable borders, cards, and `--canvas-dot` background
  * **Recharts / shadcn `Chart`:** `--chart-1..5`, `--border`, and `--popover` tooltip tokens

---

## 3. Typography, Spacing & Composition Rules

### 3.1 Font Families
* **Headings (`font-heading`):** `Figtree Variable` — applied automatically on `CardTitle`, `PageHeader` `<h1>`, `DialogTitle`, `EmptyTitle`, and section headings.
* **UI Body (`font-sans`):** `Inter Variable` — default body, navigation, form controls, and table cells.
* **Technical Mono (`font-mono`):** `JetBrains Mono` — **mandatory** for IPs, hostnames/domains, container IDs, image tags/digests, commit SHAs, ports, cron expressions, file paths, logs, and terminal output.
  * **Mandatory `font-mono tabular-nums`:** All live numeric values (CPU %, RAM MB/GB, disk usage, network throughput, counts, durations) to prevent horizontal jitter.

### 3.2 `shadcn/ui` Styling & Composition Rules (Enforced)
1. **Spacing:** Prefer `flex flex-col gap-*` or `grid gap-*` over `space-y-*` / `space-x-*`.
2. **Equal Dimensions:** Use `size-*` (`size-4`, `size-8`, `size-10`) instead of `w-* h-*`.
3. **Truncation:** Use `truncate` shorthand instead of `overflow-hidden text-ellipsis whitespace-nowrap`.
4. **Conditional Classes:** Always use `cn()` from `@/lib/utils`.
5. **Forms:** Prefer `FieldGroup` + `Field` + `FieldLabel` + `FieldDescription` (with `data-invalid` / `aria-invalid` for validation) and `FieldSet` + `FieldLegend` for grouped checkboxes/radios.
6. **Buttons & Icons:** Use built-in `Button` variants (`default`, `outline`, `secondary`, `ghost`, `destructive`, `link`) and sizes (`xs`, `sm`, `default`, `lg`, `icon`, `icon-xs`, `icon-sm`, `icon-lg`). Put `data-icon="inline-start"` or `data-icon="inline-end"` on button icons (avoid manual `h-4 w-4` sizing on icons inside shadcn controls). For loading buttons, compose `<Spinner data-icon="inline-start" />` + `disabled`.
7. **Radix Composition (`asChild`):** Use `asChild` on Radix triggers (`DropdownMenuTrigger`, `DialogTrigger`, `TooltipTrigger`, `BreadcrumbLink`). Always nest items inside their group (`DropdownMenuItem` → `DropdownMenuGroup`, `SelectItem` → `SelectGroup`, `CommandItem` → `CommandGroup`).
8. **Use Primitives Instead of Custom Markup:** Use `Card` (`CardHeader`/`CardTitle`/`CardDescription`/`CardAction`/`CardContent`/`CardFooter`), `Separator`, `Skeleton`, `Badge`, `Alert`, `Empty`, `Avatar` (always with `AvatarFallback`), and `toast()` from `sonner`.

### 3.3 Spacing & Border Radius
* **Radius Scale (`--radius: 0.45rem`):** Managed automatically via `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-xl`.
* **Standard Page Container:** `mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-4 sm:px-6 sm:py-6 lg:px-8`
  * Full-bleed exceptions (`max-w-none`): Visual Infrastructure Canvas, Compose YAML Editor split views, and Fullscreen Terminal/Logs.
* **Grid Gaps:** `gap-4 sm:gap-5 xl:gap-6`.

---

## 4. Responsive Layout Rules (Mobile-First Tailwind Breakpoints)

All layouts MUST be written **mobile-first** using standard Tailwind CSS breakpoints. Arbitrary pixel media queries are forbidden.

| Tailwind Breakpoint | Target Viewport | Mandatory Layout Behavior |
| :--- | :--- | :--- |
| **Base** (`< 640px`) | Mobile | `shadcn/ui` `Sidebar` renders inside mobile `Sheet` drawer opened via `SidebarTrigger` in Topbar. `PageHeader` stacks vertically (`flex-col gap-3`). Metric grids `grid-cols-1`. Forms `grid-cols-1`. Data lists render as **Compact Cards** (`md:hidden`). Visual Canvas defaults to **List View**. Web Terminal renders mobile helper key bar (`md:hidden`). |
| **`sm:`** (`≥ 640px`) | Large Mobile / Landscape | `PageHeader` aligns horizontally (`sm:flex-row sm:items-center sm:justify-between`). Metric grids `sm:grid-cols-2`. Short form fields use `sm:grid-cols-2`. |
| **`md:`** (`≥ 768px`) | Tablet | Full `shadcn/ui` `Table` activates (`hidden md:block`). Persistent collapsible `Sidebar` (`collapsible="icon"`) activates with `SidebarRail` & `Ctrl/Cmd + B`. Visual Infrastructure Canvas activates by default. Mobile terminal helper bar hides (`md:hidden`). |
| **`lg:`** (`≥ 1024px`) | Laptop / Desktop | Metric grids `lg:grid-cols-4`. Detail pages use 2-column layout (`lg:grid-cols-3`: primary `lg:col-span-2`, metadata/actions `lg:col-span-1`). |
| **`xl:`** (`≥ 1280px`) & **`2xl:`** (`≥ 1536px`) | Wide Desktop | Side-by-side split views (`xl:grid-cols-2`) for Compose Editor + Logs/Routes. Secondary table columns appear (`hidden xl:table-cell`). |

---

## 5. Internationalization (`i18n`) & Human-Friendly UI Copy
* Library: `react-i18next` with namespace files in `apps/web/src/locales/en/` and `apps/web/src/locales/id/`.
* Default language: **English (`en`)**; extensible language `DropdownMenu` in Topbar (`SUPPORTED_LOCALES`: `en`, `id`, persisted in `localStorage` + `users.locale_preference`).
* Never hardcode user-facing copy in components—always use translation keys.

### 5.1 UI Copy & Tone Rules (Human-Friendly Product Language)
Keep all technical architecture specifications detailed inside `docs/`, **never** inside user-facing UI labels, descriptions, tooltips, or toasts (sole diagnostic exception: **`Settings → About`**):
* **Never expose DB schema or storage details:** Avoid table/column names and storage types (`workspace_roles`, `traefik_routes.middlewares`, `notification_channels`, `jsonb`, `partitioned PostgreSQL metrics tables`).
* **Never expose backend framework internals:** Avoid `Laravel Policies`, `Sanctum HttpOnly`, `Control Plane Horizon`, `src/api adapter`.
* **Never expose low-level daemon/Docker/protocol APIs:** Avoid `dockhub-hub`, `gRPC ExecTerminal`, `ContainerUpdate`, `NetworkConnect`, `Docker cgroups`, `1-Hop`/`2-Hop`, `XFS pquota`, `AES-256-GCM`, `ListDatabases RPC`.
* **Keep genuine DevOps domain terms users actively configure:** `Docker`, `Compose`, `SSL`, `S3`, `SMTP`, `SSH`, `OIDC`, `Cron`, `CPU`, `RAM`, `Subnet`, `Cloudflare`, `Tailscale`, `Headscale`, `WireGuard`, `Traefik`, `Zot`.
* Enforced automatically by `apps/web/src/api/no-mock-leak.test.ts`.

---

## 6. Two-Layer Component Architecture (`apps/web/src/components/`)

### Layer 1 — Pure Official `shadcn/ui` Primitives (`src/components/ui/*`)
Managed exclusively via `npx shadcn@latest add <component>` (`radix-nova`, preset `b1JUJxmibD`). Keep files clean and unmodified (except Vite `useTheme` hook in `sonner.tsx`) so `shadcn add --diff` stays painless.

**Installed Core Catalog (51 Primitives):**
* **Actions:** `button`, `button-group`, `toggle`, `toggle-group`
* **Forms & Controls:** `input`, `input-group`, `input-otp`, `textarea`, `label`, `field`, `checkbox`, `radio-group`, `switch`, `select`, `native-select`, `combobox`, `slider`
* **Layout & Surfaces:** `card`, `separator`, `scroll-area`, `resizable`, `aspect-ratio`, `collapsible`, `accordion`, `tabs`, `sidebar`, `item`, `empty`
* **Overlays & Navigation:** `dialog`, `alert-dialog`, `sheet`, `drawer`, `popover`, `dropdown-menu`, `context-menu`, `hover-card`, `tooltip`, `command`, `breadcrumb`, `pagination`, `navigation-menu`
* **Data & Feedback:** `table`, `badge`, `avatar`, `progress`, `skeleton`, `spinner`, `alert`, `sonner`, `kbd`, `chart`

### Layer 2 — Mandatory Dockhub Pattern Composites (`src/components/patterns/*`)
Feature folders (`apps/web/src/features/*`) compose pages from Layer 1 primitives and these shared Dockhub domain composites:
1. **`AppShell`**: Official `shadcn/ui` `SidebarProvider` + `Sidebar` (`collapsible="icon"`, `SidebarRail`, mobile `Sheet`) + `SidebarInset` + Topbar (`SidebarTrigger`, `Separator`, `Breadcrumb`, `CommandDialog` `⌘K` with `Kbd`, Update button, Language `DropdownMenu`, Theme `DropdownMenu`) + `SidebarFooter` Active User `DropdownMenu` with `Avatar` & Workspace Switcher.
2. **`PageHeader`**: `Breadcrumb`, `font-heading` title, optional subtitle, and responsive action slot.
3. **`ResponsiveDataTable`**: Composes `Card` + `Table` (`md:`+) and compact mobile cards (`md:hidden`), with built-in column sorting, mobile sort selector, and automatic client/server `Pagination` (`10/25/50/100` rows per page, `Showing X–Y of Z`, auto-reset on filter shrink).
4. **`StatusBadge`**: Composes `Badge` with canonical operational status dot + semantic color mapping.
5. **`MetricCard`**: Composes `Card` (`size="sm"`) + `font-mono tabular-nums` live value + optional usage bar.
6. **`ModalDialog`**: Composes `Dialog` (`DialogContent`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter`) with scrollable body ergonomics.
7. **`NavTabs`**: Composes `Tabs` (`TabsList variant="line"`, `TabsTrigger`) + `Badge` counters.
8. **`States` (`EmptyState`, `ErrorState`, `SkeletonList`)**: Composes `Empty`, `Alert`, `Skeleton`, `Card`, `Button`.
9. **`SecretField`**: Composes `Label`, read-only `Input`, reveal/hide & copy `Button`s.
10. **`ConfirmDestructiveDialog`**: Composes `AlertDialog` + `AlertDialogMedia` + `Field` + type-to-confirm `Input` + destructive `Button`.
11. **`ProviderPresetPicker`**: Standardized preset selector cards for **6 SMTP Presets** (`Custom`, `Gmail`, `Resend`, `Mailgun`, `Postmark`, `Brevo`) and **6 S3 Presets** (`Custom S3`, `AWS S3`, `Backblaze B2`, `Cloudflare R2`, `Oracle Cloud`, `MinIO`) — zero promotional badges.
12. **`SudoMode` (`SudoProvider` / `useSudoMode`)**: App-wide 15-minute re-authentication gate (`Modal` supporting Password or 6-digit 2FA via `InputOTP`), keeping the Topbar clutter-free with live countdown and `Lock Now` inside **`Settings → Security`**.
13. **`useToast`**: Thin adapter over official `sonner` (`<Toaster />` mounted in `App.tsx`).
14. **`DockhubLogo` (`DockhubMark` / `DockhubLogo`)**: Official Dockhub "Modular D-Bay" SVG brand mark and Figtree wordmark lockup built strictly on semantic `--brand-tile*` and `--accent-brand` tokens (`docs/branding.md`).

---

## 7. Locked Information Architecture (5-Group Menu Tree)
Sidebar navigation (`MENU_TREE` in `AppShell.tsx`) stays organized into **5 `SidebarGroup` blocks (15 top-level routes)**:
1. **Overview:** `Dashboard`
2. **Workloads:** `Projects` (3-level nested workspace: All Projects → Project Workspace 5 tabs [`Overview`, `Applications`, `Domains`, `Deployments`, `Settings`] w/ Breadcrumb Environment Dropdown + dedicated `New Application` 4-tab page → Application Detail 10 sections w/ Single Vertical Sidebar & nested submenus under `Containers` [`Container`, `Volumes`, `Logs`] and `Monitoring` [`Metrics`, `Health & Uptime`, `Alerts`, `Events & Activity`]), `Deployments`, `Templates` (`soon`)
3. **Infrastructure:** `Nodes`, `Containers`, `Volumes`, `Networks`, `Images`, `Domains`, `Registries`
4. **Operations:** `Backups`, `Scheduler`, `Monitoring`
5. **Settings:** `Settings` (`About`, `Security`, `Resource Plans`, `Git`, `SMTP`, `SSO/OIDC`, `Users`, `Roles`)

Sidebar Footer hosts the **Active User `DropdownMenu`** (Workspace Switcher, Profile & API Tokens `/profile`, Sign Out). Topbar hosts `SidebarTrigger`, `Breadcrumb`, `CommandDialog` (`⌘K`), Update pill, extensible Language `DropdownMenu`, and Theme `DropdownMenu` (`Light`/`Dark`/`System`).

---

## 8. Golden Reference Feature & UI Definition of Done (DoD)
* **`apps/web/src/features/nodes/`** is the **Golden Reference Feature** for layout rhythm, responsive data handling, and `shadcn/ui` composition.
* **UI DoD Checklist (verify on every frontend task):**
  * [ ] Composes only `src/components/ui/*` (`shadcn/ui` `radix-nova`) and `src/components/patterns/*` — zero ad-hoc custom modals, dropdowns, tables, or badges.
  * [ ] Zero hardcoded color hexes, manual `dark:` overrides, or non-semantic Tailwind palette classes in `src/features/`.
  * [ ] Verified cleanly in both **Light** and **Dark** themes (including `Sonner`, Monaco, xterm.js, React Flow, Recharts).
  * [ ] Verified responsive across all Tailwind breakpoints (`base`, `sm:`, `md:`, `lg:`, `xl:`, `2xl:`) from 375px mobile through 1536px+ wide desktop with zero broken horizontal overflow.
  * [ ] Handles all 4 UI states: **Loading (`Skeleton`)**, **Empty (`Empty`)**, **Error (`Alert` + Retry)**, and **Populated Data**.
  * [ ] All user-facing strings wired through `i18n` (`en` and `id`) using concise, human-friendly product language — zero internal DB table/column names, backend framework internals, or low-level protocol/API jargon (`Settings → About` is the sole diagnostic exception; verified by `no-mock-leak.test.ts`).
  * [ ] Destructive actions guarded by `ConfirmDestructiveDialog` (`AlertDialog`) + `Sonner` toast feedback.
  * [ ] Technical identifiers use `font-mono`; live numbers use `font-mono tabular-nums`; headings use `font-heading`.
