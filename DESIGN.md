# BA Eventos Design

This is the durable design source of truth for BA Eventos. It defines the visual language, token contract, layout shells, and component conventions shared across the bilingual web app (`es` / `en`).

Use it alongside the canonical implementation and verification files:

- [`src/effect-ui/app.css`](src/effect-ui/app.css) defines canonical `@theme` OKLCH color tokens, typography stacks, radii, shadows, focus ring, and the four shared page shells.
- [`src/effect-ui/components/`](src/effect-ui/components/) provides the shared UI primitives (`PageShell`, `BaButton`, `Pill`, `FormField`) built on `@effect/ui-kit`.
- [`scripts/oxlint-plugin-baeventos.mjs`](scripts/oxlint-plugin-baeventos.mjs) and [`tests/design-system-tokens.test.ts`](tests/design-system-tokens.test.ts) enforce the token contract automatically.
- [`docs/design/`](docs/design/) holds the synced Elyx design library (`elyx.json`, tokens, components, and representative screens).
- [`atlas/atlas.json`](atlas/atlas.json) maps the product's routes and visual capture states.

## Product intent

BA Eventos is an independent cultural guide for Buenos Aires, built for both porteños and visitors. People open it to decide what to do tonight, this weekend, or in a specific barrio—either by scanning the curated agenda or by asking the concierge in plain Spanish or English.

The interface should help people:

1. Scan tonight's and this weekend's independent shows, exhibitions, films, talks, and fairs at a glance.
2. Filter by time, free entry, discipline, barrio, or venue without leaving the flow.
3. Ask open-ended questions in the white composer box and inspect grounded event cards in chat.
4. Check practical details (date, time, barrio, address, price, official source link) and save shows for later.

## Design territory

BA Eventos uses a single dark editorial theme—no light/dark toggle. Think of an independent Buenos Aires cultural listing printed on dark obsidian stock, punctuated by flyer photography and high-contrast electric lime controls:

- **Obsidian canvas and charcoal surfaces:** deep `#101012` background, elevated `#19191d` cards, and quiet hairline borders let colorful event flyers and photography carry the visual energy.
- **Electric lime action accent:** `#d0ff36` (`primary`) marks interactive actions, active filters, links, and focus states. Dark lime tints (`primary-tint`, `primary-tint-subtle`) highlight active navigation and secondary action pills without competing with primary CTAs.
- **Coral brand mark:** `accent` (`oklch(0.63 0.22 30)`) belongs to the BA Eventos coral ticket logo and subtle editorial accents only; interactive controls use `primary` or neutral surfaces.
- **Crisp white search composer:** the homepage Ask box and chat composer intentionally use `field` (white) with dark ink so the search prompt stands out immediately against the dark agenda.

## Principles

### Flyers and typography lead

Event artwork, show titles, dates, times, venues, and prices come first. Keep card chrome quiet so the agenda reads quickly on mobile and desktop.

### One clear dark palette, zero hex drift

Never hardcode hex utilities (`bg-[#19191d]`, `text-[#d0ff36]`), arbitrary CSS color utilities (`bg-[rgb(...)]`), or raw numbered Tailwind palette classes (`bg-amber-400/10`, `text-red-400`) in UI components or pages. Always use the semantic `@theme` tokens defined in `src/effect-ui/app.css` (neutral `white`/`black` overlay utilities remain allowed for backdrops and photo overlays). The Oxlint rule `baeventos/no-raw-design-colors` and `tests/design-system-tokens.test.ts` enforce this on every check.

### Truthful practical metadata

Show verified date, time, venue, barrio, and price facts directly. Omit unknown prices rather than guessing, and treat `"A la gorra"` distinctly from free events.

### Bilingual parity without layout shifts

Every heading, chip, CTA, and empty state must hold both Rioplatense Spanish (`es`) and English (`en`) copy cleanly without clipping or wrapping awkwardly. Copy belongs in `src/shared/copy/`, never inline in components.

### Touch-first targets and keyboard access

Interactive controls maintain at least a `44px` (`min-h-11`) touch target on primary navigation, pills, and CTAs, and expose visible keyboard focus through `.ba-focus-ring`.

## Layout and page shells

Use the four canonical page shells defined in `src/effect-ui/app.css` and `src/effect-ui/components/PageShell.ts`:

