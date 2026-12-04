# Reference demo analysis: vrptw-challenge-overview

The source is `/Users/t.betz/hackathon/_reference/vrptw-challenge-overview`. I only read it and changed nothing. It is a static site with no build step and no dependencies. Its only external resources are Google Fonts and KaTeX 0.16.11 from jsDelivr (`index.html:11-15`). There are two pages: `index.html` in English and `research.html` in German. The site has about 2,900 lines of hand-written JS, CSS and HTML and uses no chart or map library. All paths below are relative to the repo.

## 1. Design system

**Token block.** This is the full `:root` from `assets/css/base.css:2-37`:

```css
:root {
  color-scheme: dark;
  --bg: #07090c;
  --bg-alt: #0b0e12;
  --surface: #10151b;
  --surface-2: #151b22;
  --line: #1e262f;
  --line-strong: #2c3742;
  --text: #e9edf0;
  --muted: #8b97a3;
  --faint: #56616c;

  --accent: #d4ff3a;       /* depot, highlights, "our" colour */
  --accent-ink: #0b0e05;
  --good: #3ddc97;
  --bad: #ff5468;
  --warn: #ffb547;

  /* route / team palette (distinct on dark) */
  --c1: #5ad1ff;  --c2: #ff8a5c;  --c3: #b794ff;  --c4: #3ddc97;
  --c5: #ffd166;  --c6: #ff6fa8;  --c7: #7aa2ff;  --c8: #9be564;

  --font: "Inter Tight", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

  --wrap: 1200px;
  --gutter: clamp(16px, 4vw, 40px);
  --radius: 14px;
  --ease: cubic-bezier(.2, .7, .2, 1);
}
```

(The palette is shown four per line here. In the source each token has its own line.)

- **Dark and light mode.** The site is dark only. It sets `color-scheme: dark` (`base.css:3`) and `theme-color #07090c` (`index.html:8`). There is no `prefers-color-scheme` block and no theme toggle. Several colours bypass the tokens:
  - `rgba(7,9,12,…)` in CSS (`sections.css:6,24,94`)
  - text tints `#c9d1d8`, `#f3f6f8` and `#c4ccd3` (`base.css:78,120`, `sections.css:83`)
  - the terminal background `#05070a` (`sections.css:140`)
  - the accent glow (`sections.css:126,174`)
  - canvas hex colours written in JS (`dataset.js:12,101,106`, `hero.js:62,78`)

  Only two mechanisms are theme-safe: `cssPalette()` (`src/lib/dom.js:34-37`) and the `--lg-*` indirection (`research.css:74-78`).
- **Fonts.** Inter Tight (400–700) and JetBrains Mono (400/500) load from Google Fonts with preconnect and `display=swap` (`index.html:11-13`). Mono is used for every metadata layer: kickers, tags, KPI labels, chart text, tables, tooltips and the terminal.
- **Type scale.**

  | Style | Size | Other | Ref |
  |---|---|---|---|
  | body | 17px/1.6 | | `base.css:46` |
  | `.display` | clamp(44px, 8.4vw, 112px)/.95 | −.035em, weight 600 | `base.css:65-68` |
  | `.h2` | clamp(32px, 5vw, 64px)/1.02 | −.03em, max-width 18ch | `base.css:69-72` |
  | `.h3` | 24px | | `base.css:74` |
  | step h3 | clamp(26px … 36px) | | `sections.css:82` |
  | `.lead` | clamp(18px … 22px) | | `base.css:78` |
  | `.sub` | 19px | max-width 62ch | `base.css:79` |
  | `.note` / `.small` | 14px / 13px | | `base.css:82-83` |
  | `.kicker` | 13px mono | uppercase, +.08em | `base.css:75-77` |
  | `.tag` | 11px mono | | `base.css:101-104` |
  | KPI value | 32px | | `sections.css:118` |
  | big number | clamp(36px … 56px) | | `sections.css:104` |

  Every live number uses `tabular-nums`.
- **Spacing.** There is no spacing scale. Values are ad-hoc px on a rough 8px rhythm: gaps of 8, 10, 12, 16 and 24, block margins of 56 and 72. Sections use `padding-block: clamp(80px, 12vw, 160px)` (`base.css:61`).
- **Radii.**
  - 14px (`--radius`): cards, panels, maps
  - 10px: TeX boxes, terminal, tooltip
  - 12px: KPI tiles
  - 20px: big cards, approach cards
  - 99px: pills (buttons, tabs, tags, sticky scrubber)
  - 5–6px: code, chips
