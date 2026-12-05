# CST last-mile twin

Our entry for the **Cargo sous terrain (CST) case at START Hack Zurich 2026**.

> Design the last mile so the whole chain beats the direct truck per pallet, in cost and in time.
> Then tell us the most our main haul may cost per pallet.

We model one full delivery day for the Zurich agglomeration (1,106 business sites, about 15,100 pallets), solve it
twice with the same routing model, once as today's trucks and once as the CST chain, and derive what the tunnel
may cost from the difference.

| | Today, truck only | CST chain, before the tunnel |
|---|---|---|
| Cost per pallet | CHF 35.11 | CHF 27.05 |
| Driver shifts a day | 1,288 | 675 |
| Kilometres on the road a day | 93,429 | 15,093 (8,927 last mile + 6,166 trucks to the hubs) |
| CO₂ a day | 92.0 t | 9.3 t |

The CHF 8.06 a pallet in between is CHF 36.6 m a year. Over the chosen 44.5 km line that pays for a tunnel of
**CHF 12.6 m per km** (40 years at 4%, 1.5% upkeep). These are model results on our own demand assumptions, not
CST figures; the section [Assumptions and limits](#assumptions-and-limits) lists what they rest on.

## Contents

1. [The case and what it asks for](#1-the-case-and-what-it-asks-for)
2. [Our approach, step by step](#2-our-approach-step-by-step)
3. [Data engineering](#3-data-engineering)
4. [The routing model (PyVRP)](#4-the-routing-model-pyvrp)
5. [Choosing the line: 21,324 options](#5-choosing-the-line-21324-options)
6. [The money](#6-the-money)
7. [Where each handbook question is answered](#7-where-each-handbook-question-is-answered)
8. [Run it](#8-run-it)
9. [Repository layout](#9-repository-layout)
10. [Assumptions and limits](#assumptions-and-limits)

## 1. The case and what it asks for

CST is a three-part freight chain: a consolidation hub outside the city, a freight funicular as main haul (one
container every 2 seconds, 1,800 an hour per direction, 60,000 a day, 36 km/h), and distribution hubs in the city.
Our part is the last mile from the distribution hub to the customer. The chain has two more handling steps than a
direct truck, and the last mile has to earn them back.

The handbook is specific about what is given and what is not:

| Given by CST (data pack) | Left to the team |
|---|---|
| Truck cost rates and surcharges for the road benchmark | Delivery area and hub location |
| Vehicle cost rates, vans and trucks, diesel and electric | Volumes and delivery profiles (from public data) |
| Hub rents by location, new-build costs of two reference hubs | E-cargo-bike costs |
| Handling rates, staff cost per hour | Container unloading, chilled handling, all handling times |
| Funicular specification | Hub operating hours and equipment |
| Emission factors | **The main-haul cost: no number is given; we derive what it may cost** |

It asks six business questions (break-even, main haul, bundling, hub location, load unit, willingness to pay), four
deliverables plus a working prototype, and it weights the jury's score: economic validity 35%, practical
feasibility 25%, prototype 15%, innovation 15%, pilot 10%. Two rules shaped our build: keep CST data and own
assumptions clearly apart, and let the jury change an assumption and watch the number move.

## 2. Our approach, step by step

Each step names the handbook requirement it serves and the assumption we had to make.

| # | Step | What we did | Our assumption |
|---|---|---|---|
| 1 | **Scope** (handbook: choose your own area) | City of Zurich plus 26 contiguous municipalities. No standalone cities, no private homes. | The agglomeration is the area one city line can serve. |
| 2 | **Demand** (volumes are not supplied) | Four B2B groups on 1,106 real sites: food retail, gastro/hospitals/canteens, non-food retail, B2B industry/office/pharma. | Pallets a day per group come from a canton estimate, scaled to the area by population (49%) or jobs (60%). Locations are real, volumes per site are rules. |
| 3 | **Delivery profiles** (windows, service times) | Each group has a window, a service time, a pallet weight and a temperature class; 1,666 pallets of returns and 1,928 of outbound freight ride back. | Windows and return shares per group, stated in `cst/pitch.py`. |
| 4 | **Where freight comes from** | Four approaches: west 58%, north-east 18%, north 12%, south 12%. Food retail follows each chain's distribution centre. | No origin table is published for Zurich. Shares are estimated from 2024 heavy-vehicle counts on the approaches, shifted west. |
| 5 | **Today** (road benchmark) | Every carrier group runs its own diesel trucks from its approach, solved with the same routing model and windows. | One truck fleet per carrier and approach; night ban for heavy vehicles, fresh food exempt. |
| 6 | **The line and its hubs** (handbook: hub location) | 15 candidate hubs, one tunnel line without branches, 11 ways to anchor it: 21,324 lines screened, the best routed in full. | Nine of the 15 candidates are our own placements. |
| 7 | **A CST day** (operating concept) | The same stops served from four city hubs by electric trucks, vans and cargo bikes, in two shifts, with reloads. | Fleet mix and shift bands; cargo-bike costs. |
| 8 | **Main haul** (the core question) | Truck cost minus chain cost is the margin; divided by tunnel length it is what a kilometre may cost. | The whole tunnel is charged to Zurich's own pallets. |
| 9 | **Over time** | Yearly cost of both systems under road-cost growth, a CO₂ price and financing terms, with sourced reference points. | Our chain grows 1% a year with wages. |

The pitch page walks through these steps in this order.

## 3. Data engineering

Nothing in the model is typed in by hand without a label. There are three pipelines, and every one of them is a
script that can be rerun.

```
CST data pack (9 CSV tabs) ──▶ cst/parse.py + cst/ingest ──▶ data/cst.db (SQLite, 20 tables) ──▶ cost model, API
OpenStreetMap, Kanton Zürich ──▶ scripts/geo, scripts/opendata ──▶ web/data/geo/*.json ──▶ demand sites, maps
data/cst.db + sites ──▶ cst/pitch.py (PyVRP) ──▶ web/data/pitch.json ──▶ the pitch page
```

### 3.1 The data pack becomes a database

The data pack is nine spreadsheet tabs with merged headers, Swiss number formats and ranges in text.

- **`cst/parse.py`** finds each table by its header text, not by cell position, and parses `82,000`, `7.28%` and
  `1.50–2.50`. Every value keeps its sheet and cell reference.
- **`cst/ingest/datapack.py`** has one extractor per table: vehicles, surcharges, rents, reference hub builds,
  handling, funicular, staff, emissions. **`cst/ingest/mobitool.py`** adds emission factors from mobitool v3.1.
- **`cst/schema.sql`** is a normalized schema of 20 tables: sources, parameters, vehicle types, surcharges, hub
  rents, handling rates, emission factors, regulations, equations, constraint rules, the network graph (nodes and
  edges), shippers, demand, scenarios, and an ingest log.
- **`tests/test_datapack.py`** reproduces the data pack's own example calculations from the database.

### 3.2 Every value carries its origin

| origin | meaning |
|---|---|
| `cst` | From the CST data pack. `source_ref` gives the sheet and cell, e.g. `2_Fahrzeugkosten!H8`. |
| `derived` | Computed by a registered equation from other values. |
| `research` | From a public source, cited. |
| `assumption` | Ours. Shown as an assumption in the UI and carried with a low and a high value. |

This is the handbook's rule "keep CST data and own assumptions apart" enforced in the schema. Assumptions live in
`cst/assumptions.py`, each with a range; equations live in a registry (`cst/equations.py`) that the model lab
renders next to the numbers they produce.

### 3.3 Demand from open geodata

- **`scripts/geo/build_agglo.py`** builds the delivery area: 27 municipality boundaries (Kanton Zürich) and 656
  large sites from OpenStreetMap (supermarkets by chain, malls, DIY and furniture stores, hospitals, campuses).
- **`scripts/opendata/`** adds Stadt Zürich open data: the register of 3,488 licensed gastronomy outlets,
  pharmacies, employment, population, traffic counts.
- **`cst/pitch.py: build_sites()`** turns these into 1,106 delivery sites: supermarkets weighted by chain format,
  restaurants grouped into 400 m delivery zones, 46 assumed B2B clusters (20 industrial plots in the city, one per
  municipality), named sites such as the wholesale market and the air cargo terminal. Each group is then scaled to
  its target volume.
- **`assign_streams()`** gives every site the approach its freight arrives on: by distribution centre for food
  chains, by a deterministic share split for the rest.

### 3.4 Real roads for the map

- **`scripts/geo/build_street_routes.py`** routes each of the 675 solved tours on OpenStreetMap streets (OSRM) and
  stores them as encoded polylines. It also reports the gap between model distance and street distance: 8,926 km
  modelled against 10,177 km on streets, 14% more.
- **`scripts/geo/build_truck_corridor.py`** routes the six motorway approaches the status-quo trucks use.
- Responses are cached under `data/raw/geo/`, so a rebuild only asks for what changed.

### 3.5 Tests

`uv run pytest -q` runs 110 tests: data-pack numbers reproduced, equations against the model, the API, routing,
the geodata, and the pitch demand model (segment targets hit, sites inside the area, stream shares hold, the tunnel
is one line).

## 4. The routing model (PyVRP)

`cst/routing.py` is one model used for both worlds: today's trucks and the CST last mile. Using the same solver,
the same stops and the same windows on both sides is what makes the comparison fair.

### 4.1 Node representation

| Element | In PyVRP | Notes |
|---|---|---|
| **Hub or truck origin** | Depot | Several depots in one model: the solver decides which hub serves which customer. |
| **Customer site** | Location, with one or more clients on it | A site's demand is split into **orders**: a 9.5-pallet supermarket drop becomes a few vehicle-sized orders at the same address, in half-pallet (roll-container) steps. Service time is shared across the orders. |
| **Returns and empties** | Pickup on the delivery client | Simultaneous delivery and pickup: the pallets come back on the same tour. |
| **Outbound freight** | Pickup-only client (delivery 0) | Collected in lots of at most 12 pallets. |
| **Reload** | The vehicle's own depot as reload depot | Multi-trip: a vehicle returns, reloads and goes out again within its shift (up to 10 times). |
| **Vehicle** | Vehicle type per fleet type and depot | Own capacity, cost rates, shift window, shift length, speed profile. |
| **Road** | Edge per pair of locations, per speed profile | Distance and duration. Trucks, vans and cargo bikes see different travel times on the same edge. |

### 4.2 Load, time and cost

- **Load is a vector of three dimensions**: pallet space (in millionths of a pallet), weight in kg, and refrigerated
  pallet space. A chilled order consumes refrigerated space, and only a vehicle with a refrigerated body has any.
  That is how chilled and ambient goods share one tour without a separate rule.
- **Time windows** per client, in seconds after midnight, with a service duration per order.
- **Cost is what the data pack gives**: CHF per km and CHF per hour per vehicle, converted to micro-CHF per metre
  and per second so integer arithmetic keeps six significant digits.
- **Travel time**: great-circle distance × 1.3 at a profile speed; on long legs the first and last 8 km run at city
  speed and the rest at motorway speed. The matrix can be replaced by an OSRM matrix of the same shape.

### 4.3 Rules built into the model

- **Night ban**: heavy vehicles may not drive 22:00 to 05:00; their shift window is clipped unless every order in
  the solve qualifies as exempt fresh food.
- **Driver shifts**: one route is one shift of at most 9 hours; CST runs an early (04:00–14:00) and a late
  (10:00–20:00) band.
- **Mixed fleet**: electric 18 t trucks, refrigerated trucks, vans, refrigerated vans, cargo bikes.
- **Optional stops**: a stop can carry a prize and be skippable, which the model lab uses for "which customers are
  worth serving".

One solver detail mattered: with costs in micro-CHF, PyVRP's default penalty cap is far too low to push a solution
back to feasibility, so we raise it. Without that the solver returned infeasible plans.

### 4.4 The two solves

| | Today | CST |
|---|---|---|
| Depots | The four approach origins | The hubs on the line |
| Jobs | 23 separate solves, one per carrier group and approach (no bundling across carriers) | One multi-depot solve over all 1,250 stops |
| Fleet | Diesel 18 t trucks, vans for pharma | Electric trucks, vans, cargo bikes, two shift bands |
| Result | 1,288 shifts, 93,429 km | 675 shifts, 8,927 km, every stop served in its window |

The difference between "23 fleets that cannot share" and "one fleet that can" is the bundling effect, measured
rather than assumed.

## 5. Choosing the line: 21,324 options

The tunnel is **one line without branches**. A hub is a shaft down to it; freight enters at any hub and leaves at
the one nearest the customer.

- **15 candidate hubs**, lines of one to four hubs: 1,940 hub sets.
- **11 ways to anchor the line**: at the edge of one approach (that stream rides the tunnel from its origin), at
  two approaches (one at each end), or at none (a city-only line that every approach reaches by truck).
- Streams without a tunnel reach the line by semi-trailer at the nearest hub; that cost is part of the chain.

Routing all 21,324 lines in full is not feasible, so the search has two stages:

1. **Screen.** Ten hub sets spread across the range are routed with PyVRP. A linear fit of last-mile cost against
   pallet-kilometres from the nearest hub (R² 1.00 on those ten) estimates every other line.
2. **Route.** The best lines per anchoring, 28 hub sets in all, are routed in full; the winner is routed again for
   longer.

**The metric**, chosen so no tunnel price has to be assumed first:

```
margin a day      = truck cost for the whole demand − our chain's cost (no tunnel)
can pay per km    = margin a year ÷ (tunnel km × yearly cost factor of one franc of tunnel)
```

| Line | Tunnel | Margin a day | Can pay per km |
|---|---|---|---|
| **Suhr / Buchs → Schlieren – Zentrum Süd – Zürich HB – Oerlikon** | 44.5 km | CHF 122,070 | **CHF 12.6 m** |
| Suhr / Buchs → … – Flughafen → Embrach (two ends) | 57.3 km | CHF 137,642 | CHF 11.0 m |
| Suhr / Buchs → … – Wallisellen → Winterthur (two ends) | 59.6 km | CHF 142,460 | CHF 10.9 m |
| Winterthur → Flughafen – Oerlikon – Zürich HB – Schlieren | 30.4 km | CHF 34,423 | CHF 5.2 m |
| City only: Schlieren – Zürich HB – Oerlikon – Ost | 18.2 km | CHF 15,285 | CHF 3.8 m |

The west start wins because 58% of the pallets arrive there and their trucks drive furthest today. A second
approach tunnel adds margin, but not enough per kilometre.

## 6. The money

- **On the route**: CHF 27.05 against CHF 35.11 a pallet, CHF 36.6 m a year, before any tunnel cost.
- **The tunnel**: the line can pay CHF 12.6 m per km. At the CHF 33 m per km we derive from published figures for the first section,
  the chain is CHF 13.11 a pallet dearer than the truck today, on Zurich's volume alone.
- **Over time**: with road cost growing 1.5% a year (the Swiss transport cost index since 2016) and 40-year
  financing at 4%, the system does not pay for itself. It does once road cost grows 2.1% a year, or when financed
  over the tunnel's life at public rates. A CO₂ price moves the result little: the saving is about 24,800 t a year.

Every one of these inputs is a lever on the page, with sourced reference points next to it.

## 7. Where each handbook question is answered

| Handbook question | Where |
|---|---|
| Main haul: up to what cost per pallet does the chain stay competitive? | Pitch slides 09–12; §5 and §6 above |
| Hub location: city edge against in the city | Pitch chapter 06, the line search; §5 |
| Bundling: what happens when more shippers share a tour? | Pitch chapter 08 (one truck, 8 stops, 6 shippers against 10 tours today); §4.4 |
| Load unit and the cost of unloading the CST container | Orders in half-pallet steps (§4.1); handling steps in the chain cost |
| Break-even, willingness to pay, the pilot | The model lab (`/lab.html`) |
| Operating concept: vehicles, tours, staff, shifts over a day | Pitch chapter 07, a solved day on real streets |
| Public benefit in numbers | −84% road kilometres, −90% CO₂ (pitch slide 09) |

## 8. Run it

```bash
uv sync                                   # Python 3.12 (FastAPI, PyVRP)
uv run python -m cst.db                   # data pack CSVs -> data/cst.db
uv run uvicorn cst.api:app --port 8651    # site and API on http://127.0.0.1:8651
uv run pytest -q                          # 110 tests
```

Pages:

- **`/`** the pitch: a scroll walkthrough over one map. Arrow keys, Page Up/Down and Space move slide by slide.
- **`/lab.html`** the model lab: every assumption, equation and live lever.
- **`/deck.html`** and **`/map3d.html`**: a short slide deck and a 3D map view.

Rebuild the pitch model after changing an assumption in `cst/pitch.py`:

```bash
uv run python scripts/geo/build_agglo.py            # area and sites from OpenStreetMap
uv run python -m cst.pitch                          # demand, both solves, line search -> web/data/pitch.json (about 12 min)
uv run python -m cst.pitch --quick                  # short solver runs, to check the pipeline
uv run python scripts/geo/build_street_routes.py    # tours on real streets, for the map (about 12 min, cached)
```

Docker (`docker build -t cst-twin . && docker run --rm -p 8650:8650 cst-twin`) serves the same site on port 8650.
The image contains the CST data pack; keep it local.

## 9. Repository layout

```
cst/
  parse.py, ingest/      data pack and mobitool -> database, with cell references
  schema.sql, db.py      normalized schema and build
  assumptions.py         everything the data pack does not give, each with a range
  equations.py           equation registry rendered in the UI
  model.py               cost, time and CO2 per pallet; maximum main-haul price; sensitivity
  routing.py             the PyVRP model (§4)
  pitch.py               demand, both solves, line search, economics -> web/data/pitch.json
  design.py, network.py  hub design and network graph for the model lab
  api.py                 FastAPI: data, evaluation, routing endpoints; serves web/
scripts/geo/             area, sites, street routes, truck corridors
scripts/opendata/        Stadt Zürich open data
web/                     no-build ES-module frontend, MapLibre, hand-drawn SVG charts
docs/research/           research notes with sources
tests/                   pytest
```

## Assumptions and limits

- **Volumes are assumed.** Locations are real; pallets per site follow rules scaled to a canton estimate. The
  result moves with them.
- **Approach shares are estimated** from traffic counts, not measured origins. Transit freight through Zurich is
  not in the ranking.
- **Distances are great-circle × 1.3.** Routed on real streets the last mile is 14% longer than modelled.
- **Nine of the 15 hub candidates are our placements**, including two hubs of the winning line. The top five lines
  lie within CHF 0.5 m per km of each other.
- **The tunnel is charged to Zurich's pallets alone.** Other cities on the line would share it.
- **Tunnel cost and financing are assumptions**: CHF 33 m per km is the pre-2025 concept (CHF 3.0 to 3.6 bn for
  about 70 km) less the one third the 2025 cable concept is said to save; 40 years, 4% and 1.5% upkeep are ours.
- **Project status.** In September 2025 CST said the project is not viable under current legal conditions, and
  the Confederation, cantons and the city of Zurich suspended planning.
- **Data.** The CST data pack may only be used for this hackathon, must not be published, and has to be deleted
  after the event. It is tracked in this repository, so the repository must stay private.
