# Open Data Zürich: real data behind demand, customers and traffic

Retrieved 2026-12-05 from the Stadt Zürich CKAN API (`data.stadt-zuerich.ch/api/3/action/package_search`), the city's WFS (`www.ogd.stadt-zuerich.ch/wfs/geoportal/…`) and Statistisches Amt Kanton Zürich. All requests used the generic User-Agent `cst-hackathon-opendata/0.1`.

- **Build all outputs:** `uv run --with pyarrow python scripts/opendata/build_all.py [--refresh]`
- **Validate them:** `uv run pytest tests/test_opendata.py -q`
- **Raw cache:** `data/raw/opendata/` (gitignored, about 180 MB)
- **Outputs:** `web/data/opendata/*.json`. Each output is under 2 MB and has a `meta` block (title, publisher, url, licence, retrieved, records, notes).
- **District (Kreis) assignment:** point-in-polygon against the 12 Kreise in `web/data/geo/zurich.json`, implemented in `scripts/opendata/odutil.py`.

## Datasets

| Output | Source dataset (URL) | Licence | Records | What it backs in our model |
|---|---|---|---|---|
| `gastro.json` | Gastwirtschaftsbetriebe, Stadtpolizei: https://data.stadt-zuerich.ch/dataset/geo_gastwirtschaftsbetriebe (WFS). History: `sid_wipo_gastwirtschaftsbetriebe_od1111` | CC0 | 3,488 open licences, 2012–2025 history | Official customer list for HoReCa and food retail, with coordinates and Kreis. Use it to scale fruit-and-veg (F&V) and HoReCa demand by Kreis, or use it directly as the customer set. |
| `employment.json` | STATENT by Kreis/Quartier and NOGA 2008: https://data.stadt-zuerich.ch/dataset/bfs_wir_statent_ast_beschaeftigte_vza_sektor_jahr_od2551 | CC0 | 12 Kreise, 34 Quartiere, year 2024, trend 2011–2024 | Demand weights per Kreis: retail (47/471/472), food service (56/561), health (86/862/87) and wholesale (46/463). Also gives outlet size (employees per workplace). |
| `population.json` | Bevölkerung nach Stadtkreis / Stadtquartier: https://data.stadt-zuerich.ch/dataset/bev_bestand_jahr_kreis_od3242, `bev_bestand_jahr_quartier_od3240` | CC0 | 12 + 34, year 2025 | Residents and density per Kreis. Basis for per-capita demand (pharmacy, grocery) and for pharmacies per 10k residents. |
| `traffic_counts.json` | Verkehrszählung MIV, hourly since 2012: https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031 (all-years Parquet) | CC0 | 208 measuring points, 2025 | Weekday hourly profile per station and a citywide index (peak = 1, or mean = 1). Use the index as a congestion proxy for the traffic profile and time-dependent travel times. |
| `goods_traffic.json` | Rosengartenbrücke counts by vehicle class: https://data.stadt-zuerich.ch/dataset/ugz_verkehrsdaten_stundenwerte_rosengartenbruecke | CC0 | 353 days, 2025 | The only open count of delivery vans and trucks by hour. Backs the timing of today's delivery traffic (baseline) and the goods share of traffic. |
| `zones.json` | Verkehrszonen: https://data.stadt-zuerich.ch/dataset/geo_verkehrszonen. Strassenparkplätze 2021: `geo_oeffentlich_zugaengliche_strassenparkplaetze_ogd`. Delivery rules from city pages and federal law (cited in the file) | CC0 (rules: cited) | 3 pedestrian, 171 meeting, 189 T30 zones; 70 loading spots | Time windows for customers inside pedestrian zones (05:00–12:00) and speed caps on zone streets (20 or 30 km/h). Also kerbside loading spots and parking per Kreis. |
| `pharmacies.json` | Kanton ZH indicator 546 "Apotheken": https://opendata.swiss/de/dataset/apotheken-anz (CSV `KANTON_ZUERICH_546.csv`) and 542 (doctors). City POIs `geo_spital`, `geo_gesundheitszentrum` | opendata.swiss "BY" (open use, must cite source); CC0 | 104 pharmacies (2025); 55 health sites | Validates the OSM customer set (101 of 104, 97 %). Scales the pharmacy demand per Kreis. Adds hospitals and municipal care centres as pharma customers. |
| `firm_survey.json` | Firmenbefragung 2025: https://data.stadt-zuerich.ch/dataset/prd_stez_firmenbefragung_2025 | CC0 | 1,499 firms | Evidence of the pain point: firms rate the city's goods-handling options, by industry and Kreis. |

## Key numbers (from the outputs)