- **Shadows.** There are almost none. A 1px `--line` border on `--surface` over `--bg` shows elevation. Only the tooltip has a shadow (`0 10px 30px rgba(0,0,0,.4)`, `base.css:131`). The nav and the sticky scrubber use a frosted-glass blur (`sections.css:7,163`).
- **Layout.**
  - `.wrap` is 1200px wide with a fluid gutter (`base.css:60`). `.section--alt` alternates the background and adds top and bottom borders (`base.css:62`).
  - Card grids use auto-fit: `.cards3` with `minmax(260px)` and `.cards2` with `minmax(300px)` (`base.css:106-107`).
  - Other splits use fr ratios: scrolly 5fr/7fr, search 7fr/4fr, data 7fr/5fr, and the pre-challenge grid with a full-width first panel (`sections.css:70,110,239,136-137`). Tracks always use `minmax(0, …)`.
  - Breakpoints: at 900px columns stack; at 760px the nav links disappear; at 700px wide charts keep `min-width: 640px` and scroll sideways in `.hscroll` (`sections.css:270-271`).
- **Shared components in base.css:**
  - Reset and `:focus-visible` accent outline (`base.css:57`)
  - `.card` with `.card__num` (mono accent index)
  - `.panel` with `.panel__head` (title left, `.tag` right) and `.panel__sub`
  - `.btn` (accent pill that lifts 1px on hover) and `.btn--ghost`, in a `.controls` row
  - `.tex` and `.tex--raw` (fallback when KaTeX fails)
  - `.chart` (SVG at 100% width, mono 11px muted text) and `.tooltip`
  - `.reveal`, plus a reduced-motion override (`base.css:139-142`)

  `sections.css` adds reusable `.kpi`, `.tabs`, `.chips`, the hairline grid `.gen` (built from 1px gaps, `sections.css:252-253`), `.cmp` comparison bars, `.sb` score bars, the `.lb` table, `.terminal`, `.slider`, `.legend`, `.timeline` and `.status` pills.

## 2. Page architecture and narrative devices

**Section order** (all in `index.html`):

| # | Section | Lines | Note |
|---|---|---|---|
| | Fixed nav | 24-38 | |
| | Hero | 43-57 | |
| 01 | Background | 60-80 | |
| 02 | Problem (scrollytelling) | 83-151 | |
| 03 | Data | 154-208 | alt |
| 04 | Search | 211-239 | |
| 05 | Challenges | 242-259 | alt |
| 05a | Pre-challenge | 262-305 | |
| 05b | BKS challenge | 308-344 | alt |
| 06 | Timeline | 347-353 | |
| 07 | Approach and journal | 356-365 | alt |
| | Footer with disclaimer | 369-379 | |

"alt" means the section uses `.section--alt`.

Every section follows the same pattern: a mono kicker ("02 — The problem"), then a headline with `.reveal` (often with one `.accent` word), then a `.sub` intro paragraph, then the visual.

- **Nav** (`main.js:38-52`). A passive scroll handler does two things. It sets the width of the 2px accent progress bar. It also marks as active the last section whose top is above 35% of the viewport. Below 760px the links are simply hidden, with no replacement menu (`sections.css:16`).
- **Reveal on scroll** (`main.js:30-35`). One IntersectionObserver (`rootMargin 0 0 -10% 0`) adds `.is-in` and then stops watching the element. CSS fades it in and slides it 24px over .8s with the shared easing.
- **Lazy init of sections** (`main.js:55-64`). Each section gets its own observer with a 400px margin. On the first hit it disconnects and starts the section in a microtask, with its own error catch. The hero starts at once (`main.js:71`). `boot()` waits for KaTeX and falls back to the `load` event (`main.js:80-81`).
- **Scrollytelling** (`index.html:90-150`, `sections.css:70-95`, `problem.js:32-80,200-214`).
  - Layout: steps sit in the left column (`min-height: 78vh`, inactive steps at opacity .25). The stage on the right is sticky (`top: 92px`) and holds an SVG map, a data panel and a tooltip.
  - Trigger: one observer with `rootMargin: '-45% 0px -45% 0px'` creates a 10%-tall band in the middle of the viewport. A step that enters the band calls `activate(step)`.
  - Update: `activate` first runs `resetView()` and then the step's function, `STEPS[name]()`. Each step therefore rebuilds the view from scratch, so scrolling backwards works without extra code.
  - Map layers are CSS classes on the SVG (`show-demand`, `show-windows`, `show-edges`), so the transitions stay in CSS (`sections.css:47-67`). The panel is rebuilt for each step with bars, a Gantt chart or a typeset formula.
  - On mobile the stage pins to the top at 34vh.
