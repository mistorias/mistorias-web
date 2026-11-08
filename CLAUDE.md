# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Standards & Brand Alignment

Before writing code, commits, or PRs, consult:

- **[docs/STANDARDS.md](docs/STANDARDS.md)** — Code principles (SOLID, clean code, TDD), commit conventions (conventional commits, atomic, preemptive), and PR standards.
- **[Mistorias Esencia de Marca](https://github.com/mistorias/mistorias-esencia-de-marca)** — Brand principles (empatía, transparencia, empoderamiento, claridad) that guide all work. These principles translate to code that is human-first, transparent to contributors, and clear.

Claude Code must commit atomically while working on this repo, so each commit is a safe checkpoint to revert to if needed. See [docs/STANDARDS.md](docs/STANDARDS.md#atomic-commits) for details.

### Language

Code is written in English — identifiers, filenames, frontmatter keys, build error messages. Astro components, pages and layouts stay in Spanish when they name a brand or editorial concept (`LogotipoMistorias.astro`, `TarjetaHistoria.astro`) — their filenames and a component's props; everything else inside them (local variables, functions, types, object keys, and a page's props) is English — and so do public routes and reader-facing text. Comments, docstrings, commit messages, PR descriptions and docs are written in Peruvian Spanish. The boundary is `src/lib/`, which is fully in English: a Spanish component consumes English helpers (`storyRoute`, `groupByTheme`). Tests follow the same boundary as the code they test (English helpers and variables; a component's own Spanish props are fine when a test passes them by name), and no identifier mixes languages. Full rules in [docs/IDIOMA.md](docs/IDIOMA.md).

### Documentation

New documents go in `docs/`. The repository root is reserved for files GitHub or tooling expects to find there (`README.md`, `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `ACCESSIBILITY.md`, `CLAUDE.md`, `CONTEXT.md`); anything else needs a reason stated in the PR. ADRs go in `docs/adr/` as `NNNN-titulo-en-kebab-case.md`.

A document is large past **300 lines**. At that point don't keep appending: extract a whole, self-contained topic into a new document under `docs/`, link to it instead of copying it, and leave a pointer where the section was. ADRs are exempt — one ADR is one decision; an oversized one usually means a second ADR is due. Full rules in [docs/DOCUMENTACION.md](docs/DOCUMENTACION.md).

## Quick Start

See [CONTRIBUTING.md](CONTRIBUTING.md) for full setup instructions.

Node version and pnpm version are defined in `.nvmrc` and `package.json` respectively — they may differ from values documented elsewhere.

Common commands: `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm next-version` (what the version-bump workflow runs; rewrites `package.json` locally, so revert it after trying), `pnpm mutation-test` (mutation testing with Stryker — both the nightly run and the per-PR run (changed files only) fail below a 75% score; vitest is pinned to 4.1 until Stryker's runner supports vitest 5, see [ADR 0019](docs/adr/0019-mutation-testing-y-su-reporte-en-github-pages.md)). For dev container setup, Docker commands, and detailed development workflow, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Developer Workflow & Hooks

Claude Code is configured with automated hooks (`.claude/settings.json`) to catch issues early and prevent common mistakes when working **within Claude Code sessions**.

⚠️ **Important:** These hooks run **only during Claude Code interactions**, not in your terminal's `git` commands. They gate Claude's own work, not manual git operations.

The post-commit hook runs the test suite with coverage and the build; if either fails, the commit exists but cannot be pushed until fixed. The pre-push hook blocks pushes to `main`/`master`, judged by where the push actually goes (explicit refspec, `cd`, `git -C`), not by the session's branch, and rejects only that call instead of stopping the session. Both are wired in `.claude/settings.json`; the pre-push logic lives in `.claude/hooks/block-push-to-main.mjs`, tested by `tests/block-push-to-main.spec.ts`.

**Why:** Catches broken commits before Claude shares them, and keeps every commit a safe checkpoint (see [docs/STANDARDS.md](docs/STANDARDS.md#atomic-commits)); feature work goes through a PR.

### Standards Review (before committing)

Hooks can only run commands, so this one is a step Claude does itself: after modifying code and **before** `git commit`, run the `revisor-de-estandares` subagent (`.claude/agents/revisor-de-estandares.md`) over the diff and fix what it reports. It only reads; it never edits. The rules it applies are the ones in the documents this file already links, which it reads on every run — so a rule is added, changed or removed in those documents and nowhere else. A rename it asks for goes in its own commit.

### Disabling Hooks (if needed)
If a hook times out or interferes with Claude's work in a session, it can be skipped:
```bash
git commit --no-verify  # Skips all hooks for this commit
```
**Use sparingly** — hooks catch errors that CI would otherwise catch later, wasting time and tokens. If Claude needs to skip regularly, file an issue to adjust timeout or command.

## Architecture

### Framework: Astro (Static Site Generator)

**Mistorias** is built with Astro for these core reasons (see `docs/adr/0002-astro-como-framework.md`):

1. **Content transparency via Git.** All editorial content lives in Markdown with version history — aligned with Mistorias' brand principle of traceability and auditability.
2. **Content Collections + typed schema.** Stories are validated against `storySchema` (in `src/lib/content/schema.ts`) at build time, enforcing editorial requirements (at least 2 of 3 content pillars: human story, explained data, context & reflection).
3. **Submodule content management.** Editorial content lives in a separate repo (`github.com/mistorias/mistorias-contenido`) and is pulled into this repo as a git submodule at `content/mistorias-contenido/`. This separates code and editorial concerns.
4. **Zero infrastructure cost.** Deploys to Netlify or GitHub Pages free tier.
5. **Extensible for future interactive data dashboard** without platform migration.

### Content Loading

Stories load through the `stories` collection in `src/content.config.ts` (`glob()` loader + `storySchema`); that loader is the single source of truth for frontmatter — do not add a second parser. The build gates (raw HTML, image folders and requirements, brand symbol) and their integrations are documented in [src/lib/content/CLAUDE.md](src/lib/content/CLAUDE.md).

### Pages & Routing

- `src/layouts/BaseLayout.astro` — shared HTML skeleton; the `<meta>` Content-Security-Policy lives here and nowhere else. Also carries the header, the footer and the skip link, so every page shares them. It also resolves `og:image` through `resolveOgImage()` — the single decision point, also read by the story page for Pinterest's `media` — which delegates: an `ogImage` prop (a story's header + alt) goes through `ogImageFromStoryImage()` for a build-time 1200×630 crop via `astro:assets`; no prop falls back to `defaultOgImage()`, the pre-generated risograph illustration at `public/imagenes/og-default.jpg` (regenerate with `pnpm og-default-image`). Both live in `src/lib/social/og-image.ts` — see [ADR 0013](docs/adr/0013-og-image-por-historia.md) for why this doesn't use Netlify's Image CDN despite the two-target build.
- `src/pages/index.astro` — homepage: promise banner, featured story, older stories
- `src/pages/historias/[...id].astro` — dynamic story detail pages (file-based routing)
- `src/pages/historias/index.astro` — the full archive, grouped into ISO weeks by `buildTimeline()` (`src/lib/weeks.ts`) and rendered by `QuipuDeHistorias.astro` as a quipu — see [ADR 0020](docs/adr/0020-navegacion-cronologica-como-quipu.md). Coexists with `[...id].astro` because that page's `getStaticPaths` only ever emits story ids, never the empty route.
- `src/pages/temas/index.astro` and `src/pages/temas/[tema].astro` — theme index and per-theme listings. The index groups themes by initial with `groupByInitial()` (`src/lib/themes.ts`) and renders them through `QuipuDeTemas.astro` — see [ADR 0026](docs/adr/0026-temas-como-quipu-por-letra.md)
- `src/pages/historias.json.ts` — the story feed in JSON Feed 1.1, read hourly by mistorias-redes-sociales to start each story's broadcast. Its shape lives in `buildStoryFeed()` (`src/lib/feed/story-feed.ts`); the `_mistorias` extension carries `primeraNoticia` (from `findLeadNewsTitle()`, the one helper that reads a section title, and omitted rather than failing when that section is missing) and `imageAlt`. Its test validates against the SchemaStore schema copied in `tests/fixtures/json-feed/`. It's a public contract: adding a field is safe, removing one breaks consumers. See [ADR 0033](docs/adr/0033-feed-de-historias-para-redes.md)
- `src/pages/autores/[autor].astro` — author profile: bio, verification link, and the stories they signed. There is deliberately no `/autores/` index while there is a single author (ADR 0016)
- `src/pages/acerca.astro`, `src/pages/404.astro`. `acerca.astro` cierra con la versión del sitio, resuelta por `resolveSiteVersion(process.env.SITE_VERSION)` (`src/lib/version.ts`): el tag del release cuando el build viene de uno, y `v` + la `version` de `package.json` cuando no — ver [ADR 0017](docs/adr/0017-version-visible-del-sitio.md)

Public URLs are in Spanish (`/historias/`, `/temas/`), matching the project's ubiquitous language. **Never hardcode an internal `href`**: `base` differs per deploy target, so a hand-written path silently breaks on GitHub Pages without failing the build. Build every internal link with the helpers in `src/lib/routes.ts`, which also own the section names.

### Design System

Derived from [Mistorias Esencia de Marca](https://github.com/mistorias/mistorias-esencia-de-marca); the reasoning is in [ADR 0006](docs/adr/0006-sistema-de-diseno-del-sitio.md).

- `src/styles/tokens.css` — the **only** file where a brand hex appears. Everything else consumes semantic tokens (`--color-acento`, `--color-metadato`). Dark mode redefines six variables and no component stylesheet changes; keep it that way.
- `src/styles/base.css` — reset, element defaults, editorial prose, and the few media queries the site needs. Layout is intrinsically responsive (`min()`, `clamp()`, `auto-fit`), so breakpoints exist only where a real constraint does — never per device.
- Typefaces are self-hosted via `@fontsource-variable` and served same-origin, so they fall under `default-src 'self'` and required no CSP change.
- Browser support has two tiers: the essentials (reading, navigating, folding, jumping, submitting a form) use only *Baseline widely available* features; decoration (animations, transitions, visual hints) may use newer ones as progressive enhancement, provided they degrade on their own and a comment states what is lost without them. Checked in review, not by a linter. See [ADR 0036](docs/adr/0036-politica-de-navegadores-soportados.md) and [docs/STANDARDS.md](docs/STANDARDS.md#navegadores-soportados).
- Contrast ratios are annotated next to each token. Both themes clear WCAG AA; `--color-vivo` is restricted to non-text use because it does not.
- Keyboard navigation is a pursued attribute on every page, not a per-component afterthought — and the site's own constraint makes it cheaper than usual: `script-src 'none'` (see Security & Validation) rules out custom interactive widgets, so every interactive element is native (`<a>`, `<button>`, `<details>/<summary>`) and the browser already handles focus order, activation, and — for a closed `<details>` — skipping its content entirely, with no ARIA or `tabindex` to write or maintain. `--grosor-foco` gives every one of them the same visible focus ring. Tabbing end to end through a new interactive piece is part of reviewing it, not optional; see Visual Verification for UI Changes below for the same expectation applied to what a screenshot shows.
- Story pages style prose uniformly and **do not** key off section titles: `storySchema` validates frontmatter only, so section names are editorial convention and a design that depends on them would break silently.
- The homepage opens with `src/components/PlantaDeLibros.astro` beside the text:
  `flex-wrap: wrap-reverse` puts the illustration left when there is width and
  below the text when there is not, from a single DOM order and with no width
  breakpoint. Its size is fluid (`clamp(7rem, 22vw, 18rem)`) so it is already
  small by the time the row wraps. A container query would have been the
  natural fit and does not work here: `container-type` applies `contain: layout`,
  which makes the container the containing block for `position: fixed`
  descendants and unpins `DatoConFuente`'s source bar from the viewport. See
  [ADR 0012](docs/adr/0012-ilustracion-de-portada.md).
- The homepage opens with two verifiable figures before the promise, read as one
  flowing paragraph, each wrapped in `src/components/DatoConFuente.astro`. That
  component is a native `details > summary + p` — the sentence is the `summary`
  and the source link lives in the `p` — so the source reveals on hover over its
  chip (pointer devices) or on tap (touch), with no JavaScript, which
  `script-src 'none'` would forbid anyway. The panel is fixed to the bottom of
  the viewport: it doesn't push content and doesn't cover any statement. See
  [ADR 0010](docs/adr/0010-apertura-de-portada-con-datos-verificables.md).
- The Mistorias logotype (`src/components/LogotipoMistorias.astro` + `SimboloMistorias.astro`) composes a `currentColor` SVG symbol with the word "Mistorias" in `--fuente-narrativa` (Lora 600) — the word is live text, never traced into the SVG, so `--fuente-narrativa` now also dresses the brand mark, not just narrative prose. It renders in three layouts (stacked, row, symbol-only) that respond to `max-height: 30rem`, the same short-viewport criterion ADR 0006 §6 already uses. `font-size` on the wrapping element is the only sizing knob; every call site reuses an existing `--paso-*` token rather than inventing a value. See [ADR 0007](docs/adr/0007-lockups-del-logo-y-alto-de-la-cabecera.md).
- `TarjetaHistoria.astro` exposes exactly one real `<a>` per card (the "Leer la historia" link at the end), stretched over the whole card with a `::after` (`inset: 0` on a `position: relative` `.tarjeta`) — clicking the image, title or summary navigates, and no lector de pantalla hears the same destination twice. The card's hover/focus glow (`box-shadow` on `.tarjeta` itself, driven by `.tarjeta:hover`/`:has(.tarjeta__enlace:focus-visible)`) traces the whole card's contour, not just the image, and reuses `--color-acento` with no new token: that variable is dark in light mode and light in dark mode, so the same `color-mix()` reads as a shadow in one theme and a glow in the other. `ListaTemas.astro`'s `.temas__ficha` needs `position: relative; z-index: 1` to stay clickable above the stretched link — any other interactive element nested inside a stretched card needs the same. Link-writing conventions (why one link, not several) live in [docs/ENLACES.md](docs/ENLACES.md); the full trade-off is [ADR 0015](docs/adr/0015-tarjeta-como-enlace-unico-accesible.md).
- `QuipuDeHistorias.astro` draws the chronological archive as a quipu: a dashed cord per year (`::before` on `.quipu-semanas`, full-height, positioned to run through the first grid column of every `.quipu-semana`) with `NudoDeQuipu.astro` drawing one knot-loop per story that week — the count *is* the drawing, not an illustration of it. A week with zero stories is a bare cord segment (`aria-hidden`, no knot: `NudoDeQuipu` renders nothing for `cantidad <= 0`), and `buildTimeline()`'s `GAP_THRESHOLD` collapses 3+ empty weeks in a row into one visible-text gap instead of drawing each one. A stepped-chevron band (`mask-image` over a `data:` SVG tile, `background-color: var(--color-analitico)`) separates years, same masking technique ADR 0011 used for the silhouette and for the same reason: a background image can't resolve against a theme token. Neither component goes through `src/lib/assets/`'s inline-SVG gate — `NudoDeQuipu` writes its `<ellipse>`s as component markup instead of `set:html` over a file, precisely because the drawing varies with a prop and there is no fixed file to gate. See [ADR 0020](docs/adr/0020-navegacion-cronologica-como-quipu.md).
- `QuipuDeTemas.astro` reuses the quipu for `/temas/`: one cord per letter (header `A · 6 temas`), one row per theme, one knot per story of that theme, themes alphabetical within each letter. The year/letter `summary` with its stepped band lives in `ResumenDeQuipu.astro`, shared by both quipus; theme rows pass `reparto="parejo"` to `NudoDeQuipu` because they have no week label to reserve room for. Unlike years, every letter starts open: each letter carries an anchor (`#letra-x`, from `initialAnchor()`), and following a link to it does not open a closed `<details>`. `IndiceDeLetras.astro` wraps the quipu and adds the A–Z `<nav>` after it in the DOM (not `aria-hidden`: its links take focus): a sticky bar at the bottom when the column is under 30rem, a sticky column on the right otherwise — a container query, allowed for the same reason as `PieSitio` (nothing `position: fixed` inside); `html:has(.indice-letras)` gets a `scroll-padding-block-end` so the bar never covers focus. Above the quipu, "Los más tocados" lists `mostCoveredThemes()` (top 3, hidden when there are 3 themes or fewer). The fold animates with `interpolate-size` + a `block-size` transition on `::details-content` — progressive enhancement: without it the letter still folds, instantly. Closing is carried by `visibility`, not `content-visibility`, and `prefers-reduced-motion` is handled in the component because the global rule in `base.css` doesn't reach `::details-content` (same lessons as `DatoConFuente`). See [ADR 0026](docs/adr/0026-temas-como-quipu-por-letra.md).
- `PieSitio.astro` opens with a band — brand name, the mission note, and `RedesSociales.astro` — separated from the footer links by a `--color-borde` line. The note ends in the follow invitation (`#pie-invitacion`, which also labels the icon list), and the icons are plain `<a>` rings in `--color-acento` whose profile URLs live only in `src/lib/social/profiles.ts`; no third-party follow widget, since `script-src 'none'`. The icons are `EnlaceExterno` links (see below). The glyphs are Simple Icons (CC0) written as component markup in `src/components/GlifoRed.astro` — the one place every network glyph and its explicit WebKit width/height live — not `set:html`, so like `NudoDeQuipu` they skip the inline-SVG gate. Layout is a 3-column grid with `align-items: center` (icons centered against however many lines the note takes, never overlapping it) that stacks and centers below `36rem` via a **container query on the band itself** — allowed here, unlike ADR 0012's homepage case, only because the footer holds nothing `position: fixed`. See [ADR 0021](docs/adr/0021-seguir-en-redes-desde-el-pie.md).
- Story pages open with `src/components/CompartirHistoria.astro`: a native `<details>` share button (standard share icon) that reveals X, Facebook, Pinterest and LinkedIn links on tap, keyboard or pointer hover, with no JavaScript — each one is the network's own share URL, built by `buildShareLinks()` (`src/lib/social/share-links.ts`) with title, summary, `utm_source` and, for Pinterest, the og:image from `resolveOgImage()`. Instagram is deliberately absent: it has no web share URL. It sits in a zero-height `position: sticky` box at the top of the article rather than `position: fixed`, so it starts below the header instead of covering its nav link and then pins to the top-right corner. Network glyphs come from `GlifoRed.astro`. See [ADR 0023](docs/adr/0023-compartir-historias-sin-javascript.md).
- Story pages wrap their text in `src/components/ProgresoDeLectura.astro`: a quipu cord fixed to the top of the viewport that fades in as the story's first section arrives and fills with `--color-acento` as it is read. It measures by structure, never by title: `firstSectionPlugin` (`src/lib/content/first-section.ts`, a Sätteri hast plugin registered in `markdown.processor`) wraps everything from the first `h2` up to the next one in `<section class="first-section">`, and `base.css` spaces that section's children like any `.prosa` child. Pure CSS: a `view-timeline` on the section, lifted to the wrapper with `timeline-scope`. Without support, or without two `h2`, the cord is `display: none`, since one that never advances would mislead. The `animation` shorthand sits in the least specific rule and `animation-timeline` in a more specific one, for the same minifier reason as `IndiceDeLetras`. See [ADR 0035](docs/adr/0035-progreso-de-lectura-como-cordon-de-quipu.md).
- Story pages show the readers' average just above the opinion form through `src/components/PromedioDeCalificaciones.astro`: plain text ("4.3 de 5 · 27 calificaciones", decimal point as in Peru), not stars or a chart, so a screen reader hears the same thing. `ratingSummary()` (`src/lib/ratings/rating-summary.ts`) returns `null` under `MIN_RATINGS_TO_SHOW` (5) and the component then renders nothing. The tally comes from `data/ratings.json`, validated by `parseRatingsFile()` on every build — see [ADR 0037](docs/adr/0037-promedio-de-calificaciones-con-conteo-diario.md).
- Every link that leaves Mistorias goes through `src/components/EnlaceExterno.astro`, never a hand-written `<a href="https://…">`: it opens a new tab (`target="_blank"`, always `rel="noopener noreferrer"`, extra tokens like `me` are added via the `rel` prop) so a reader doesn't lose their place in a story, and announces that three ways — a `.sr-only` "(se abre en una pestaña nueva)", a visible arrow, and a tooltip on pointer hover. The tooltip is a real `aria-hidden` element, not `::after`/`attr()` (generated content is exposed to screen readers and would double the announcement), shown only under `@media (hover: hover)` and kept narrow (`7.5rem`) because a one-line tooltip overflowed the viewport next to the right edge; `avisoAlineado="fin"` anchors it for links flush against that edge. `variante="icono"` moves the arrow to a corner badge for icon-only links. The page links, `DatoConFuente`, `NotaDeFuente`, `CompartirHistoria` and the author profile already use it; the Markdown links inside stories (which would need a rehype plugin) have not been migrated yet. See [ADR 0022](docs/adr/0022-enlaces-externos-en-pestana-nueva-con-aviso.md) and [docs/ENLACES.md](docs/ENLACES.md).

### Build Variants (DEPLOY_TARGET)

The build behaves differently based on the `DEPLOY_TARGET` environment variable. `src/lib/deployment.ts` resolves it into `site` and `base`, and `astro.config.mjs` does nothing else with it:

- **GitHub Pages** (default / `development`): `site: https://mistorias.github.io`, `base: /mistorias-web`
- **Netlify** (`netlify`): `site: https://mistorias.pe`, `base: /`

This allows the same codebase to deploy to either platform with correct base paths. CI workflows set this env var when building. An unrecognized value stops the build instead of falling back to the default target: a wrong-but-successful build publishes a site whose stylesheet and every link point at the other deploy's base, and nothing fails (issue #29).

`public/_redirects` carries the Netlify-only redirect rules (today: `/etiquetas/…` → `/temas/…` with 301, [ADR 0018](docs/adr/0018-redirecciones-de-etiquetas-a-temas.md)). It lives in `public/` — like `_headers` — so it travels inside the artifact the workflow verifies and deploys with `--no-build`; on GitHub Pages it ships inert. `tests/redirects.spec.ts` keeps its destinations tied to `routes.ts`, since the file itself never goes through the build. One rule is not in that file: `/ultima` → the latest story with 302 is appended to `dist/_redirects` at build time by `latestStoryRedirect` (`src/lib/content/latest-story-redirect-integration.ts`), which reads `latest` from `data/story-order.json` and fails the build when it disagrees with the story dates — run `pnpm story-order` after adding a story ([ADR 0025](docs/adr/0025-redireccion-a-la-ultima-historia.md)).

`netlify.toml` declares the same target for whatever build Netlify runs on its side. `netlify deploy` rebuilds the site unless it is given `--no-build`, and that rebuild does not inherit the workflow's env — which is exactly how production ended up serving `/mistorias-web/…` links from mistorias.pe. The deploy workflow now passes `--no-build` and, before uploading, fails if the artifact still carries the GitHub Pages base.


## CI Deployments

Five workflows in `.github/workflows/` carry the release flow (two deploy, one content sync, one version bump, one merge policy); the rest are the CI, Claude's and the helpers the merge policy uses:

1. **GitHub Pages** (`deploy-github-pages.yml`): Triggers on push to `main` or manual dispatch; uses `DEPLOY_TARGET=development`
2. **Netlify** (`deploy-netlify.yml`): Triggers on tag push or manual dispatch; uses `DEPLOY_TARGET=netlify`

A third workflow, `actualizar-contenido.yml`, runs daily (and on demand): it advances the content submodule to the latest `mistorias-contenido`, regenerates `data/story-order.json`, checks that `pnpm build` passes, and opens or updates a single PR on the `contenido/actualizar` branch with auto-merge enabled: GitHub merges it into `main` (development) once the required checks pass, `politica-semver` included, which lets a patch with no protected paths through alone. Before enabling it, `scripts/require-status-check.ts` checks that `politica-semver` is still a required check on `main` and fails the run otherwise ([ADR 0040](docs/adr/0040-auto-merge-del-pr-de-contenido.md)). It never tags — production stays a human decision (see below). It authenticates as a GitHub App (variable `CONTENT_BOT_CLIENT_ID`, secret `CONTENT_BOT_PRIVATE_KEY`) rather than `GITHUB_TOKEN`, because events created with `GITHUB_TOKEN` do not trigger CI on the PR.

A fourth workflow, `subir-version.yml`, runs daily at 00:00 Lima time (and on demand): `scripts/next-version.ts` (`pnpm next-version` locally, over `src/lib/release/version-bump.ts`) computes the next version from the commits since the latest `v*` tag (SemVer + Conventional Commits, ignoring commits that only touch non-reader paths such as `docs/`, `.github/`, `.claude/`, `tests/`, `*.md`; a non-conventional commit that reaches readers fails the run); when every commit says `none`, a separate job without secrets builds the last tag and `main` and compares both `dist/`, and a difference bumps patch ([ADR 0041](docs/adr/0041-lo-publicado-alerta-y-sube-la-version.md)); `scripts/check_version_only_diff.sh` asserts the change is only the `"version"` line, and it opens or updates a single PR on `version/subir` with the same GitHub App. It never merges or tags. Because the commit type decides the bump, commits that only change GitHub automation use `ci`, never `feat` ([docs/STANDARDS.md](docs/STANDARDS.md#conventional-commits)). See [ADR 0027](docs/adr/0027-subida-automatica-de-version.md).

A fifth workflow, `evaluar-politica.yml`, publishes the required check `politica-semver` that decides whether a bot PR merges alone (SemVer patch with no protected paths, or a `none` that only touches `tests/`, leaves the built site unchanged and keeps the mutation score) or waits for a person (any other none, minor, major, protected path — `docs/**` and every `*.md` included); a revert inherits the bump of what it reverts, except that reverting a minor or major change is itself major. A `none` whose build changes is an alert: red check plus a public issue labeled `alerta-seguridad` ([ADR 0041](docs/adr/0041-lo-publicado-alerta-y-sube-la-version.md)). The comparisons come from two CI jobs, "Comparar lo publicado" and "Comparar la mutación". It runs on `pull_request_target` and on `workflow_run` of "Verificación" and "Reseña registrada" (`resena-registrada.yml`, which exists only so a review triggers it), so it always runs `main`'s YAML and script, and the check is signed by a dedicated GitHub App whose key lives in the environment `politica`, restricted to `main`; the ruleset requires the check from that App, so a PR job with the same name does not count ([ADR 0042](docs/adr/0042-el-check-de-la-politica-lo-firma-un-app-propio.md)). `politica-semver.yml` remains only as the reusable workflow for mistorias-contenido. The policy reads the bot's login from the repository variable `CONTENT_BOT_LOGIN`: without it, every PR needs an approval, so deleting the variable cannot switch the policy off silently. Only the people in the repository secret `POLICY_APPROVERS` can approve (a `User` account with write permission, on the latest commit); it is a secret, not a variable, because Actions logs are public and print each step's environment, and the check masks those logins. Because the repositories are public, it also needs an Actions event policy that allows `pull_request_target`, or the workflow fails to start. See [ADR 0039](docs/adr/0039-politica-semver.md).

Both deploy workflows check out with `--recursive` (initializes submodules) and run `pnpm install --frozen-lockfile` before building.

The Netlify workflow also passes the tag to the build as `SITE_VERSION`, and runs `scripts/check_release_version.sh` on a tag push: it fails the deploy if the tag is not `v` + the `version` in `package.json`. Cutting a release therefore means merging that version PR and then tagging `v` + its version. Keeping those two in sync is what stops `/acerca` from announcing a version that isn't what shipped (ADR 0017).

### Who merges to `main` and who tags

Merging to `main` (triggers GitHub Pages, the development site) and pushing a tag (triggers Netlify, production) are real, hard-to-reverse publishing actions. Who may do each one is decided by these rules:

- **The bot's PRs** (`contenido/actualizar`, `version/subir`) carry the `politica-semver` required check ([ADR 0039](docs/adr/0039-politica-semver.md)), which reads the PR's SemVer bump (from its commits, plus `minor` for a new file under `src/pages/`, `src/components/` or `src/layouts/`):
  - `patch`, no protected path touched and every commit by the bot: **it merges alone**. The content workflow enables auto-merge, so GitHub merges the daily content PR as soon as the required checks pass ([ADR 0040](docs/adr/0040-auto-merge-del-pr-de-contenido.md)).
  - `none` that only touches `tests/`, with the built site unchanged and the mutation score kept or higher: **it merges alone** too ([ADR 0041](docs/adr/0041-lo-publicado-alerta-y-sube-la-version.md)).
  - A `none` whose built site changes: **alert** (red check, issue labeled `alerta-seguridad`) and it needs an approval, like the next case.
  - Any other `none`, `minor` or `major`, or a protected path touched: **it needs an approval from someone in `POLICY_APPROVERS`** on the latest commit. The version PR always lands here, because it touches `package.json`; it has no auto-merge, so the person who approves it also merges it.
  - A revert takes the bump of what it reverts, except that reverting a `minor` or `major` change is `major`.
- **Every other merge to `main`, and every tag,** is done by a person. Claude never does either unless the user explicitly asks for that specific action, naming it ("merge to main", "publish the tag", "despliega a Netlify"). Never propose it as a next step, and never turn "the content/branch is ready" into a question like "which destination should I deploy to?" — that already frames deploying as the default next move, which it is not. Finish the `desplegar-contenido` skill's validation steps, report the branch is ready, and stop there; wait for the user to ask for the merge or tag by name.

## Security & Validation

Stories reject raw HTML (`assertStoriesHaveNoRawHtml` in `raw-html-gate.ts`) to prevent injection attacks. This is enforced on every `astro dev` and `astro build` through the integration registered in `astro.config.mjs` — the check only holds as long as that registration stays in place, so don't remove it.

Any SVG injected in line with `set:html` is executable markup, not just an image, so it goes through `assertInlineSvgIsThemeReady` in `src/lib/assets/inline-svg-gate.ts`: it requires a cropped `viewBox` and rejects fixed colors (as attributes *or* inside a `style` attribute, which is how SVGO writes them), `<style>`, `<script>`, event handlers, `foreignObject`, and external references. Two files consume it, both registered in `astro.config.mjs`: the brand symbol (`src/lib/brand/symbol-gate.ts`) and the cover illustration (`src/lib/assets/illustration-gate.ts`), which additionally requires the `ink-base` and `ink-acento` classes — without them the drawing gets no token and renders black on black in dark mode.

Pages ship a strict Content-Security-Policy from `src/layouts/BaseLayout.astro`. `script-src` is `'none'` because the site sends no JavaScript; adding an Astro island or view transitions requires relaxing it to `'self'` in both the layout and `public/_headers`, which would otherwise break in the browser without failing the build. `form-action` is `'self'`: the site's feedback forms (`reportar.astro`, `OpinionHistoria.astro`) use Netlify Forms with a plain HTML POST, no JavaScript involved. See [ADR 0029](docs/adr/0029-formularios-de-feedback-con-netlify-forms.md) for why, and for why the same form still renders (with a visible notice) on the GitHub Pages build that has no Netlify backend to receive it.

The workflows themselves are audited (ADR 0037, flow diagram in [docs/fabrica.svg](docs/fabrica.svg)): `ci.yml` runs zizmor and actionlint (exceptions, each with its reason, in `.github/zizmor.yml`) and reviews new dependencies. Workflows pass inputs to scripts through `env:`, never interpolated in `run:`, and a new workflow needs `timeout-minutes` and `persist-credentials: false` unless a script pushes with the checkout token. The CSP in `BaseLayout.astro` and in `public/_headers` must stay identical (`tests/csp-parity.spec.ts`), and `pnpm check-dist` runs on the built HTML of both targets — no `<script>`, no event handlers, no cross-origin subresources, `noopener noreferrer` on every `target="_blank"` (ADR 0038).

See [ADR 0004](docs/adr/0004-triaje-reportes-seguridad-github-pages.md) for the full security triage and [SECURITY.md](SECURITY.md) for how to report vulnerabilities.

## Testing Astro Components

Container API patterns, coverage rules and limitations live in [tests/CLAUDE.md](tests/CLAUDE.md), loaded when working under `tests/`.

## Visual Verification for UI Changes

The previous section's own limitation is the reason this exists: the Container API asserts markup, never what a viewport actually renders. A change to layout, CSS, or a visual component is not done when its tests are green — it's done when a real screenshot has been looked at.

Before reporting such a change as finished, render it in the pre-installed Chromium (`/opt/pw-browsers/chromium`; Playwright is already configured to find it — see the environment notes on not re-running `playwright install`) and capture it at:

- **390×844** (portrait phone)
- **844×390** (landscape phone — the case `max-height: 30rem` in `src/styles/base.css` exists for)
- **1440×900** (desktop)

each in both `prefers-color-scheme: light` and `dark`. Send the screenshots to the user with `SendUserFile` — described in a chat message is not enough, and neither is capturing only one theme or only one width: a layout that looks right in light mode at 1440px has failed nothing yet, since every constraint the codebase actually cares about (contrast tokens per theme, the short-viewport breakpoint, intrinsic responsiveness with no per-device breakpoints) lives in the combinations, not the single default view.