**Licensed outlets (`gastro.json`)**
- 3,488 open licences: 2,277 HoReCa, 1,104 food retail, 107 other.
- By derived type: 1,614 restaurants, 152 cafés, 140 bars, 66 hotels, 146 takeaways, 80 canteens and 57 institutions, plus 184 supermarkets, 87 bakeries and 17 butchers.
- HoReCa outlets per km²: Kreis 1 261, Kreis 4 129, Kreis 5 118, Kreis 12 7.
- Comparison with OSM, which has 1,139 restaurants + 368 cafés: the official list has 1.41× as many sit-down and takeaway outlets. The ratio ranges from 1.03 (Kreis 7) to 1.56 (Kreis 4). OSM therefore undercounts customers, most in Kreis 3, 4 and 11.
- Licence stock (history file, without kiosks and small shops) grew from 2,096 in 2012 to 2,366 in 2025.

**Employment, STATENT 2024 (`employment.json`)**
- 545,295 employees in 47,829 workplaces.
- Retail (47): 22,594 employees in 2,846 workplaces. Supermarkets and department stores (471): 6,664.
- Food service (56): 22,859 employees in 1,824 workplaces, i.e. 12.5 employees per workplace.
- Health (86): 45,152. Medical practices (862): 10,294 in 2,385 workplaces.
- Kreis 1 alone has 8,286 retail and 6,490 food-service employees.

**Population 2025 (`population.json`)**
- 452,421 residents. Largest Kreis: Kreis 11 with 80,964. Densest: Kreis 4 with about 10,200 per km².

**Traffic, weekday city index (`traffic_counts.json`)**
- Night trough is 0.06 at 02:00–03:00.
- Morning peak is 0.86 at 07:00; the evening peak is 1.0 at 17:00.
- The delivery window 05:00–12:00 averages 0.72.
- Saturday volume is 8 % below weekday.

**Goods vehicles, Rosengartenbrücke weekday (`goods_traffic.json`)**
- Vans are 10.3 % and trucks 3.1 % of the 62,640 vehicles per day.
- Vans peak at 07:00, trucks at 10:00, cars at 17:00.
- The goods share is 18 % between 05:00 and 12:00 and reaches 22 % at 03:00–04:00.

**Zones and rules (`zones.json`)**
- Pedestrian zones in the Altstadt (Niederdorf and Rennweg/Lindenhof): delivery access only 05:00–12:00, at walking pace, with a 3 m passage kept free. Outside this window an A1 permit is needed (CHF 30 per year).
- Meeting zones: 20 km/h, pedestrians have priority (SSV Art. 22b).
- Trucks over 3.5 t: no driving 22:00–05:00 or on Sundays (SVG Art. 2, VRV Art. 91–92).

**Pharmacies (`pharmacies.json`)**
- 104 official pharmacies in the city in 2024 and 2025 (115 in 2019), 235 in the canton. OSM has 101.
- Doctors in the city: 2,233 (2024).

**Firm survey (`firm_survey.json`)**
- 39 % of all firms say goods-handling options are important, as do 68 % of retailers and 72 % of gastro/hotel firms.
- The average rating is 3.2 out of 6, and 57 % rate it 1–3 (poor).
- Parking in the city centre rates worst: 2.3 out of 6, with 83 % poor.

## How to use it in the model

1. **Customers.** Option A: use `gastro.json` items with `segment == "horeca"` (and `type in {bakery, supermarket}` for retail) as the customer list. Option B: keep the OSM points and multiply the counts per Kreis by `osm_comparison.by_district[k].ratio`. For pharmacies, scale OSM by 104/101.
2. **Demand per customer.** Use STATENT employees per workplace as a size proxy (food service 12.5, supermarkets 20.5). The per-Kreis split of employees in 56/47/86 weights F&V, grocery and pharma demand.
3. **Time-dependent travel time.** Use `travel_time(h) = free_flow × (1 + α · city_profile.weekday_index_peak[h])`, with α calibrated so that 17:00 ≈ 1.4–1.6 × free flow. This calibration is an assumption. `by_district[k].weekday_index_peak` gives local variants.
4. **Constraints.** Customers inside a `pedestrian` polygon get a 05:00–12:00 window for motor vehicles; cargo bikes and walking-pace e-carts can be modelled separately. Use `max_kmh` 20/30 on `meeting`/`t30` streets. Trucks over 3.5 t may only drive 05:00–22:00, Monday to Saturday.
5. **Baseline today.** The van profile (peak 07:00) and the goods share give a realistic "current delivery traffic" baseline. CST consolidation can be compared against it.

## Coverage gaps