- **KaTeX** (`main.js:15-27`). Every element with a `data-tex` attribute is rendered in display mode with `throwOnError: false`. If the CDN fails, the raw TeX shows instead, styled with `.tex--raw`. `window.renderTex` is global, so panels can typeset formulas filled in with real numbers (`problem.js:129-133`). The page has 9 formulas.
- **Honesty labels.** The labels are hand-written `.tag` pills in the panel heads:

  | Label | Where |
  |---|---|
  | "real data" | `index.html:173` |
  | "illustrative" | `index.html:270` |
  | "real output" | `index.html:277` |
  | "official example" | `index.html:322` |
  | "simulated" | `index.html:334` |

  Prose notes add to them (`index.html:236,378`), and the README states the policy (`README.md:76-84`). Nothing enforces the labels. All label types look the same, and the page never explains what they mean. The hero, the scrolly, the R201 numbers taken from the paper and the T(n) panel have no label. `research.js:74-81` adds a better device: a "data as of" date that links to the snapshot JSON.

## 3. Visualization modules

| Module | What it renders | Technique | Animation | Interaction |
|---|---|---|---|---|
| `hero.js` | Real n1094 customers and "petal" sweep routes | Canvas 2D (pixel ratio capped at 2) | rAF loop: grow 7s, hold, fade, then a new sweep angle. Pauses when off screen; a single static frame under reduced motion (55-103) | none |
| `map.js` `MapView` | Grid, edges, nodes sized by √q, time-window arc rings, depot, routes, candidate routes | SVG in layered `<g>` groups (17-28) | Routes draw in through `pathLength=1` and a staggered dashoffset (95-110) | Tooltip on hover and keyboard focus, flips to stay in view (62-86) |
| `problem.js` | 7 steps. Panels: demand stack, time windows, live TeX, load bars, Gantt | SVG and DOM | A truck moves along the route, synced to a cursor on the Gantt (166-198) | scrolling |
| `dataset.js` | 4 real instances: canvas scatter coloured by window centre, SVG histogram, stats, R201 bars | Canvas, SVG, DOM | "Play the day" scrubber (9s per day), autoplays when in view (134-161) | tabs, slider |
| `search.js` | Live simulated annealing: routes, candidate move coloured by verdict, KPIs, K/D step chart | SVG | Replays a precomputed run at 30 iterations/s × 1/3/8. The chart reveals through a growing `clipPath` (107-133) | play, restart, speed |
| `prechallenge.js` | Seeded "anytime race", solver terminal, T(n) slider | SVG, `<pre>` | Clip reveal over 6.5s; terminal typewriter (110-164) | replay, slider |
| `bks.js` | Lead-time lanes, leaderboard table, score bars, 100-tile mosaic | SVG (fully redrawn each frame, 166) and DOM | One day scrubber drives everything; tiles flash on change (94) | sticky play and range bar |
| `content.js` | Countdown, timeline with an interpolated "Today" marker, status cards, journal | DOM, fed from `site.js` | – | – |
| `solver-architecture.js` | 6-layer graph with curved edges and arrows; built, proposed and unknown styles | SVG | – | A dropdown highlights one path and dims the rest (105-112) |
| `method-flows.js` | Route strings at 3 stages per method | DOM | – | dropdown |
| `loop-graph.js`, `family-round.js` | Research pipeline, matrices, tables from JSON | SVG themed through `--lg-*` variables; native `<title>` tooltips | – | links, toggle buttons |

The model code is pure and separate from the DOM:
- `vrptw.js` holds the model.
- `search.js` is a generator.
- `leadTimes` is exported from `bks.js` so the tests can call it.

**Reusable as-is:**
- `dom.js`: `svg`, `html`, `$`/`$$`, `clamp`, `lerp`, `PALETTE`, `cssPalette`, `reducedMotion`, `inView`, `arcPath`. Switch `fmt` from `en-US` to `de-CH`.
- `rng.js`: `mulberry32`.
- `main.js`: `renderTex`, `initReveal`, `initNav`, `lazy`.

