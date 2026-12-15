---
name: dockhub-ui-feature
description: >-
  Runbook for building or updating React 19 + TypeScript UI pages and components in apps/web.
  Use when creating features, tables, forms, modals, charts, terminal/editor views, or i18n copy.
---

# Dockhub UI Feature Runbook (`apps/web`)

Follow these steps whenever building or modifying frontend UI in `apps/web`:

1. **Consult Both Contracts First:**
   - Read `docs/design-system.md` and `.agents/skills/shadcn/SKILL.md` before writing JSX/CSS.
   - Run `npx shadcn@latest info --json` inside `apps/web` to confirm project context (`radix-nova`, preset `b1JUJxmibD`, `radix-ui`, `lucide-react`, Tailwind v4, `src/styles/tokens.css`).
   - Use `npx shadcn@latest docs <component>` when wiring unfamiliar primitives.

2. **Type-Safe API, Progressive Live Integration & Zero Mock Leakage:**
   - Never import directly from `@/mocks/*` inside `src/features/` or `src/components/`. Always go through `@/api/queries` and `@/api/client` (enforced by `src/api/no-mock-leak.test.ts`).
   - **Mandatory Progressive Live Wiring (Every Milestone):** Whenever a Milestone adds real backend endpoints in `apps/api`, map their snake_case JSON payloads in `src/api/httpClient.ts` and promote those methods into `progressiveApiClient` in `src/api/client.ts` (the default dev mode) so every completed Milestone is immediately usable live in the browser while unbuilt future Milestones continue working cleanly via `mockApiClient`.
   - Use TanStack Query for server state and Zod for validation. Zero `any` types (`strict: true`).

3. **Strict `shadcn/ui` (`radix-nova`) Component & Token Discipline:**
   - Compose pages exclusively from pure official primitives in `src/components/ui/*` (51 installed `radix-nova` components) and Dockhub composites in `src/components/patterns/*` (`AppShell`, `PageHeader`, `ResponsiveDataTable`, `StatusBadge`, `MetricCard`, `ModalDialog`, `NavTabs`, `EmptyState`, `ErrorState`, `SkeletonList`, `SecretField`, `ConfirmDestructiveDialog`, `ProviderPresetPicker`, `useToast`).
   - Keep `src/components/ui/*` pure CLI-managed files (`npx shadcn@latest add`). Never invent custom modals, dropdowns, callouts, badges, or tables when a `shadcn/ui` primitive exists.
   - Follow `shadcn` skill rules: use `flex flex-col gap-*` (no `space-y-*`), `size-*` for squares, `cn()` from `@/lib/utils`, `asChild` on Radix triggers, `DropdownMenuGroup`/`SelectGroup`/`CommandGroup` around items, `FieldGroup`/`Field` for forms, `data-icon="inline-start"|"inline-end"` on button icons, and `toast()` from `sonner` (via `useToast`).
   - **Never** hardcode hex colors, manual `dark:` color overrides, or non-semantic Tailwind palette classes (`bg-white`, `bg-gray-900`, `text-black`, `bg-blue-500`) inside `src/features/`. Use semantic OKLCH tokens only (`bg-background`, `bg-card`, `bg-muted`, `border-border`, `text-foreground`, `text-muted-foreground`, `text-destructive`, `text-brand`, `--status-*`).
   - Apply `font-heading` (Figtree) to page/card headings, `font-mono` (JetBrains Mono) to IPs, hostnames, IDs, ports, digests, SHAs, and logs, and `font-mono tabular-nums` to all live numeric metrics and table numbers.

4. **Mobile-First Tailwind Breakpoints:**
   - Build mobile-first using official Tailwind breakpoints (`base`, `sm:`, `md:`, `lg:`, `xl:`, `2xl:`). Never write arbitrary pixel media queries.
   - Ensure tables render as cards on `base`/`sm:` and `Table` on `md:`+; destructive actions require `ConfirmDestructiveDialog` (`AlertDialog`) + `Sonner` toast feedback.
   - Sync `useTheme()` (`light` / `dark` / `system`) with `Sonner`, Monaco, xterm.js, React Flow, and Recharts.

5. **Internationalization (`i18n`) & Human-Friendly UI Copy:**
   - Never hardcode visible UI strings. Add keys to both `src/locales/en/` and `src/locales/id/`.
   - Write concise, outcome-focused product copy—**never** expose internal DB table/column names (`workspace_roles`, `traefik_routes`, `jsonb`), backend framework names (`Laravel Policies`, `Sanctum`), or low-level daemon/Docker API methods (`ContainerUpdate`, `NetworkConnect`, `ExecTerminal`, `1-Hop`, `Docker cgroups`) in user-facing UI (`Settings → About` is the sole diagnostic exception; enforced by `src/api/no-mock-leak.test.ts`). Keep full technical architecture specs in `docs/`.

6. **Verify UI DoD:**
   - Confirm all 4 states: Loading (`Skeleton`), Empty (`Empty`), Error (`Alert` + Retry), and Populated Data.
   - Verify Light & Dark modes and all Tailwind breakpoints (`base`, `sm:`, `md:`, `lg:`, `xl:`, `2xl:`) from 375px mobile through 1536px+ wide desktop without broken horizontal overflow.
   - Inside `apps/web`, run `npm run lint && npm run typecheck && npm run test && npm run build`.
