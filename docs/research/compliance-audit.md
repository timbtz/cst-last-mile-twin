# Compliance audit: handbook and pitch deck vs. the prototype

Checked on 2026-12-04 against `CST_Case_Handbuch_START_Hack_2026_DE.pdf` (9 pages) and `CST_Case_Pitch_START_Hack_2026_EN.pdf`
(10 slides), the live app (`web/index.html`, section ids below) and the API (`cst/api.py`).

Status: **done** = visible in the app with live numbers · **partial** = the data or model exists but the item is not answered
explicitly, or only for one case · **missing** = not in the app.

The column "Before" is the state at the start of this pass; "Now" is the state after the frontend work of this pass
(new sections `#case`, `#formulas`, `#questions`, `#operations`, `#pilot`). Items that need backend work stay open and are listed at the end.

## 1. Leitfrage and scenario (handbook §1, §3; pitch slides 5–6)

| # | Requirement | Before | Now | Where | What is missing |
|---|---|---|---|---|---|
| 1.1 | Leitfrage: last mile from the city hub so the whole chain competes per pallet, in cost **and** time | done | done | hero KPIs, `#chain`, `#cost`, `#verdict`; `POST /api/evaluate` | – |
| 1.2 | Delivery area in a Swiss city | partial | done | `#case` (WHO), `#routing`; `GET /api/cases`, `GET /api/scenario/{case}` | Before: area only implied by the routing map |
| 1.3 | Product groups | partial | done | `#case` (WHO): pharma, vaccines 2–8 °C, bakery, fruit & veg, grocery retail | Before: only in docs/research |
| 1.4 | Target customer segments | partial | done | `#case` (WHO): pharmacies, bakery branches, restaurants, supermarkets, with counts, pallets/day, drop size and origin labels | – |
| 1.5 | Why the product groups fit the hub model | missing | done | `#case` (WHO, "why it fits" line per shipper) | Reasoning is ours (labelled assumption) |
| 1.6 | Handbook example: bakery chain, 10 shops, 2 pallets, before 07:00 | done | done | cost model base case (20 EUP/day, 10 stops, deadline 07:00) | – |
| 1.7 | Example step 2: a fruit & veg wholesaler joins; chilled + ambient on one tour | partial | partial | `#routing` bundles all four shippers (refrigerated e-vans); `#questions` bundling card | No separate-vs-bundled comparison endpoint (see 2.3) |

## 2. The six business questions (handbook §3)

| # | Question | Before | Now | Where | What is missing |
|---|---|---|---|---|---|
| 2.1 | **Break-even**: pallets per stop, distance between stops, daily volume at which the extra handling is recovered | partial (volume curve only) | done | `#questions` → three charts + answer sentence; `POST /api/breakeven` | – |
| 2.2 | Main haul: maximum main-haul cost per pallet | done | done | hero, `#cost` KPI, `#formulas`, `#questions` (per scenario and routed portfolio) | Portfolio X_max for the retail/Coop cases needs a solver run (button) |
| 2.3 | Bundling effect: cost per pallet as more shippers join | missing | partial | `#questions` bundling card: separate direct trucks vs one bundled chain from `route.portfolio.segments` | `POST /api/scenario/{case}/bundling` (step-by-step curve) does not exist yet; the card says so |
| 2.4 | Hub location: city-edge vs in-city hub, set-up and cost per pallet | partial (table behind a button in `#routing`) | done | `#questions` hub card (bars: in the city vs city edge vs combined); `POST /api/scenario/{case}/hubs` | Hub rent by location is not varied per candidate hub (last-mile cost only) |
| 2.5 | Load unit (EUP, roll container, micro-hub box) and the cost of unloading the CST container | missing | done | `#questions` load-unit card; `GET /api/data/handling_rate`, `handling_cost_component`, parameter `handling.cst_container_unload_chf` | Micro-hub box cost is an assumption without a data-pack rate |
| 2.6 | Willingness to pay: who pays a premium (tight windows, zero-emission, night delivery, no city storage); shippers vs receivers | missing | done (hypotheses) | `#questions` WTP matrix, anchored on `GET /api/data/surcharge` | No interviews; every cell is labelled hypothesis |
| 2.7 | Additional revenue sources (returns, empties and load-carrier management, hub-space rental, municipal services) | missing | partial | `#questions` revenue list; complementary area from `hub_reference_build` | Not quantified in CHF per pallet, except rentable area |
| 2.8 | Public benefit in numbers cities can use (fewer trucks, less noise, fewer emissions) | partial (verdict box) | done | `#questions` public-benefit strip, `#pilot`; results CO₂e, truck count, km | Noise is qualitative only |

