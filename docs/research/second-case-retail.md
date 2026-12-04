# Second case: Coop grocery retail into the City of Zurich

Research for START Hack Zurich 2026, Cargo sous terrain (CST) case. Compiled on 4 Dec 2026.
Data file: `web/data/cases/coop_zurich.json`, rebuilt by `python3 -I scripts/cases/build_coop_zurich.py`.

**Confidence labels.** **H** = primary source that I read (authority, planning document, company). **M** = secondary or trade source, a search-result summary, or a simple derivation from H facts. **L** = our own assumption. Every L value is a tunable parameter.

## 1. Chosen case and why

**Coop: regional distribution centre Schafisheim → 60 supermarkets and 29 convenience shops in the City of Zurich, about 1,250 EUP per delivery day** (about eleven times the pharma case's 112 containers).

Pitch hook: **Coop already runs the CST idea on rails.** Since 26 June 2025 its rail subsidiary railCare brings the Zurich city volume from Schafisheim to a transhipment site at Zürich Hardfeld with three trains a day; trucks only do the last mile. Coop is a main shareholder of CST, its Schafisheim DC is 0.3 km from the planned hub, and a candidate hub plot lies directly west of its national DC in Wangen/Rickenbach.

| # | Fact | Source | Date | Conf. |
|---|---|---|---|---|
| 1.1 | railCare serves the Hardfeld transhipment site "mit drei Zügen pro Tag" since 26 June and avoids "jährlich 58'000 Lastwagenfahrten zwischen ihrem Verteilzentrum in Schafisheim und der Stadt Zürich" | Kanton Zürich, KGL Jahresbericht 2025, p. 5: https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/mobilitaet/mobilitaetsplanung/güterverkehr-und-logistikkozept/kgl_jahresbericht_2025.pdf | 15 Jan 2026 | H |
| 1.2 | Official opening 7 Nov 2025; over 70 city outlets; CO2 −80% against road only; up to 8,100 congestion hours a year saved; last-mile trucks on biodiesel; empties and recyclables return by the same route | https://www.uirr.com/web-news/swiss-coop-opens-zurich-rail-hub ; https://www.bluewin.ch/en/news/why-youll-see-far-fewer-coop-trucks-from-now-on-2952402.html | 7–11 Nov 2025 | M |
| 1.3 | "Coop ist eine Hauptaktionärin der Cargo Sous Terrain AG." CST hub sites under study: Rickenbach/Wangen bei Olten, Härkingen, Neuendorf. The Rickenbach plot "liegt unmittelbar westlich der Coop NVZ" and could get an internal, preferably underground, link | BSB + Partner, Mobilitätskonzept Coop NVZ, ch. 2.5–2.6: https://so.ch/fileadmin/internet/bjd/bjd-arp/Mitwirkung/NVZ_Coop/13-Beilage_8_KNP_NVZ_Coop_Mobilitaetskonzept_Mitwirkungsexemplar.pdf | 30 Jun 2025 | H |
| 1.4 | Schafisheim (opened 22 Jun 2016, CHF 600 m): regional DC with the full range for about 360 outlets in Zurich, north-west and central Switzerland; national frozen DC; bakery with 60,000 t a year; empties centre | https://www.yumda.com/de/news/1150744/lebensmittellogistik-der-superlative.html | 9 Mar 2017 | M |
| 1.5 | Coop 2025: supermarkets (incl. coop.ch) net sales CHF 12.4 bn; 982 supermarkets | https://www.srf.ch/news/wirtschaft/wachstum-an-mehreren-orten-coop-erzielt-2025-umsatzrekord-und-gewinnt-marktanteile ; Keystone-ATS via swissinfo | 2026 | M |

**Candidates.** Only Coop and Migros were researched in depth; the others were ranked from the store counts in `web/data/geo/zurich.json` and not verified further.

| Candidate | Verdict |
|---|---|
| **Coop** | **Chosen.** DCs at two hub locations (Schafisheim, Rickenbach), public volume indicator (58,000 journeys), 89 city outlets in OSM, CST shareholder, real rail benchmark to compare CST against. |
| Migros | Runner-up. The national DCs carry hub names: Migros Verteilzentrum Suhr (dry goods, drinks) and Migros Verteilbetrieb Neuendorf (M, trade press). But Zurich stores are served from the Migros Zürich operations centre at Herdern, inside the city and with its own rail siding (H, KGL report), so the trunk leg CST would replace is already rail to a city site and no public Zurich volume figure was found. 33 Migros + 5 VOI stores in OSM. |
| Denner (28 stores), Aldi, Lidl, Spar | Not researched. No DC at a hub known to us. |
| Galenica pharmacies, Coop Vitality | Already covered by the pharma case. |
| Sprüngli, Brezelkönig, Valora, Volg, Manor/Globus, coffee chains | Not researched: small volumes or few city stores (Volg has none in the city). |

## 2. Supply-chain map

Coordinates are WGS84. Distances are straight lines to the hub coordinates in `web/data/geo/switzerland.json`.

| Tier | Site | Lat, lon | Feeds CST hub | Conf. | Source of position |
|---|---|---|---|---|---|
| Producer | Bell Schweiz AG, fresh meat plant, Dünnernstrasse, 4702 Oensingen (Bell Food Group, majority-owned by Coop) | 47.27911, 7.71646 | hub_neuendorf, 6.2 km (hub_niederbipp, later stage, about 0.9 km) | M | OSM node 12098688689 |
| Vendor | Emmi Schweiz AG, Obertelweg 2, 5034 Suhr (dairy) | 47.36627, 8.07696 | hub_suhr, 2.0 km | H position, L as Coop supplier | geo.admin.ch address search |
| Producer | Coop Produktionszentrum Pratteln, Salinenstrasse 70 (Chocolats Halba, Sunray, wine) | 47.53004, 7.68941 | hub_haerkingen, 25.5 km (not on the first section) | M | OSM way 531434285 |
| Vendor | Swissmill, Sihlquai 306, 8005 Zürich (flour for Coop bread; bulk counter-flow, no CST flow modelled) | 47.39027, 8.52594 | hub_schafisheim in the JSON (destination of the counter-flow), 29 km | M | geo.admin.ch address search |
| National DC | Coop Nationale Verteilzentrale, Wangen bei Olten / Rickenbach (near-food, non-food) | 47.33891, 7.86339 | hub_rickenbach, 0.5 km | H | OSM node 11147902500 |
| Producer | Coop Grossbäckerei Schafisheim (Panofina) | 47.3875, 8.14211 | hub_schafisheim, 0.4 km | H | OSM node 13130355089 |
| Regional DC | Coop Verteilzentrale Schafisheim | 47.3880, 8.1410 | hub_schafisheim, 0.3 km | H | bus stop "Schafisheim, Coop" (geo.admin.ch) |
| Rail operator | railCare AG, Härkingen | 47.31728, 7.81142 | hub_haerkingen, 0.1 km | M | OSM node 10763310270 |
| City hub today | Rail transhipment Zürich Hardfeld (SBB site between Hardbrücke and Duttweilerbrücke) | 47.3868, 8.5118 (approximate) | hub_zurich_zentrum_sued, 0.9 km | M | SBB Immobilien site description, no address |

Volume indicators at the national DC (H, Mobilitätskonzept, 2023 figures): 450 heavy-vehicle trips and 40 light per working day; about 285 rail wagons a week; rail share 5% inbound from producers, 40% outbound to regional DCs, 66% for returned empties; targets 50% inbound and 70% outbound; 750 staff. Rail carries mainly near-food and non-food; food and perishables go by road.

Chain modelled: vendors/producers → Schafisheim DC → hub_schafisheim → tunnel → Zurich city hub → stores. Today the middle part is train Schafisheim → Hardfeld, then truck.

## 3. Store network in the City of Zurich

From OpenStreetMap (Overpass, 4 Dec 2026), clipped to the city boundary. Coop reports "over 70" outlets served from Hardfeld; OSM gives 60 supermarkets (including the food halls of 4 Coop City stores) and 29 Coop Pronto / Coop to go shops. Whether the convenience shops are part of Coop's "over 70" is unknown.

| Kreis | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Supermarkets | 6 | 4 | 6 | 4 | 4 | 4 | 3 | 4 | 9 | 5 | 8 | 3 | 60 |
| Convenience | 4 | 2 | 0 | 5 | 2 | 1 | 1 | 0 | 5 | 3 | 5 | 1 | 29 |

Excluded: 6 Coop Vitality pharmacies (first case), Coop restaurants, fuel pumps, non-food floors of Coop City (folded into the food-hall drop).

## 4. Delivery practice

| Topic | Value | Conf. |
|---|---|---|
| Load unit | Roll containers with standard plastic crates for fresh goods (TGW case study: fresh goods handled at +2 °C, stacks loaded on roll containers: https://www.tgw-group.com/en/our-customers/coop-refrigerated-goods/); swap bodies moved between train and truck | M |
| Trunk today | 3 trains a day Schafisheim → Hardfeld, then truck; before June 2025 direct trucks over the A1, about 30 km | H |
| Last-mile vehicle | Trucks (swap-body carriers), biodiesel. Modelled as `truck18_diesel` baseline; a supermarket drop is about 9.5 EUP and does not fit a van | M / L |
| Frequency | Daily, Monday to Saturday (307 days a year assumed) | L |
| Waves and windows | Three trains suggest three waves. Modelled as two: fresh 05:00–07:30, ambient 08:00–12:00; convenience shops 05:00–09:00. **No public source for store windows** | L |
| Temperature classes | Chilled (fruit and vegetables, dairy, meat), frozen (national DC Schafisheim), ambient (dry food, drinks, near/non-food), bread | H for classes, L for shares |
| Night ban | Trucks over 3.5 t may not drive 22:00–05:00, so `night_ban = 1` | H |
| Returns | Empties and recyclables go back from the stores to the DC | M |

## 5. Volume estimation

Two independent anchors give about 20 EUP per outlet and day.

- **Anchor A, truck journeys.** 58,000 journeys a year (H) ÷ 2 (assumed: counted in and out) ÷ 307 delivery days (assumed) = 94 loads a day. × 18 EUP per 7.45 m swap body (M) × 85% fill (assumed) = **1,445 EUP a day** for "over 70" outlets, about 20 EUP each. If the 58,000 are one-way loads, the volume doubles.
- **Anchor B, sales.** CHF 12.4 bn ÷ 982 supermarkets = CHF 12.6 m per store and year. At an assumed CHF 2,000 retail value per EUP and 307 days: **20.6 EUP per supermarket and day**.

Model: mean 20 EUP a day per supermarket; the 5 large stores (4 Coop City food halls, Letzipark) get 1.5× and the rest are identical (19 roll containers per wave, large stores 29); convenience shops 2 EUP a day. Result per delivery day:

| Shipper | Customers | Window | EUP/day |
|---|---|---|---|
| R1 fresh wave (chilled, frozen, bread) | 60 | 05:00–07:30 | 595 |
| R2 ambient wave | 60 | 08:00–12:00 | 595 |
| R3 Coop Pronto / to go, mixed chilled | 29 | 05:00–09:00 | 58 |
| **Total** | **89** | | **1,248** |

That is 1,248 CST containers a day, 42 minutes of one tunnel direction at 1,800 containers an hour, and 14% below anchor A.

Upstream flows are scaled to this Zurich-city share: Bell 6%, Emmi 6%, national DC Wangen 15%, Pratteln 3%, Schafisheim bakery 7% (all shares assumed). The other 63% (fruit and vegetables, drinks, brand suppliers) arrives at Schafisheim from many suppliers and is not modelled.

## 6. Main assumptions and gaps

1. **Store sizes are not public**, so 55 of 60 supermarkets carry the same volume. This is the weakest part of the last-mile result; Coop's store locator formats or sales areas would fix it.
2. **Delivery windows, wave split (50/50), frozen share (5%), kg per roll container (110 / 150 / 100) and service times (15 / 15 / 8 min)** are assumptions.
3. **Meaning of "58,000 Lastwagenfahrten"** (in and out, or loads) and the CHF 2,000 per EUP are assumptions; they happen to agree.
4. **Upstream shares** are assumptions; only the supplier relations and sites are public. Emmi supplying Coop from Suhr is not verified.
5. **Hardfeld position** is approximate (±300 m).
6. **Baseline choice.** "Direct trucks" describes the state before June 2025. The fair comparison for the jury is three-way: direct trucks, today's rail + truck, CST + bundled last mile.
7. The shipper schema has no frozen class; frozen and bread ride in R1. The first case's 3.5 t vans cannot carry supermarket drops: use `truck18_bev` for R1/R2.