**Reusable as patterns:**
- the scrolly CSS together with `activate`/`STEPS`
- `MapView`, generalised from toy coordinates to projected latitude/longitude
- the `clipPath` progress reveal
- the `site.js` file that holds all editable content

## 4. Quality drivers and weaknesses

**What makes it feel high quality:**
1. **Restrained colour.** The base is blue-grey with a single acid accent, and the accent always means "ours or active": depot, active step, progress bar, current row.
2. **Typography with a clear split.** Mono carries metadata and sans carries content. Headlines are large with tight tracking, and numbers are tabular.
3. **One pattern per chapter.** Each numbered section runs kicker, then headline, then intro, then visual.
4. **Real computation.** Distances are real EUC_2D values, the annealing run is real, and the instance files are real. Formulas show the actual numbers.
5. **Disciplined motion.** One easing curve, autoplay only when in view, pause when off screen, reduced-motion fallbacks and lazy init.
6. **Trust.** Honesty labels on the visuals.
7. **Robustness.** KaTeX fallback, a try/catch per section, seeded randomness and tested model code.

**Gaps a new site can beat:**
- **Dark only, and the tokens are incomplete.** This is risky on a bright jury projector. Add a light theme with complete tokens, including canvas colours.
- **No real geography.** CST needs a Swiss and Zurich basemap, either MapLibre/Leaflet or a pre-projected GeoJSON SVG.
- **Trivial sliders.** The only sliders are T(n) and two time scrubbers. There is no multi-parameter model, sensitivity analysis, break-even view or baseline-vs-scenario comparison.
- **No diagram of the physical flow.** The research DAG is the closest thing.
- **No live backend.** All data is static or a JSON snapshot.
- **Manual honesty labels** with one neutral style.
- **Accessibility gaps.** The mobile nav disappears. Tabs set `role=tab` but have no `aria-selected` and no arrow-key support (`dataset.js:38`). Charts have no table alternative. Verdicts are shown only in red and green.
- **Slow start.** `boot()` can wait for the window `load` event (`main.js:80-81`), so interactivity starts late.
- **No URL state.** Nobody can share a link to a slider scenario.
- **Mixed languages** (index in English, research page in German). `research.css:5-8` also restyles h1–h3 globally.
- **Deploy uploads the whole repo root**, including tests, scripts and a PDF.

## 5. Proposed CST section map

**Funicular numbers derived from the specs.** These should carry a "derived" label.
- 36 km/h = 10 m/s, so one container every 2s means one container every 20m.
- Throughput is 1,800 pallets per hour, or 12,600 in the 22:00–05:00 window.
- About 2,500 pallets are in the tube at once on 50 km.
- Transit takes about 83 minutes.