## 3. Deliverables (handbook §3)

| # | Deliverable | Before | Now | Where | What is missing |
|---|---|---|---|---|---|
| 3.1 | Transparent TCO per pallet, hub model vs road, incl. max main-haul cost | done | done | `#cost` breakdown, `#formulas` | – |
| 3.2 | Lead-time (Durchlaufzeit) comparison | done | done | `#chain`, `#cost` schedule, `#formulas` step 5 | – |
| 3.3 | Operating concept: vehicles, intervals, tours, staff and shifts over a typical day | partial (routes on the map, no staffing) | done | `#operations`: shift chart per vehicle, drivers and hub staff per hour; `POST /api/scenario/{case}/route` | Hub staff per hour is derived from handling minutes (assumption), not simulated; breaks are not scheduled |
| 3.4 | Revenue hypotheses: WTP matrix + additional revenues | missing | done / partial | `#questions` | See 2.6, 2.7 |
| 3.5 | Pilot proposal: where, how long, cost, KPIs, partners | missing | done | `#pilot` | Partners are proposals, nobody has been contacted |
| 3.6 | Working prototype | done | done | whole app | – |

## 4. Rules and definitions (handbook §5)

| # | Rule | Before | Now | Where | What is missing |
|---|---|---|---|---|---|
| 4.1 | All values per Euro pallet | done | done | everywhere (CHF/EUP); roll container = ½ EUP | – |
| 4.2 | CST container = 1 EUP or 2 roll containers | done | done | parameters `funicular.eup_per_container`, `funicular.roll_containers_per_container`; `#questions` load unit | – |
| 4.3 | System boundary from the consolidation hub; distance justified (CST reference ≈ 50 km) | done | done | `#sources`, `#case` (HOW); `geo.road_distance_km` 70 km, `geo.funicular_distance_km` 62 km | Justification of 62/70 km vs the 50 km reference is one line |
| 4.4 | Main haul as a variable; show the maximum | done | done | X_max everywhere | – |
| 4.5 | Every handling step counts; unloading the CST container is its own step | done in the model, not shown | done | `#case` (HOW diagram with +1/+1 handling), `#formulas`, breakdown segments `container_unload` and `handling_dist` | – |
| 4.6 | Data vs assumptions separated; one cost basis stated | partial | done | origin labels everywhere, `#givens`; basis "full cost" in the constraints catalogue (`one_cost_basis`) and in the `#questions` load-unit note, with market prices shown for comparison | – |
| 4.7 | Sensitivity (pallets per stop, hourly wage, daily volume) | partial (tornado, volume curve) | done | `#cost` tornado + sliders `demand.pallets_per_stop`, `labour.wage_index`; `#questions` break-even charts | – |
| 4.8 | Today's vehicles and rules: driver hours, night and Sunday ban, city delivery windows | done | done | `#constraints` (catalogue + vehicle matrix), `#case` (WHEN) | Sunday ban is listed but not modelled (weekday model) |

## 5. Prototype (handbook §6, pitch slide 7)