- **No seat counts** or floor area in the gastro data. There is no open dataset of **retail sales floor area** (Verkaufsfläche) or shops by type, other than the food/drink licences and STATENT counts.
- **No dedicated loading-bay dataset.** The only open kerbside loading points are 70 spots signed "zeitweise Taxi, zeitweise Güterumschlag" (status 2021, mostly Kreis 1 and 5).
- **Bahnhofstrasse:** no rule published as data. Only the B1 permit perimeter is described.
- **Delivery-time rules are transcribed** from web pages, not published as machine-readable data. Re-check before relying on them.
- **No official pharmacy locations** and no per-Kreis counts. Pharmacy employment (NOGA 47.73) is hidden inside STATENT group 477.
- **Suppressed STATENT cells:** small cells are marked `null` ("K" in the source), mostly FTE values and small NOGA groups. Kreis totals sum to 0.1 % below the city total; the gap is 562 employees without a geocode.
- **Vehicle classes:** MIV counts give all motor vehicles without classes. Vans and trucks are only available at one cross-section (Rosengartenbrücke, through traffic), and its 2025 values are provisional.
- **No open freight data for the city:** no tonnage, origin-destination flows or delivery-frequency figures. Delivery frequency and drop sizes stay assumptions (see `zurich-context-and-demand.md`).
- **Health sites:** the city POI list covers municipal hospitals and care centres plus some private clinics, not every institution.

## Further useful datasets (not converted)

| Dataset | Why it matters | Link / licence |
|---|---|---|
| Kanton ZH Verkehrsmessstellen (SWISS10 classes incl. Lieferwagen, Lastwagen) | Goods-vehicle counts on cantonal roads around the city | https://data.stadt-zuerich.ch/dataset/ktzh_verkehrsmessstellen__ogd_ (CC0) |
| Stampfenbachstrasse counts by length class 2007–2023 | Second city cross-section with a truck class | https://data.stadt-zuerich.ch/dataset/ugz_verkehrsdaten_stundenwerte_stampfenbachstrasse (CC0) |
| Räumliche Beschäftigtenstatistik (hectare) / Gebäude-, Bevölkerungs- und Beschäftigtenstatistik (building level) | Employees per hectare or building for a finer demand surface | https://data.stadt-zuerich.ch/dataset/ktzh_raeumliche_beschaeftigtenstatistik__ogd_ , https://data.stadt-zuerich.ch/dataset/ktzh_gebaeude___bevoelkerung__und_beschaeftigtenstatistik__ogd_ (CC0) |
| BFS STATENT hectare geodata | 100 m grid of workplaces and employees by NOGA | https://www.bfs.admin.ch/bfs/en/home/services/geostat/swiss-federal-statistics-geodata/business-employment/structural-business-statistics-statent-from-2011-onwards.html (BFS terms) |
| Passantenfrequenzen Bahnhofstrasse (hystreet), hourly | Pedestrian load, to avoid deliveries during busy hours | https://data.stadt-zuerich.ch/dataset/hystreet_fussgaengerfrequenzen (CC BY) |
| Automatic pedestrian and cycle counts, 15 min | Cargo-bike corridor load | https://data.stadt-zuerich.ch/dataset/ted_taz_verkehrszaehlungen_werte_fussgaenger_velo (CC0) |
| Signalisierte Geschwindigkeiten; Erlaubte Fahrtrichtungen | Speed limits and one-way streets for routing | https://data.stadt-zuerich.ch/dataset/geo_signalisierte_geschwindigkeiten , https://data.stadt-zuerich.ch/dataset/geo_erlaubte_fahrtrichtungen (CC0) |
| Ausnahmetransportrouten | Routes and bridges cleared for oversize/heavy transport | https://data.stadt-zuerich.ch/dataset/geo_ausnahmetransportrouten (CC0) |
| Anzahl Parkplätze nach Stadtquartier (yearly) | Kerbside capacity trend | https://data.stadt-zuerich.ch/dataset/sid_taz_pp_stadtquartier_jahr_od2151 (CC0) |
| Hotelbetriebe nach Betriebsklasse | Hotel beds and nights, for hotel demand | https://data.stadt-zuerich.ch/dataset/bfs_hotelbetriebe_stadt_zuerich_od1101 (CC0) |
| STATENT by industry cluster | City-defined clusters (e.g. Detailhandel, Gastgewerbe) since 2011 | https://data.stadt-zuerich.ch/dataset/bfs_wir_statent_ast_beschaeftigte_vza_branchencluster_jahr_od2555 (CC0) |
| Police-recorded road accidents since 2011 | Risk layer for routing and cargo-bike safety | https://data.stadt-zuerich.ch/dataset/sid_dav_strassenverkehrsunfallorte (CC0) |
| BFS accessibility of pharmacies (road distance per hectare) | Cross-check of pharmacy coverage | https://opendata.swiss/de/dataset/dienstleistungen-fur-die-bevolkerung-erreichbarkeit-von-apotheken (open use) |
