---
name: dockhub-ui-feature
description: >-
  Runbook for building or updating React 19 + TypeScript UI pages and components in apps/web.
  Use when creating features, tables, forms, modals, charts, terminal/editor views, or i18n copy.
---

# Dockhub UI Feature Runbook (`apps/web`)

Follow these steps whenever building or modifying frontend UI in `apps/web`:

1. **Consult the Design Contract:**
   - Read `docs/design-system.md` before writing JSX/CSS.
   - Use `apps/web/src/features/nodes/` (once built) as the Golden Reference Feature for layout rhythm and component composition.

2. **Type-Safe API & Forms:**
   - Regenerate TypeScript types from `contracts/openapi.yaml` (`openapi-typescript`) before wiring new endpoints.
   - Use TanStack Query for server state and React Hook Form + Zod for validation. Zero `any` types (`strict: true`).

3. **Strict Component & Token Discipline:**
   - Compose pages exclusively from `src/components/ui/*` and `src/components/patterns/*` (`AppShell`, `PageHeader`, `ResponsiveDataTable`, `StatusBadge`, `MetricCard`, `EmptyState`, `ErrorState`, `SkeletonList`, `SecretField`, `ConfirmDestructiveDialog`, `ProviderPresetPicker`).
   - **Never** hardcode hex colors or non-semantic Tailwind palette classes (`bg-white`, `bg-gray-900`, `text-black`) inside `src/features/`. Use semantic tokens only (`bg-background`, `bg-card`, `bg-muted`, `border-border`, `text-foreground`, `text-muted-foreground`).
   - Apply `font-mono` to IPs, hostnames, IDs, ports, digests, SHAs, and logs; apply `font-mono tabular-nums` to all live numeric metrics and table numbers.

4. **Mobile-First Tailwind Breakpoints:**
   - Build mobile-first using official Tailwind breakpoints (`base`, `sm:`, `md:`, `lg:`, `xl:`, `2xl:`). Never write arbitrary pixel media queries.
   - Ensure tables render as cards on `base`/`sm:` and tables on `md:`+; CTAs are `w-full sm:w-auto`; destructive actions require `ConfirmDestructiveDialog` + Toast feedback.
   - Sync `useTheme()` (`light` / `dark` / `system`) with Monaco, xterm.js, React Flow, and Recharts.

5. **Internationalization (`i18n`):**
   - Never hardcode visible UI strings. Add keys to both `src/locales/en/` and `src/locales/id/`.

6. **Verify UI DoD:**
   - Confirm all 4 states: Loading (Skeleton), Empty, Error (+ Retry), and Populated Data.
   - Verify Light & Dark modes and `base` (375px) through `xl:` (1440px) layouts without broken horizontal overflow.
   - Run Biome lint/format, `tsc --noEmit`, and Vitest (`make lint-web && make test-web`).