| # | Part | Before | Now | Where | What is missing |
|---|---|---|---|---|---|
| 5.1 | Cost model (required): jury changes pallets per stop or hourly wage and sees the effect at once | partial (no such sliders in an open group) | done | `#cost`: "Jury knobs" group open by default | – |
| 5.2 | Routing (one of two): tours from the hub with time windows and capacities | done | done | `#routing` (PyVRP, multi-trip, mixed fleet, hour-of-day speeds) | Straight-line × 1.3 distances, no road-network matrix |
| 5.3 | Simulation (one of two): flows, waiting, bottlenecks, staff over a day | missing | missing (not required, routing is chosen) | – | No SimPy model; `#operations` gives a deterministic day profile instead |
| 5.4 | Digital twin (bonus): live view, demand peak, funicular outage | partial | partial | hero map, `earth.html`, scenarios in `#cost` (road works, prices) and `POST /api/network` | No funicular-outage or demand-peak scenario button |

## 6. Pitch contents and jury criteria (handbook §7, pitch slide 9)

| # | Item | Before | Now | Where |
|---|---|---|---|---|
| 6.1 | Chosen scenario: area, product groups, segments | partial | done | `#case` |
| 6.2 | TCO per pallet incl. max main haul; lead time per pallet | done | done | `#cost`, `#chain`, `#formulas` |
| 6.3 | Bundling effect | missing | partial | `#questions` |
| 6.4 | Operating concept: vehicles, tours, staff, a typical day | partial | done | `#operations` |
| 6.5 | WTP matrix and additional revenues | missing | done / partial | `#questions` |
| 6.6 | Minimum viable pilot | missing | done | `#pilot` |
| 6.7 | Economic validity 35 % (plausible, handling realistic, transparent, sensitivity, X_max derived, lead time) | done | done | `#cost`, `#formulas`, `#questions` |
| 6.8 | Feasibility 25 % (traffic, labour law, vehicles, staff, shifts) | partial | done | `#constraints`, `#operations` |
| 6.9 | Prototype quality 15 % | done | done | – |
| 6.10 | Innovation 15 % | partial | partial | micro-hubs, Coop rail benchmark, vaccine surge; additional revenues only qualitative |
| 6.11 | Pilot quality 10 % | missing | done | `#pilot` |

## Summary

44 items. Before this pass: 16 done · 16 partial · 12 missing. After this pass: 37 done · 6 partial · 1 missing (3.4 and 6.5 count as done for the WTP matrix; their revenue part is partial, see 2.7).

Missing: 5.3 simulation (SimPy), which is optional because routing is the chosen "one of two".

Partial after this pass, with what is still open:

1. **Bundling** (1.7, 2.3, 6.3): `POST /api/scenario/{case}/bundling` does not exist. The UI shows the two end points from the routed portfolio (each shipper alone vs all bundled) and switches to the step-by-step curve as soon as the endpoint appears in the OpenAPI document.
2. **Additional revenues** (2.7, and with it 3.4 / 6.5): listed with data-pack anchors, not quantified in CHF per pallet.
3. **Digital-twin scenarios** (5.4): no funicular-outage or demand-peak scenario.
4. **Innovation** (6.10): micro-hubs, the Coop rail benchmark and the vaccine surge are there; revenue models are qualitative.

Smaller gaps inside items counted as done:

- Hub location (2.4): the rent difference between city and city-edge hubs is not applied per candidate hub; only last-mile cost differs.
- Rules (4.8): the Sunday ban is listed but not modelled (weekday model); driver breaks are not scheduled explicitly.
- Operating concept (3.3): hub staff per half hour is a derived rule (pallets staged × two handling steps × minutes per step), not a simulation.
- Routing (5.2): straight-line × 1.3 distances, no road-network matrix.
- WTP matrix (2.6) and pilot partners (3.5): hypotheses and proposals; nobody has been interviewed or contacted.
- Mobile layout: the fleet controls in `#routing` overflow at 390 px (not part of this pass).
- Routed answers for the retail and Coop cases need a first solver run (button in the UI; 20–60 s).