- `ba-shell-wide` (`90rem` / `1440px`): active shell for the top bar, homepage agenda, discovery pages (`/agenda/*`, `/en/*`, `/agenda/barrios`, `/lugares`), discovery CTA, newsletter band, footer, and existing guide/about/detail wrappers.
- `ba-shell-detail` (`54rem` / `864px`): canonical width for focused event detail, saved, and profile layouts when refactored onto `PageShell`.
- `ba-shell-reading` (`48rem` / `768px`): canonical width for narrow long-form reading layouts (guides, legal, about) when refactored onto `PageShell`.
- `ba-shell-narrow` (`36rem` / `576px`): canonical width for focused single-column forms (login, newsletter confirmation).

Keep existing live screen widths unchanged unless a change explicitly targets layout redesign.

## Visual system

### Typography

- **UI sans (`--font-sans`):** `DM Sans` with tuned metric fallback (`DM Sans Fallback`) for navigation, cards, controls, metadata, and body copy.
- **Editorial display serif (`--font-display` / `.font-display`):** `Newsreader` with tuned metric fallback (`Newsreader Fallback`) for page titles, hero headlines, and editorial section headings.
- **Monospace (`--font-mono`):** `JetBrains Mono` for code snippets and structured identifiers.
- Two header modes via `PageHeader`:
  - **Display mode:** `font-display` Newsreader heading for public discovery, event detail, guides, and editorial pages.
  - **Compact mode:** tight DM Sans semibold heading for utility, account, and chat headers.

### Color roles

- **Canvas and surfaces:** `background` (page canvas), `surface-recessed` (inset status/map strips), `surface-subtle` (quiet secondary cards and menu items), `card` (primary panels and inputs), `popover` (elevated pills and menus), `surface-hover` (hover fill), `secondary` / `muted` (stronger neutral fill).
- **Borders:** `border-subtle` (quiet hairlines), `border` (default structural border), `border-strong` (emphasized dividers), `input` (form field borders and scrollbar thumb).
- **Ink:** `foreground` (primary headings), `foreground-soft` (body text), `foreground-secondary` (labels and subtitles), `muted-foreground` (descriptions and footer links), `ink-subtle` (metadata and muted icons), `ink-faint` (eyebrows, section headers, and placeholders), `ink-dim` (dimmed map labels).
- **Primary lime family:** `primary` (CTAs, active links, focus ring), `primary-foreground` (dark ink on lime fills), `primary-hover`, `primary-bright`, `primary-muted` (active map fill), `primary-tint` (active pill/nav fill), `primary-tint-subtle`, `primary-tint-hover`, `primary-tint-border`.
- **Special & status:** `accent` (coral brand mark), `field` / `field-foreground` / `field-muted-foreground` / `field-accent` (white Ask/chat composer), `flyer-frame` (warm poster border on the homepage flyer collage), `destructive` / `destructive-foreground` / `destructive-soft` (errors and removal), `warning` / `warning-surface` / `warning-border` (cancellations and alerts), `platform-ios` (iOS share icon hint in install instructions).

### Spacing, radii, and elevation

- **Base rhythm:** 4 px spacing grid (`4 / 8 / 12 / 16 / 20 / 24 / 32 / 48 px`).
- **Radii:** `--radius-sm` (`6px`), `--radius-md` (`8px`), `--radius-lg` (`10px`), `--radius-xl` (`14px`), `--radius-2xl` (`18px`), `--radius-pill` (`9999px`). Use pill radii for primary CTAs, filter chips, and language toggles; use `xl`/`2xl` for cards, banners, and dialogs.
- **Elevation:** Dark surfaces rely on border contrast and surface stepping rather than heavy drop shadows. Reserve `--shadow-flyer` for overlapping homepage flyers and `--shadow-floating` for dialogs, drawers, and popovers.

## Shared UI primitives

- **`PageShell` & `PageHeader`** (`src/effect-ui/components/PageShell.ts`): standardized page container widths and display/compact header rhythm.
- **`BaButton` & `baButtonClasses`** (`src/effect-ui/components/BaButton.ts`): canonical button and link-button primitive backed by `@effect/ui-kit` `Button`, supporting `primary`, `outline`, `tint`, `secondary`, `ghost`, `destructive`, and `link` variants.
- **`Pill` & `pillClasses`** (`src/effect-ui/components/Pill.ts`): filter chips, category/vibe badges, and status tags with semantic variants (`default`, `active`, `subtle`, `warning`, `destructive`, `primary`).
- **`FormField` & `formInputClasses`** (`src/effect-ui/components/FormField.ts`): dark form controls, labels, helper copy, and accessible validation states.