| # | Section | Purpose | Visual | Interaction | Adapt from |
|---|---|---|---|---|---|
| 0 | Hero | Hook. Live headline: CHF per pallet for the truck vs CST | Canvas: consolidation hub → tube → Zurich hub, pallets streaming at the true cadence (time-compressed), fanning out into last-mile routes | Ambient; pauses when off screen | `hero.js`, `.hero__stats` |
| 1 | The problem | Congestion, emissions, night ban, 07:00 deadline | 3 cards with one hard number each | reveal | `index.html:60-80` |
| 2 | The givens | Show the whole data pack with unit, source and label | Tabs: cost rates, surcharges, hub rents, handling, funicular, emissions. Derived figures as KaTeX formulas | Tabs, filter. Hover shows which cost term uses the value | `dataset.js` tabs, `.data-stats`, `.gen`, `.chips` |
| 3 | Baseline: direct truck | Build up the reference cost step by step | Scrollytelling on a map: load → drive → night-ban departure → growing stacked cost bar → CO₂. Gantt of the night | scrolling | `problem.js` (`STEPS`, trigger band, `runTruck` and Gantt cursor, live-TeX panel) |
| 4 | Constraints | Make the time rules visible | 24h clock dial with arcs: >3.5t ban (22–05), 07:00 deadline, funicular and hub hours | Scrub or "play the night"; vehicle classes light up when they may drive | `arcPath`, the `dataset.js` scrubber and cursor |
| 5 | The CST chain | Walk the chain leg by leg | Map and a Sankey-style flow band (pallets per night per leg, where cost accrues); animated pallet stream | scrolling | `problem.js`, `MapView` layers, draw-in |
| 6 | Graph model | Show locations and flows as a graph | Network of hubs, portals and customers. Edges carry mode, distance, time and capacity | Hover for attributes, toggle modes, choose a shipment to compare the truck path with the CST path | `solver-architecture.js` (curved edges, select-and-dim), `--lg-*` theming |
| 7 | Data model | Show the normalised SQLite schema | ER diagram. Click a table to see its columns and sample rows. Terminal shows the SQL view that feeds the cost model, labelled "real output" | click | `prechallenge.js` terminal, `.lb` |
| 8 | **Live cost model** | Centrepiece for the jury | KaTeX formulas for C_truck and C_CST per pallet, re-typeset with live values. KPI tiles (CHF per pallet for both, Δ, CO₂). Stacked comparison of cost parts. Tornado chart (±20% per input). Break-even chart over volume | Sticky slider bar for volume, energy and diesel prices, wages, rent, handling, utilisation, last-mile mix, distance. State saved in the URL hash; "reset to data pack" | `.bks__controls`, `.kpi`, `.cmp` (R201), `.slider`, `renderTex` (`problem.js:129-133`) |
| 9 | VRP routing (last mile) | Real routes from the Zurich hub with a mixed fleet (van, e-truck, e-cargo bike), all before 07:00 | Map routes, a Gantt per vehicle, K/km/CO₂ plus a replay of solver improvements | play/speed; choose a vehicle | `MapView`, `search.js` replay and chart, `vrptw.js` `evalRoute` (extend with vehicle types) |
| 10 | Verdict | Compare baseline and CST at the current slider state | Side-by-side KPIs. Customer mosaic coloured by the cheaper option | Follows the sliders | `bks.js` mosaic, `.sb` bars |
| 11 | Method, sources, team | Provenance | Data-pack version, "as of" date, journal | – | `content.js` and `site.js`, `research.js` date |

**Cross-cutting recommendations:**
- **Labels driven by the data.** Every value carries `{value, unit, source, kind: given|assumption|derived|solver-output|illustrative}`. Components render a colour-coded tag, explained in a legend.
- **Cost model as a pure ES module, like `vrptw.js`.** It re-evaluates on every `input` event, which takes under 1ms. The SQLite backend serves the data pack and the routes through a small API, with a committed JSON snapshot as the fallback for GitHub Pages.
- **Light and dark tokens from day one.**

## 6. Testing and deployment

**Tests** use `node:test` with no dependencies (`package.json:9`). There are 15 tests:
- `vrptw.test.js` (10 tests) covers:
  - EUC_2D rounding
  - waiting when early, infeasible when late
  - capacity and horizon limits
  - the lexicographic objective
  - the toy reference solution (3 ; 301)
  - the seeded annealing run, which accepts only feasible solutions and reaches (3 ; 301)
  - T(n) and the output format
  - the `.vrp` parser
  - consistency between the data files and `index.json` (87-95)
- `bks.test.js` (2 tests) checks the official scoring (17/8/5) and that no bonus is given before day 30. It imports a visualization module in Node, which works because the DOM is only used inside functions.
- `loop-graph.test.js` (3 tests) renders the SVG against a 6-line fake DOM (5-12), counts elements by class, and checks that the CSS defines the tokens.

There are no browser, E2E, visual or accessibility tests.

**Gotcha:** `npm test` (`node --test tests/`) passes on Node 20 in CI but **fails on local Node 26** with "Cannot find module …/tests". `node --test tests/*.test.js` passes 15/15.

**GitHub Pages** (`.github/workflows/pages.yml`):
- It runs on push to `main` and on manual dispatch.
- Permissions are `contents: read`, `pages: write` and `id-token: write`. The concurrency group `pages` cancels runs in progress.
- Job `test` runs checkout@v4, setup-node@v4 with Node 20, then `npm test`.
- Job `deploy` needs `test` and runs in the `github-pages` environment. It uses configure-pages@v5, upload-pages-artifact@v3 with `path: .` (the whole repo) and deploy-pages@v4.
- `.nojekyll` sits at the root.

For CST: keep this pipeline, but upload only a `site/` folder. Add a Playwright smoke test that moves a slider and checks that the cost per pallet changes.
