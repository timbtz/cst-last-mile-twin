# Vehicles, cargo bikes and routing tools – research notes

*START Hack Zurich 2026, Cargo sous terrain case: last-mile delivery from a Zurich hub. Compiled 2026-12-04.*

**How to read this.** Every fact has a source URL, the publication date ("n.d." = page shows no date; all pages accessed 2026-12-04) and a confidence rating (high / med / low). Values marked *derived* are our own arithmetic or geometry from the cited inputs. The organiser's data pack (cost rates and payloads for van, 18 t and 40 t vehicles, diesel and electric) is taken as given and not repeated. Amounts in EUR or GBP are vendor prices; convert at roughly 0.93–0.95 CHF/EUR and 1.05–1.10 CHF/GBP (rates not checked).

**Key takeaways**
1. **Floor positions (EUP):** 3.5 t panel van 4–5, 3.5 t box van 6–8, 7.5 t 15, 18 t rigid 18, 40 t semi 33.
2. **Payload binds early for vans.** At 0.85 t a van carries only 5 bakery EUP (150 kg each) or 1–2 produce EUP (400–600 kg each). The electric 18 t truck becomes weight-limited from about 380 kg per EUP.
3. **Roll containers:** 1 CST container holds 2 roll containers, but on road vehicles one EUP floor position holds only about **1.6** (a semi takes about 54, not 66).
4. **Swiss law caps cargo bikes at 450 kg gross weight (vehicle + rider + load) and 1.00 m width** (ASTRA, from 1 Jul 2025). Real payload is about **150–200 kg on one EUP footprint**. Several pallet bikes (ONO, Rytle) are wider than 1 m.
5. **Rider wage floor:** CHF 22.56/h gross (GAV Velokuriere). A fully loaded cargo-bike hour costs about **CHF 35–40**.
6. **Tooling:** PyVRP **0.14.1** (MIT) covers everything we need, with breaking API changes in 0.14. The ORS API moved to **api.heigit.org**. OR-Tools 10 (release candidate) removes `pywrapcp`.

---

# Part A – Vehicles

## 1. Pallet capacity of vehicles

**How the counts work (*derived*):** an EUP (1200×800 mm) uses 0.4 loading metres (LDM).
- **Trucks** (inside width about 2.45–2.48 m): 3 EUP fit side by side lengthwise (3×800 = 2400 mm), so capacity is 3 × floor(L / 1.2 m). One mixed row of 2 crosswise pallets adds one more: 34 in 13.6 m.
- **Panel vans** (about 1.35 m between the wheel arches): only one file of crosswise pallets fits, so capacity is floor(L / 0.8 m).

| Vehicle | Cargo floor (L × W) | EUP floor positions | Source | Date | Conf. |
|---|---|---|---|---|---|
| 3.5 t panel van, long (Mercedes eSprinter L3H2) | 4,410 × 1,787 mm; 1,350 mm between wheel arches | **5** (one file crosswise, *derived*) | https://parkers.co.uk/vans-pickups/mercedes-benz/sprinter/2020-esprinter-dimensions | n.d. | dimensions high / count med |
| VW Crafter / e-Crafter panel van | width 1,832 mm; 1,380 mm between wheel arches; floor up to about 4,300 mm (L4H3) | **4–6** depending on wheelbase | https://www.parkers.co.uk/vans-pickups/volkswagen/crafter/2017-dimensions/ ; https://www.carwow.de/volkswagen/crafter-kastenwagen | updated 2026 | med |
| Renault Master E-Tech (2024 on) panel van | 3,225 mm (L2) or 3,855 mm (L3) × 1,789 mm; 10.8 or 13 m³ | **4** (*derived*) | https://parkers.co.uk/vans-pickups/renault/master/2024-e-tech-dimensions ; https://cdn.group.renault.com/ren/at/renaultat/downloadcenter/neuer-master/neuer-Master-kastenwagen-e-tech-preisliste.pdf | 2024–25 | med |
| Renault Master E-Tech payload | about 1,125 kg (mid wheelbase, 3.5 t) | — | https://business.renault.co.uk/master-range/master-panel-electric/configurator.html | 2026 | med |
| 3.5 t box van (Koffer) with tail lift (Ford Transit or Iveco Daily) | about 4,180 × 2,030 × 2,080 mm, ≥ 19 m³; 750 kg tail lift; payload about 920 kg | **8** | https://www.sixt.de/lkw/3-5-tonner (from search snippet; the page refused direct fetch) | n.d. | med |
| 3.5 t Sprinter with Junge box body | 3,550 × 2,060 mm; payload up to 965 kg | **6** (*derived*) | https://pappas.at/clients/pappas/at/werkstatt/vansolutions/Folder%20VanSolution_Lagerfahrzeuge_A5%20quer_5-Final.pdf | n.d. | low–med |
| 7.5 t truck | 6.00 × 2.45 × 2.40 m | **15** | https://www.timocom.co.uk/help-center/logistik-basics ; https://www.emons.de/en/news/europalette-masse-gewicht-paletten-im-lkw | n.d. / 2026-08-18 | high |
| 12 t truck | 7.20 × 2.45 m | **17–18** | TimoCom and emons, as above | n.d. / 2026 | med |
| **18 t rigid / 7.45 m swap body** | 7.45 × 2.5 × 2.45 m | **18** (19 with a 7.82 m body) | https://www.gw-world.com/freight-forwarding-101/trucktypes | n.d. | high |
| Real fleet: pallet delivery in Gothenburg (Mercedes Atego rigid trucks) | — | **18** (27 pallets and 40 stops per truck per day) | https://research.chalmers.se/publication/516799/file/516799_Fulltext.pdf (doi:10.3390/su12010425) | 2020 | high |
| **40 t semi-trailer, 13.6 m** | 13.6 × 2.45–2.5 × 2.6–2.7 m, about 88 m³ | **33** (34 with the best mixed layout) | TimoCom; Gebrüder Weiss; emons | n.d. / 2026 | high |
| Double-deck semi | 2 × 33 | **66** (only for pallets low and light enough to stack) | https://www.cargobull.com/en/products/box-body/box-semi-trailer/s-ko-cool | n.d. | low–med |
| Empty EUP | 20–25 kg; 1,500 kg maximum load | — | emons | 2026-08-18 | high |

**Panel vans have no tail lift.** A full pallet can only be unloaded at the kerb if the customer has a forklift or ramp. For pallet service, either model the 3.5 t class as a **box van with tail lift** (6–8 EUP, about 0.85–1.0 t payload) or assume roll containers or hand-unloaded cases. This is our inference (confidence med).

### Where payload, not floor space, binds

*Derived.* Payloads are from the organiser. Pallet weights are gross, i.e. including the pallet itself.

| Vehicle (payload) | Floor EUP | Payload binds above | 150 kg/EUP | 300 kg/EUP | 400 kg/EUP | 600 kg/EUP |
|---|---|---|---|---|---|---|
| 3.5 t panel van (0.85 t) | 4–5 | 170–210 kg | 4–5 (floor) | **2** (weight) | **2** | **1** |
| 3.5 t box van (0.85 t) | 8 | 106 kg | **5** (weight) | **2** | **2** | **1** |
| 18 t diesel (8 t) | 18 | 444 kg | 18 | 18 | 18 | **13** |
| 18 t electric (6.8 t) | 18 | 378 kg | 18 | 18 | **17** | **11** |
| 40 t semi diesel (26 t) / electric (24 t) | 33 | 788 / 727 kg | 33 | 33 | 33 | 33 |

**Implications for the model**
- The van is **weight-limited for almost every realistic load**.
- The 18 t truck is floor-limited for bakery but weight-limited for produce, especially the electric version.
- The single-deck semi is always floor-limited.
- Model capacity as **two dimensions, `[EUP, kg]`**.

### Roll containers

| Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|
| Typical two-sided roll container | 800 × 720 × 1,800 mm, max 400 kg (DIN EN 12674-2) | https://meinwarenkorb.ch/en/products/rollcontainer-mit-2-seitenteilen-bis-400kg-belastbar-p-km72801802 | n.d. | med |
| Roll containers per vehicle (*derived*: 3 side by side in 720 mm rows) | semi about **54**; 18 t about **30**; 7.5 t about **24**; 3.5 t box about **10**; long panel van about **5** | geometry | — | med |
| **Model implication** | Two roll containers need about 1.15 m², against 0.96 m² for one EUP. On road vehicles one EUP position holds about **1.6 roll containers, not 2**. Using the CST rule "1 container = 1 EUP = 2 roll containers" overstates truck capacity by about 20% | *derived* | — | med |

## 2. E-cargo bikes and micro-vehicles

### 2a. Swiss law, not the datasheet, limits payload (checked in the ASTRA PDF)

ASTRA, *Vorschriften über … schwere E-Lastenräder …*, "Stand 1. Juli 2025": https://cdn.zg.ch/dam/jcr:46cb87bf-0c39-44ec-8fb9-12ac844420c9/ASTRA_20250701_Vorschriften_Zulassung_Betrieb_Motorfahrraeder.pdf

| Category | Assisted speed | Max **gross** weight (vehicle + rider + load) | Max width | Plate / licence | Conf. |
|---|---|---|---|---|---|
| Light motor bike (*Leicht-Motorfahrrad*, most e-cargo bikes) | 25 km/h, ≤ 0.5 kW | 250 kg | 1.00 m (Art. 175 Abs. 2 VTS) | none | high |
| **Heavy motor bike** (*schweres Motorfahrrad*, Art. 18 lit. e VTS; at least 3 wheels) | 25 km/h, ≤ 2 kW | **450 kg** | **1.00 m** | **type approval, number plate, licence cat. M**. Also subject to bans on motor bikes (*"unterstehen dem Verbot für Motorfahrräder"*) | high |
| Trailer behind a motor bike | – | "Betriebsgewicht ≤ 80 kg" | 1.00 m | – | high (wording); meaning of the 80 kg limit unclear |

SRF confirms the new heavy class from 1 Jul 2025: https://www.srf.ch/radio-srf-1/verkehr-mobilitaet-neue-regeln-fuer-e-bikes-und-lastenvelos-ab-juli (2025-06-30, high).

**What this means for the model (*derived*):** 450 kg − about 200–240 kg empty bike − about 80 kg rider leaves **about 130–170 kg for the load carrier plus goods**. That covers light bakery pallets or one roll container, not 400–600 kg produce pallets. A vehicle wider than 1 m (ONO 1.125 m, Rytle MovR3 1.30 m) or heavier than 450 kg would need to be approved as an L-category light motor vehicle. It then loses bike-lane access. This last point is our inference; check before relying on it (low–med).

### 2b. Vehicles that take a Euro pallet or roll container

| Vehicle | Payload | EUP / container capacity | Range | Assisted speed | Price | Width / CH-legal? | Source, date | Conf. |
|---|---|---|---|---|---|---|---|---|
| **ONO Allround** (Onomotion, DE) | 280 kg including load carrier | 170×82 cm flatbed → **1 EUP** (with collar frames, mesh boxes, big boxes) | 25 km (1 × 1.4 kWh), 50 km (2 batteries) | 25 km/h | €14,499; under €12,500 with the North Rhine-Westphalia subsidy | 1.125 m wide, 220 kg empty → **exceeds CH width and 450 kg** | https://onomotion.com/en/product/ ; https://onomotion.com/wp-content/uploads/2023/11/ONOMOTION-Product-brochure.pdf ; price: https://vision-mobility.de/en/news/ono-allround-e-cargo-bike-also-suitable-for-pallet-cargo-292611.html (2023-11-29) | specs high / price med |
| **ONO Cargo** (container module) | 200 kg | 2 m³ box, interior 166×72×168 cm → **no EUP** (72 cm < 80 cm) | 25–50 km | 25 km/h | lease from €510/month net over 48 months, including container and service | same | https://onomotion.com/en/product/vehicle-as-a-service/ (n.d.) | med |
| **Rytle MovR3 + RYTLE BOX** (DE) | 373 kg total; rear pallet fork 257 kg including carrier; box 180 kg | EUP-sized bay (1200×800) with **electric lift for a box or an EUP**. Box interior 1270×840×1650 mm, 1.8 m³ | 20–50 km (2 or 4 LiFePO4 batteries) | 25 km/h | €21,038 purchase; lease from €329/month | 1.30 m wide, 237 kg empty → **not CH-legal as is**. Battery holds about 80% capacity after 6–8 years | datasheets 2023: https://cdn.prod.website-files.com/650cd757726009dccb4e7914/654c1742edbda0901dc5950c_RYTLE_Datenblatt%20MovR3_DE_230525.pdf ; price: https://cleantechnica.com/2024/05/02/rytles-movr3-e-cargo-bike-has-an-onboard-pallet-lift-for-quick-loading-unloading/ (2024-05-02) | specs high / price med |
| **Mubea Cargo** (DE) | 200 kg in box; 500 kg permitted gross weight | 1200×800 platform (**1 EUP**); boxes 1.3–2.0 m³ | up to 100 km (2 × 814 Wh); **35 km at full payload with 700 m of climbing** | 25 km/h | from €10,490 excl. VAT | **995 mm wide → fits CH width**. 500 kg gross is above 450 kg, so about 150 kg payload in CH (*derived*) | https://www.mubea.com/sites/default/files/2022-07/Cargo_Flyer_Digital_EN.pdf (2022-07) | specs high / price med |
| **Fernhay eQuad** (UK) | 200 kg | 2 m³ container; EUP fit not stated | up to 60 km | 25 km/h | on request | 910 mm wide → fits CH width | https://www.fernhay.com/ (n.d.) | med |
| **Velove Armadillo** (SE) | 200 kg | container up to 2 m³; EUP / roll container not stated | n/a | 25 km/h | over €7,800 (2019) | 86 cm wide → fits CH width | https://www.velove.se/electric-cargo-bike ; price: https://en.reset.org/cargo-bikes-future-zero-emission-travel-06032019/ (2019-03) | med / low (price) |
| **Citkar Loadster** (DE) | 200 kg | about 0.5 m³ parcel box → **not EUP-capable** | about 60 km | 25 km/h | about €7.5–12.8k | – | https://vision-mobility.de/en/news/citkar-loadster-starts-production-71663.html (2020) | low–med |
| **K-Ryole** e-trailer (FR) | 350 kg | "pallet-ready"; 1–2.5 m³ box | 40 km | assist up to 7 km/h | over €11k (base), over €15k (box), about €20k (refrigerated) | 0.93 m wide; Swiss trailer rules (≤ 80 kg) probably block it | https://vision-mobility.de/en/news/eurobike-2026-k-ryole-turns-every-bike-into-a-cargo-bike-with-a-payload-of-350-kilograms-392517.html (2026-06-26) | med |
| **AL-KO CarryNex 250** (bike trailer) | about 200 kg | 1330×950 mm bed; "Euro pallets" | – | – | n/a | 0.95 m wide | https://www.alko-tech.com/en/products/al-ko-carrynex-250_pdt_6533 | med |

- **Not found:** Fulpra, Bring, Nüwiel pallet versions.
- **Kyburz:** the DXP/DXC are parcel and letter vehicles, not EUP-capable.
- **Lifetime:** the Brussels study depreciates bikes at 20% a year, i.e. about **5 years** (https://cyklistforbundet.dk/media/fr1o4woz/data-driven-evaluation-of-cargo-bike-delivery-performance-in-brussels.pdf, 2023-11, med).

### 2c. Operating cost, wage, speed, productivity

| Parameter | Value | Source (date) | Conf. |
|---|---|---|---|
| **Swiss courier minimum wage** (GAV Velokuriere, Region 1 incl. Zurich, age 20+) | CHF 50,000/yr for 100% over 2,216 h (42.5 h/week) → **CHF 22.56/h gross**. Bike allowance CHF 0.50/h. Overtime above 45 h/week paid +25% | https://syndicom.ch/app/uploads/2024/09/gewerkschaft-syndicom-GAV_Velokuriere-d.pdf (GAV since 2019-05-01; PDF 2025-01) | high |
| PostCom minimum wage (postal and logistics providers) | CHF 19/h since 2023-07-01 | https://www.postcom.admin.ch/inhalte/PDF/Jahresberichte/JV2024/Jahresbericht_Postcom_DE.pdf (2025) | high |
| City of Zurich municipal minimum wage | CHF 23.90/h. Upheld by the Federal Supreme Court on 2026-05-12; start date still open | https://www.srf.ch/news/schweiz/bundesgericht-mindestloehne-in-zuerich-und-winterthur-sind-gueltig (2026-05) | med–high |
| **Fully loaded rider cost** (*derived*) | CHF 22.6–23.9/h + 15–18% employer social costs, over about 1,950 productive h/yr → **about CHF 29–33 per productive hour** | calculation | low–med |
| Bike vehicle cost | ONO lease €510/month over about 170 h → about €3/h. Energy about €0.005/km. Maintenance €0.10–0.20/km | ONO page; DLR https://www.dlr.de/de/aktuelles/nachrichten/2026/dlr-studie-so-lohnen-sich-lastenraeder-fuer-unternehmen (2026-01-22) | med |
| Fixed annual vehicle cost (Brussels) | bike €2,050/yr vs diesel van €9,170 and e-van €9,600 | Brussels study (2023-11) | med |
| Labour dominates | Purchase is 6% of cargo-bike total cost of ownership (TCO) vs 26% for an e-truck (Paris) | Robichet, Nierat & Combes, TRR 2022: https://splott.univ-gustave-eiffel.fr/fileadmin/redaction/SPLOTT/archives_seminaire_EPOP/S14_Robichet.pdf | med |
| **Urban cargo-bike speed** | **16 km/h** moving average (GPS) vs van 11.3 km/h (Brussels). London: 15 km/h central, 16.4 km/h inner | Brussels study (2023-11); Possible, *The Promise of Low-Carbon Freight*: https://www.bicyclenetwork.com.au/wp-content/uploads/2021/08/The-Promise-of-Low-Carbon-Freight.pdf (2021-08) | med–high |
| Zurich road traffic speed (for vans and trucks) | **26 min 47 s per 10 km**, i.e. about 22 km/h average (*derived*). Rush hour 17.2–18.1 km/h | https://www.tomtom.com/traffic-index/zurich-traffic/ (2025 index) | med–high |
| Throughput (parcels) | bike 10.1 parcels/h vs van 4.9 (Brussels); London 10 vs 6 | Brussels; Possible | med |
| Counter-evidence (Seattle UPS pilot) | bike delivered only 20–25% of the truck's packages on the same route | https://urban.uw.edu/news/cargo-bikes-hold-promise-for-speedier-less-polluting-package-delivery | med |
| Daily distance in practice | most commonly 8–18 km/day; up to 30 km/day feasible | DLR "Ich entlaste Städte" (2026-01-22) | high |
| Zurich subsidy | "CarGoVelo für Züri": the city pays 50% of an e-cargo bike's purchase price | https://www.stadt-zuerich.ch/de/mobilitaet/logistik-gewerbeverkehr/cargovelo.html | high |

**Suggested bike defaults (*derived*)**
- Cost: **about CHF 35–40/h** (rider about 30 plus vehicle, hub share and overhead about 5–10) and **about CHF 0.10–0.15/km**.
- Moving speed: **14 km/h** (16 on the flat; 12 when heavy or on hills).
- Shift and range: 8 h shift; under 50 km/day (battery swap at the hub if needed).

## 3. Cooling

| Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|
| Van refrigeration conversion cost (UK seller) | chiller £10.2–13.8k; freezer £13.8–16.8k; **two-compartment £15.5–20k**. New complete chiller van £36–46k | https://www.glaciervehicles.com/vans/refrigerated/how-much-does-a-refrigerated-van-cost | n.d. (©2026) | med (seller) |
| In CHF (*derived*) | chiller premium about **CHF 11–15k**; two-compartment about CHF 17–22k | – | – | low–med |
| Payload loss | insulation (up to 80 mm PU) plus electric roof unit weigh about **220 kg**. That is about 26% of a 0.85 t van payload | https://transport-online.de/news/neuer-renault-transporter-fuer-frischdienste-3461.html | n.d. | med |
| E-van cooling | Kerstner on eVito: 1.2 kWh buffer battery, insulation 0.3 W/m²K. A HelloFresh test kept 10 °C with up to 50 door openings per tour | https://www.electrive.net/2021/04/22/auswahl-an-aufbauten-fuer-mercedes-e-transporter-waechst/ | 2021-04-22 | high |
| Retrofit electric unit | Thermo King E-500e: up to 4.5 kW cooling, single- or multi-temperature, powered by the van battery | https://www.electrive.com/2024/03/01/retrofit-refrigerator-unit-for-electric-vans | 2024-03-01 | high |
| Range penalty from cooling | chilled "20% or less", frozen about 30% (manufacturer estimate) | https://fleetowner.com/emissions-efficiency/electric-vehicles/article/21170595/elms-thermo-king-partner-on-lightduty-commercial-bev-for-refrigerated-delivery | 2021-07-26 | low–med |
| Multi-temperature units | Carrier Xarios: single- or multi-temperature, 8–40 m³ boxes. Example: Master L2H2 with an 80 mm movable partition and two evaporators | https://www.carrier.com/truck-trailer/en/latin-america/products/latin-america-truck-trailer/direct-drive-truck/xarios-350 ; https://www.hoobrid.com/post/dual-temperature-refrigerated-renault-master-l2h2 | n.d. | high / med |
| Multi-compartment grocery VRP | a mixed fleet of single- and multi-compartment vehicles can pay off (Ostermeier & Hübner, EJOR 269(2):682–694) | https://opus.bibliothek.uni-augsburg.de/opus4/frontdoor/deliver/index/docId/92322/file/Ostermeier+optimizing+routing.pdf | 2018 | high |
| **Cargo bike, active cooling** (Dachser, Munich) | DENSO/GreenZen battery unit in an insulated box, **190 kg** payload, 2 tours/day (hotels, restaurants and cafés, retail) | https://magazine.dachser.com/?p=7955 | 2025-07-23 | high |
| **Cargo bike, passive cooling** (same pilot) | trailer with cool packs and fans, **1 full EUP up to 400 kg** | same | 2025-07-23 | high |
| GreenZen cooled volume | about **1.4 m³** actively cooled | https://vision-mobility.de/en/news/fulpra-e-cargo-bikes-with-greenzen-cooler-deliver-emissions-free-to-gordon-in-oslo-395833.html | 2026-11-13 | med (vendor) |
| Two-temperature cargo bike (EAVcool) | frozen (down to −18 °C) and chilled compartments; 120 kg payload | https://www.electrive.com/2019/12/22/eav-launches-refrigeration-cargo-bike | 2019-12-22 | high |
| Refrigerated bike trailer | K-Ryole refrigerated box about €20k | vision-mobility (2026-06-26), see 2b | 2026 | med |
| **Passive insulated roll container** (Olivo ROLL 780) | 800×1000 mm footprint, 768 L, eutectic cold plates. Holds −78.5 to +25 °C **for up to 48 h**. Sold for mixed-temperature deliveries without an active unit | https://www.directindustry.com/prod/olivo/product-4610895-2788916.html | n.d. | med (vendor) |

**Mixed chilled and ambient loads on one vehicle are practical.** Three options, most flexible first:
1. **Insulated roll containers or boxes with eutectic plates** on any vehicle (bike, van, truck). This fits the CST "2 roll containers per container" unit, but the footprint is larger (0.8 m²).
2. **Two-compartment reefer van** with a movable partition. This costs about £5–6k more than a single-temperature conversion and loses about 200 kg of payload.
3. **Bike with a passive box or active unit** (up to about 1.4 m³ / 190 kg).

**Modelling:** treat chilled demand as a separate capacity dimension (`[EUP, kg, chilled_slots]`), with capacity 0 on vehicles without cooling. This works in PyVRP (tested); see section 5.

## 4. Loading / unloading and service times

| Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|
| Time study, pallet and parcel distribution (Gothenburg; 18-pallet rigid trucks; 40 stops/day) | driving 30% of the day, breaks 15%, **customer service and handling 55%** | https://research.chalmers.se/publication/516799/file/516799_Fulltext.pdf | 2020 | high |
| Same study, mean activity times | tail lift down 16 s / up 14 s; unload in truck 28 s; pallet jack 16 s; unloading at customer 66 s; carry to customer 40 s; **waiting for customer 64 s (variation 207%)**; signature 38 s; scan 32 s; park and reverse 43 s | same, Table 1 | 2020 | high |
| Same study, stop time (*derived*) | **about 4.9 min per stop** at about 0.7 pallets per stop | same | 2020 | med |
| Van parcel stops, US (Amazon data) | median **102 s**, mean 154 s, 90th percentile 314 s; 1.9 parcels per stop | https://arxiv.org/html/2409.06730 | 2024-08-27 | high |
| Cargo-bike stops | Pedal Me (London) median **210 s**; Urbike (Brussels) median **223 s**. Parking search negligible (bike stops about 20 m from the door) | same | 2024-08-27 | high |
| Vienna loading zones | commercial vehicles stop **11.5 min** on average; 57% of stops illegal | https://www.wko.at/oe/oesterreich/berger-20-10-2026.pdf | 2026-10-20 | med–high |
| UK high street | average van stop **10 min** | https://eprints.soton.ac.uk/348293 | about 2012 | med |
| Seattle kerb study | 60% of delivery vehicles stop 15 min or less; 81% 30 min or less | https://depts.washington.edu/toolkit/sites/default/files/toolkit_downloads/Final-50-Feet-Tracking-Curb-Use-in-Seattle_0.pdf | 2019 | med |
| Brussels service-time assumptions | bike 2 min/stop vs van 5 min (including parking search). Cited van parking search: 5.8 min (Seattle) to 24 min (NYC) | Brussels study | 2023-11 | med |
| Vendor tracking data | e-cargo trike 7.2 min/stop vs truck 17.8 min | https://www.geotab.com/white-paper/rethinking-last-mile-delivery/ | n.d. | low–med |
| Solomon VRPTW benchmark | service time **90** in C instances, **10** in R/RC (time units ≈ minutes) | https://www.sintef.no/projectweb/top/vrptw/solomon-benchmark/ | 1987 | high |
| Variability | waiting for the customer and pallet-jack time vary by more than 150% → add slack or use soft time windows | Chalmers | 2020 | high |

**Suggested service-time defaults (*derived*, med)**
- **Truck or van with tail lift:** 5 min fixed per stop + **2 min per EUP** (3 min if the pallet goes into a building).
- **Roll container:** 1–1.5 min each.
- **Cargo bike:** 3.5 min per stop + 1–2 min per container swap.
- **Hub loading** (our assumption, low): about 1 min per EUP with a forklift at a dock + 5 min fixed per trip.
- **Sensitivity:** a 10–12 min average stop (Vienna, UK).

**Not found:** a published per-pallet kerbside unloading time for city delivery; published EUP counts for the eSprinter and Master panel vans (the counts above are *derived* from interior dimensions).

---

# Part B – Routing and modelling tooling

## 5. PyVRP

Checked hands-on: `pyvrp==0.14.1` was installed in a Python 3.12 venv and both code examples below ran (feasible solutions, 2026-12-04).

| Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|
| Latest version | **0.14.1** (maintenance release adding Python 3.15 wheels); 0.14.0 was the last feature release | https://pypi.org/pypi/pyvrp/json , https://github.com/PyVRP/PyVRP/releases | 2026-10-16 (0.14.0: 2026-08-20) | high |
| Python | `requires_python >= 3.11` (the macOS system Python 3.9 is too old, so use `uv`/pyenv with 3.12) | PyPI metadata | 2026-10-16 | high |
| Licence | MIT. Some features (vehicle–client compatibility, break planning, fairness, soft clustering) are only in the separate commercial **PyVRP Enterprise** | https://github.com/PyVRP/PyVRP | 2026 | high |
| Algorithm | Since **0.13** (2026-01-15) an iterated local search (`IteratedLocalSearch`) with HGS-style local-search operators in a C++ core. The hybrid genetic search was dropped for better quality on short runtimes and large instances (500+ clients). Warm start via `initial_solution` | v0.13.0 release notes, installed package | 2026-01-15 | high |
| Citation | Wouda, Lan & Kool (2024), *INFORMS J. Computing* 36(4):943–955, doi:10.1287/ijoc.2023.0055 | GitHub README | 2024 | high |
| **Breaking change in 0.14** | `Client`/`Depot` take a **location index**, and there is a new `Location` class. Routes are now iterated as `Activity` objects, with no "trips" sub-objects. `plot_clients` was renamed `plot_locations`. Pre-0.14 tutorials and LLM-generated code will break | v0.14.0 release notes | 2026-08-20 | high |

**Feature support (0.14.1 API, checked by introspecting the installed package)**

| Feature | Supported? | How (API) |
|---|---|---|
| Time windows | yes | `Client(tw_early, tw_late, service_duration, release_time)`; `Depot(tw_early, tw_late, service_duration)`; vehicle shift `VehicleType(tw_early, tw_late, start_late)` |
| Multiple time windows per client | yes (workaround) | Put one client per window into a mutually exclusive `ClientGroup` (official FAQ entry on VRPMTW) |
| Heterogeneous fleet | yes | One `VehicleType` per class: `num_available`, `capacity=[…]` (**multi-dimensional**, e.g. `[EUP, kg]`), `fixed_cost`, `unit_distance_cost`, `unit_duration_cost`, `shift_duration`, `max_distance`, `max_overtime`, `unit_overtime_cost` |
| Different speeds / road networks per vehicle (bike vs truck) | yes | **Routing profiles**: `Model.add_profile()` / `VehicleType(profile=k)`, with one distance matrix and one duration matrix per profile |
| Multiple depots | yes | `VehicleType(start_depot=…, end_depot=…)` |
| Multi-trip / reload at hub | yes (since 0.11) | `VehicleType(reload_depots=[hub], max_reloads=n)`. `Depot.service_duration` is documented as "time it takes to e.g. load a vehicle at this depot, at the start of a trip" |
| Pickups & deliveries | yes | Per-client `delivery=[…]` / `pickup=[…]` (simultaneous pickup-delivery and backhaul to the depot). **Paired** pickup→delivery `Shipment(pickup_location, delivery_location, …, amount)` is new in 0.14.0 |
| Optional clients with prizes | yes | `Client(required=False, prize=…)` for prize-collecting VRP. Unserved clients are listed in `Solution.unplanned()` |
| Max route duration / distance | yes | `shift_duration` (+ `max_overtime`) and `max_distance` per vehicle type |
| Vehicle–client compatibility (e.g. chilled → reefer only, bike-only zone) | Enterprise only, **but** a free workaround exists | Add an extra load dimension, e.g. `[EUP, kg, chilled_EUP]`, and give non-reefer vehicles capacity 0 in that dimension. Excess load is penalised, so this acts as a hard constraint (tested and works) |
| Custom matrices | yes | (a) `ProblemData(locations, clients, depots, vehicle_types, distance_matrices=[D_road, D_bike], duration_matrices=[T_road, T_bike])`. Matrices are square `int` numpy arrays ordered like `locations`. (b) `Model.add_edge(frm, to, distance, duration, profile)`, where missing edges get a large `missing_value`. Asymmetric matrices are fine |
| Data types | **integers only** for distances, durations, costs and loads | API signatures |

**Two gotchas found while testing.**
1. **Integer cost scaling.** CHF/km and CHF/h are not integers per metre or per second. A working convention is metres + seconds + cost unit = 1/1000 Rappen (`per_km(chf)=chf*100`, `per_h(chf)=round(chf*100000/3600)`). At that scale the default `PenaltyParams(max_penalty=1e5)` is too small: one excess pallet "costs" only 1 CHF, so the solver returned **infeasible** solutions on a 200-client test. Passing `SolveParams(penalty=PenaltyParams(max_penalty=1e9))` fixed it, and 200 clients × 3 vehicle types solved feasibly in 30 s. PyVRP prints a `PenaltyBoundWarning` when this happens.
2. A client whose demand exceeds every vehicle's capacity in some dimension (e.g. 3 × 500 kg vs. a 850 kg van) silently makes the instance infeasible. Pre-split large orders into ≤ vehicle-capacity chunks, which PyVRP can then route as separate clients at the same `Location`.

**Code example: heterogeneous fleet VRPTW with bike/road profiles, [EUP, kg] capacity and reloads (tested with 0.14.1)**

```python
import numpy as np
from pyvrp import Model, SolveParams, PenaltyParams
from pyvrp.stop import MaxRuntime

rng = np.random.default_rng(1)
N = 30
coords = rng.uniform(0, 8000, size=(N + 1, 2))           # metres, index 0 = hub
# Replace with ORS/OSRM matrices (metres, seconds). Can be asymmetric.
dist = np.rint(np.linalg.norm(coords[:, None] - coords[None], axis=2) * 1.3).astype(int)
dur_road = np.rint(dist / (18 / 3.6)).astype(int)        # ~18 km/h urban van/truck
dur_bike = np.rint(dist / (14 / 3.6)).astype(int)        # ~14 km/h cargo bike

def per_km(chf): return round(chf * 100)                 # CHF/km -> milli-Rappen per metre
def per_h(chf):  return round(chf * 100_000 / 3600)      # CHF/h  -> milli-Rappen per second

m = Model()
road, bike = m.add_profile(name="road"), m.add_profile(name="bike")
hub_loc = m.add_location(*coords[0], name="hub")
hub = m.add_depot(hub_loc, tw_early=5*3600, tw_late=19*3600, service_duration=10*60)

locs = [hub_loc]
for i in range(1, N + 1):
    loc = m.add_location(*coords[i]); locs.append(loc)
    eup = int(rng.integers(1, 3)); kg = eup * int(rng.integers(150, 300))
    t0 = int(rng.choice([6, 7, 8])) * 3600
    m.add_client(loc, delivery=[eup, kg], service_duration=5*60 + eup*3*60,
                 tw_early=t0, tw_late=t0 + 2*3600)        # required=False, prize=... for optional

for i, a in enumerate(locs):
    for j, b in enumerate(locs):
        m.add_edge(a, b, distance=int(dist[i, j]), duration=int(dur_road[i, j]), profile=road)
        m.add_edge(a, b, distance=int(dist[i, j]), duration=int(dur_bike[i, j]), profile=bike)

# PLACEHOLDER rates: replace with the organiser's data-pack values (fixed_cost too).
m.add_vehicle_type(num_available=4, capacity=[1, 250], profile=bike,
                   unit_distance_cost=per_km(0.10), unit_duration_cost=per_h(45),
                   shift_duration=8*3600, tw_early=5*3600, tw_late=19*3600,
                   reload_depots=[hub], max_reloads=10, name="e-cargo-bike")
m.add_vehicle_type(num_available=4, capacity=[4, 850], profile=road,
                   unit_distance_cost=per_km(0.45), unit_duration_cost=per_h(70),
                   shift_duration=9*3600, tw_early=5*3600, tw_late=19*3600,
                   reload_depots=[hub], name="e-van-3.5t")
m.add_vehicle_type(num_available=3, capacity=[16, 6800], profile=road,
                   unit_distance_cost=per_km(1.10), unit_duration_cost=per_h(85),
                   shift_duration=9*3600, tw_early=5*3600, tw_late=19*3600, name="e-truck-18t")

params = SolveParams(penalty=PenaltyParams(max_penalty=1e9))   # needed at this cost scale
res = m.solve(stop=MaxRuntime(10), params=params, display=False)
sol, data = res.best, m.data()
print(sol.is_feasible(), res.cost() / 100_000, "CHF")
for r in sol.routes():
    vt = data.vehicle_type(r.vehicle_type())
    print(vt.name, r.num_trips(), r.distance()/1000, "km", r.duration()/3600, "h", r.delivery(),
          [(a.type.name, a.idx, a.trip) for a in r])  # a.idx = index into clients/depots, not locations
```

Fast path for big matrices: build `ProblemData(...)` directly with numpy arrays (see table above) and call `pyvrp.solve(data, stop=MaxRuntime(30), params=params)`. This avoids n² Python `add_edge` calls.

## 6. Google OR-Tools routing

| Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|
| Latest stable | **9.15** (PyPI `ortools 9.15.6755`), Apache-2.0 | https://pypi.org/pypi/ortools/json , https://github.com/google/or-tools/releases | 2026-01-12/14 | high |
| Upcoming | **10.0-rc.1**: `ortools.constraint_solver.pywrapcp` is **removed**. Routing moves to `ortools.routing.python.routing` (pybind11, snake_case API), and there is a migration guide at `ortools/routing/docs/migration.md`. Python ≥ 3.10 | https://github.com/google/or-tools/releases/tag/v10.0-rc.1 | 2026-11-23 | high |
| Recommendation | Pin `ortools==9.15.*` for the hackathon. Nearly all tutorials, docs and LLM answers use the `pywrapcp` API | – | – | high |

| Feature | OR-Tools mechanism |
|---|---|
| Time windows | Time dimension (`AddDimension…`, slack = waiting) plus `CumulVar(idx).SetRange(a, b)`. Multiple windows via `CumulVar.RemoveInterval`. **Soft** windows via `SetCumulVarSoftUpperBound` |
| Heterogeneous fleet | Per-vehicle `SetArcCostEvaluatorOfVehicle(cb, v)` (CHF/km and travel-time cost), `SetFixedCostOfVehicle`, `AddDimensionWithVehicleCapacity` (one dimension per load type: EUP, kg), and `AddDimensionWithVehicleTransits` (per-vehicle speeds/matrices). `SetSpanCostCoefficientForVehicle` charges CHF/h on the whole shift including waiting |
| Multiple depots | `RoutingIndexManager(n, num_vehicles, starts=[…], ends=[…])` |
| Multi-trip / reload | **Not native.** Workarounds: (a) duplicate the depot as several optional "reload" nodes (`AddDisjunction`) whose transit resets load via slack (official "reload" pattern); (b) model each trip as a separate virtual vehicle and chain them in time with `CumulVar` constraints. Both are clunkier and slower than PyVRP's `reload_depots` |
| Pickup & delivery (paired) | `AddPickupAndDelivery(p, d)` plus same-vehicle and precedence constraints. LIFO/FIFO policy via `SetPickupAndDeliveryPolicyOfVehicle` |
| Optional clients / prizes | `AddDisjunction([idx], penalty)`: dropping the node costs `penalty` |
| Max duration | `time_dim.SetSpanUpperBoundForVehicle(T, v)`; max distance via a distance dimension with capacity |
| Vehicle–client compatibility | **Native, free**: `SetAllowedVehiclesForIndex([vehicles], idx)` (e.g. chilled → reefer only, pedestrian zone → bike only) |
| Driver breaks | Native: `SetBreakIntervalsOfVehicle` |
| Integer data | Callbacks must return ints (use Rappen + seconds) |

A tested 30-client heterogeneous VRPTW sketch with `pywrapcp` (status `ROUTING_SUCCESS`, 10 s, ortools 9.15) uses the calls listed above: per-vehicle arc-cost callbacks, `AddDimensionWithVehicleTransits` for bike vs road speeds, and two capacity dimensions.

**When to prefer OR-Tools over PyVRP.** Choose OR-Tools if you need hard side constraints that free PyVRP lacks: vehicle–client compatibility (`SetAllowedVehiclesForIndex`), driver breaks, LIFO loading, soft time windows with linear lateness cost, or custom dimensions (e.g. hub dock-door capacity through resource groups). Otherwise prefer PyVRP. It has native multi-trip reloading at the hub, solves VRPTW/HFVRP faster and with better solutions (it is state-of-the-art on the CVRP/VRPTW benchmarks in its paper), and its data model (`VehicleType` with fixed + per-km + per-hour costs) maps 1:1 onto the organiser's cost table.

Other options worth knowing about:
- **VROOM** 1.15.0 (2026-03-12; `pyvroom` 1.15.2) is a very fast heuristic. It supports skills (= compatibility), shipments, TWs, multi-dimensional capacity, and per-vehicle fixed/per-hour/per-km costs; 1.15 adds per-vehicle-type task times and costs for time spent on tasks. It has no multi-trip, and ORS's hosted `/optimization` endpoint runs VROOM but is capped at 3 vehicles/50 routes. (https://github.com/VROOM-Project/vroom/releases, high.)

## 7. OpenRouteService (ORS) vs OSRM

| Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|
| **API base URL moved** | `api.openrouteservice.org` is deprecated and was shut down (announced shutdown 2–6 Nov 2026). Use `https://api.heigit.org/openrouteservice/v2/matrix/{profile}`. Existing keys keep working | https://ask.openrouteservice.org/t/deprecating-api-openrouteservice-org-in-favour-of-api-heigit-org/7912 | Apr–Nov 2026 | high |
| Free "Standard" plan quotas (per day / per minute) | Directions 2,000/40; **Matrix 500/40**; Isochrones 500/20; Snap 2,000/100. The quota structure was "simplified" in 2026 and the authoritative numbers are now on the HeiGIT account dashboard (JS page, could not be read automatically) | https://openrouteservice.org/plans/ (→ account.heigit.org/info/plans); forum post above | figures pre-2026, still shown 2026 | medium |
| Over-quota behaviour | `403` for the daily limit, `429` for the per-minute limit. Headers `x-ratelimit-remaining`/`x-ratelimit-reset`. The daily window resets 24 h after the first request | https://giscience.github.io/openrouteservice/frequently-asked-questions | 2026 | high |
| **Matrix size limit (hosted)** | **3,500 origin×destination elements per request** (e.g. 50×50, or 1×3,500). Only **25** (5×5) with dynamic arguments (non-CH options such as HGV restrictions/avoid areas) | https://giscience.github.io/openrouteservice/hosted-api-restrictions | 2026 | high |
| Other hosted limits | Directions 50 waypoints, 6,000 km. Optimization (VROOM) 50 routes / **3 vehicles** | same | 2026 | high |
| Profiles | `driving-car`, `driving-hgv`, `cycling-regular`, `cycling-road`, `cycling-mountain`, `cycling-electric`, `foot-walking`, `foot-hiking`, `wheelchair` | Python client 2.4.0 docstring; ORS docs | 2026-11 | high |
| `driving-hgv` | Directions supports `vehicle_type` (`hgv`, `goods`, `delivery`, `bus`, `agricultural`, `forestry`) and `profile_params.restrictions` (`length`, `width`, `height`, `axleload`, `weight`, `hazmat`). On the matrix endpoint these restriction options count as dynamic, which drops the limit to 25 locations. Plain `driving-hgv` (no restrictions) is a CH profile with the 3,500 limit (inferred) | https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/routing-options | 2026 | high / medium (inference) |
| HGV speeds | Same cascade as car (`maxspeed` tag ×0.9, else way-type table). HGV tables are lower than car. ORS durations are free-flow, with **no traffic** | https://giscience.github.io/openrouteservice/technical-details/travel-speeds | 2026 | high |
| `cycling-electric` speed | `ElectroBikeFlagEncoder` mean speed 20 km/h (code constant, varies by surface/way type). This is optimistic for a 300 kg-payload cargo trike, so scale durations by ~1.3–1.5 or use a fixed 12–15 km/h | https://ask.openrouteservice.org/t/speed-assumptions-cycling-electric-and-cycling-regular-in-qgis/1462 | 2020 (code still similar) | medium |
| Python client | `openrouteservice` **2.4.0** (2026-11-25) defaults to `base_url='https://api.heigit.org'`. **Bug:** on Python 3.12 `import openrouteservice` raises `AttributeError: module 'importlib' has no attribute 'metadata'`. Workaround: `import importlib.metadata` first (tested) | https://pypi.org/project/openrouteservice/ , https://github.com/GIScience/openrouteservice-py/releases | 2026-11-25 | high (tested) |
| Self-host ORS | Docker (`docker compose up` with the release's `docker-compose.yml`), port 8080→8082. Custom PBF via `ors.engine.profile_default.build.source_file`; enable profiles with `ors.engine.profiles.<name>.enabled=true`. Matrix `maximum_routes` defaults to **2,500** (configurable), and `maximum_routes_flexible` = 25 for non-CH | https://giscience.github.io/openrouteservice/run-instance/running-with-docker , …/configuration/endpoints/matrix | 2026 (ORS v10.1.1, 2026-11-18) | high |
| Self-host RAM | Baden-Württemberg (450 MB PBF) needs 2–4 GB RAM and Germany (3 GB) ~8 GB. Bike profiles need more than car profiles. **Switzerland PBF = 527 MB** (Geofabrik), so expect ~4–6 GB for car+hgv+e-bike | https://giscience.github.io/openrouteservice/run-instance/system-requirements , https://download.geofabrik.de/europe/switzerland/index.html | 2026-12 | medium |
| OSRM | **v26.11.0** (CalVer since 2026; Docker `ghcr.io/project-osrm/osrm-backend`). Pipeline: `osrm-extract -p /opt/car.lua` → `osrm-partition` → `osrm-customize` → `osrm-routed --algorithm mld`. `/table/v1/{profile}/…?annotations=duration,distance`. **`--max-table-size` default 100**, so raise it (e.g. `--max-table-size 10000`). Ships car/bicycle/foot profiles; there is **no HGV or e-bike profile** (you would edit the Lua). Python bindings: `pip install osrm-bindings` (26.10.0, CPython ≥ 3.12 wheels) | https://github.com/Project-OSRM/osrm-backend , https://project-osrm.org/docs/v26.5.0/tools , https://pypi.org/project/osrm-bindings/ | 2026-11-01 | high |
| OSRM public demo | Best-effort only, "excessive use is not allowed", car only. Not for matrix workloads | https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy | 2026 | high |

**Hackathon recommendation.** A Zurich case with ≤ ~200 delivery points needs one 201×201 matrix per profile. That is 40,401 elements, or 5×5 = **25 requests** of ≤ 50×50 blocks (2,500 ≤ 3,500 elements each). Two profiles (`driving-hgv`, `cycling-electric`) come to 50 requests, far below the 500/day matrix quota. So use the **hosted ORS API, compute once and cache to `.npz`**; no infrastructure is needed. Self-host only if you need >~500 points, repeated recomputation, or HGV restrictions in the matrix (25-location cap on hosted). Prefer **ORS self-hosted over OSRM** because ORS ships `driving-hgv` and `cycling-electric` ready to use. OSRM is faster, but you would have to hand-write truck and e-cargo-bike Lua profiles. Fallback with zero dependencies: haversine × detour factor 1.3–1.4 and a mode-specific speed.

```python
import importlib.metadata  # workaround for openrouteservice 2.4.0 import bug on py3.12
import numpy as np, openrouteservice as ors

client = ors.Client(key="YOUR_ORS_KEY")              # base_url defaults to https://api.heigit.org
coords = [(8.5417, 47.3769), (8.5300, 47.3780)]       # (lon, lat)! index 0 = hub

def ors_matrix(coords, profile, block=50):           # 50x50 = 2500 <= 3500 elements per request
    n = len(coords); D = np.zeros((n, n)); T = np.zeros((n, n))
    for s0 in range(0, n, block):
        for d0 in range(0, n, block):
            src = list(range(s0, min(s0 + block, n))); dst = list(range(d0, min(d0 + block, n)))
            r = client.distance_matrix(locations=coords, profile=profile, sources=src,
                                       destinations=dst, metrics=["distance", "duration"], units="m")
            D[np.ix_(src, dst)] = r["distances"]; T[np.ix_(src, dst)] = r["durations"]
    return np.rint(D).astype(np.int64), np.rint(T).astype(np.int64)   # metres, seconds

D_hgv, T_hgv = ors_matrix(coords, "driving-hgv")
D_bike, T_bike = ors_matrix(coords, "cycling-electric")
np.savez("matrices.npz", D_hgv=D_hgv, T_hgv=T_hgv, D_bike=D_bike, T_bike=T_bike)
```
(Untested against the live API, because it needs a key; the client signature was checked against openrouteservice 2.4.0. Note: `None` entries appear for unroutable points. Snap points to roads first or replace them with a large value. Also note the per-request body carries *all* `locations`; for big n, pass only the union of src+dst to stay under payload limits.)

## 8. SimPy – fit assessment

SimPy **4.1.2** (MIT, PyPI 2026-05-24) is a process-based discrete-event simulation library: generator functions `yield` timeouts and requests on shared `Resource`/`Container`/`Store` objects. It is a good fit for **simulating one day at the hub**. Typical uses: CST capsules arriving on a schedule, a limited number of dock doors / pallet-jack staff (`Resource`), a buffer of EUPs (`Store`/`Container`), and vehicles departing per the PyVRP plan with stochastic loading, travel (± noise on matrix times) and service times. It answers questions a static VRP cannot: queueing at loading docks, buffer size, late deliveries under variability, and staff utilisation. It does **not** optimise anything and has no geographic or routing support. Use it *downstream* of the solver (plan → simulate → KPI), not instead of it. With ~150 lines of code it is feasible in a hackathon. Skip it if time is short: deterministic route durations from PyVRP already give the cost and feasibility answer, and SimPy mainly adds a robustness and "hub dock capacity" story for the pitch. (https://pypi.org/project/simpy/ , high.)

## 9. Last-mile cost benchmarks (for sanity checks)

| # | Benchmark | Value | Scope / caveats | Source (date) | Conf. |
|---|---|---|---|---|---|
| S1 | Last mile as a share of total supply-chain cost | about **41%** | survey, global | https://www.capgemini.com/news/last-mile-delivery (2019-01-10) | med |
| S2 | World Economic Forum (WEF) intervention scenario | −25% delivery cost, −30% CO₂ and congestion by 2030 | 100 largest cities | https://weforum.org/reports/the-future-of-the-last-mile-ecosystem (2020-01) | med |
| S3 | Vehicle-only cost per parcel (**excluding labour**), Brussels | bike **€0.10**, diesel van **€1.10**, e-van **€1.05** | Van side simulated; the authors have a commercial stake | https://cyklistforbundet.dk/media/fr1o4woz/data-driven-evaluation-of-cargo-bike-delivery-performance-in-brussels.pdf (2023-11) | med |
| S4 | Full cost per parcel, mixed fleet | 60% bike / 40% e-van **€1.36** vs 100% e-van **€1.41** (dense city, 2023). An optimised mix saves 5% (2023) to 17% (2030) | parcels, includes micro-hub and riders | https://www.innoenergy.com/news-events/study-logistics-companies-could-save-over-half-a-billion-euros-annually-using-mixed-electric-delivery-fleets/ (2024-03-20) | med |
| S5 | Cost per **tour**, Paris B2B | truck €327; Fuso eCanter €211; diesel Canter €184. Cargo-bike scheme about €80 per bike-day (6 tours × 2.9 drops) | structural overhead excluded | Robichet et al., TRR 2022 (doi:10.1177/03611981221086632) | med |
| S6 | **Break-even distance, bike vs truck** | bike cheaper below **about 3.2 km** from the depot at 50 parcels/stop, and below **about 9.7 km** at 10 parcels/stop (driver US$25.17/h for both) | Seattle, model plus observed route | Sheth et al., *Eur. Transp. Res. Rev.* 2019: https://etrr.springeropen.com/track/pdf/10.1186/s12544-019-0349-5 | med–high |
| S7 | German federal study (BMVI "RadLast") | cargo bikes **do not per se lower** last-mile cost; the advantage comes where vans can't park | Germany, optimisation model | https://www.ku.de/fileadmin/160125/Projekt_RadLast/FontaineEtAl2021_BMVI_Potenziale_fuer_Lastenradtransporte_in_der_Citylogistik_final_HQ.pdf (2021) | med |
| S8 | **Zurich: CST traffic effect** | The city rejected the proposed CST hub sites (Albisrieden, Herdern, Oerlikon). It estimates CST would cut **about 3% of surface freight traffic and about 0.3% of all motor traffic** in the city | official statement; important pitch context | https://www.stadt-zuerich.ch/de/aktuell/medienmitteilungen/2024/05/stadt-zuerich-lehnt-die-vorgeschlagenen-logistik-hubs-auf-dem-stadtgebiet-ab.html (2024-05-16) | high |
| S9 | Zurich research project (ZHAW, part-funded by CST) | multi-hub collaborative tours for Zürich-Nord; no public numbers | – | https://www.zhaw.ch/de/forschung/projekt/73239 | low |
| S10 | Swiss parcel prices (customer price, not cost) | PostPac up to 2 kg CHF 10.50; bulky up to 10 / 30 kg CHF 31.00 / 32.50 | upper bound only | https://www.post.ch/de/pakete-versenden/pakete-schweiz | high |
| S11 | Pallet stop sanity check (*derived*) | €184–327 per truck tour ÷ 10–20 B2B drops → **about €10–30 per drop by truck or van** | rough | from S5 | low |

**Gaps:** no published Swiss CHF-per-pallet or CHF-per-stop benchmark for urban pallet distribution (Post, Planzer and Camion Transport tariffs are quote-only); no CST cost-per-pallet figure. The organiser's CHF/km + CHF/h rates combined with the service times above will be more defensible than any external benchmark. Use S3–S6 and S11 only as order-of-magnitude checks: a result far outside **CHF 10–40 per pallet stop (truck/van)** or **CHF 3–10 per bike stop** needs a second look (*derived*, low).

---

# Recommended modelling defaults

| Parameter | Value | Unit | Source | Conf. |
|---|---|---|---|---|
| Model units | metres, seconds, cost in milli-Rappen (integers) | – | PyVRP integer API (§5) | high |
| Capacity dimensions | `[EUP, kg]` (+ `chilled_slots` if cooling matters) | – | §1, §3 | high |
| Cargo bike capacity (CH-legal heavy e-cargo bike) | 1 EUP footprint or 1 roll container; **150–180 kg** | EUP; kg | ASTRA 2025 (§2a), *derived* | med |
| Cargo bike capacity (datasheet, if the jury ignores CH law) | 1 EUP; 200–280 kg | EUP; kg | ONO, Rytle, Mubea datasheets | high |
| Van 3.5 t floor positions | 4 (panel, Master L2/L3) to 5 (eSprinter L3); 8 for a box van with tail lift | EUP | §1 | med |
| Van payload | 850 (organiser) → effectively 5 EUP at 150 kg, 2 EUP at 300–400 kg | kg | organiser, §1 | high |
| 7.5 t truck (reference) | 15 | EUP | TimoCom, emons | high |
| 18 t rigid | **18** | EUP | Gebrüder Weiss, Chalmers | high |
| 40 t semi | **33** | EUP | TimoCom, emons | high |
| Roll containers per EUP floor position (road vehicles) | **1.6** (not 2) | RC/EUP | *derived* geometry | med |
| Typical pallet weights | bakery 150–300; produce 400–600 | kg/EUP | brief; pallet tare 20–25 kg (emons) | med |
| Cargo bike rider wage | 22.56 (GAV minimum, Zurich region); 23.90 (Zurich municipal minimum) | CHF/h gross | syndicom GAV; SRF 2026 | high |
| Cargo bike total cost | **35–40** per hour + **0.10–0.15** per km | CHF | *derived* from wage, leasing, DLR | low–med |
| Cargo bike purchase / lifetime | 10–21k (Mubea → Rytle); 5 years | EUR; years | datasheets; Brussels study | med |
| Cargo bike speed (moving) | **14** (16 on flat; 12 heavy or hills) | km/h | Brussels; London (Possible) | med |
| Cargo bike range per charge | 25–50 (100 for Mubea with 2 batteries; 35 at full load in hills) | km | datasheets | high |
| Van/truck urban speed (if no matrix) | **22** average; 17–18 at rush hour | km/h | TomTom Zurich 2025 | med–high |
| Matrix source | ORS `driving-hgv` (vans and trucks), `cycling-electric` (bikes) | – | §7 | high |
| ORS duration correction | road × 1.2–1.4 (free-flow → congested; check against TomTom); e-bike × 1.3–1.5 (20 km/h → 14 km/h) | factor | *derived* | low–med |
| Haversine fallback detour factor | 1.3 | factor | common practice (no source checked) | low |
| Service time truck/van | **5 min per stop + 2 min per EUP** (3 if indoors) | min | Chalmers 2020, *derived* | med |
| Service time roll container | 1–1.5 per RC | min | *derived* | low–med |
| Service time cargo bike | **3.5 min per stop** + 1–2 min per container | min | arXiv 2409.06730 (median 210–223 s) | med–high / low (swap) |
| Hub loading per trip | 5 + 1 per EUP | min | assumption | low |
| Shift length | 8 (bike) / 9 (driver) | h | GAV 42.5 h/week; assumption | med |
| Reefer van premium | +11–15k (two-compartment +17–22k); −220 kg payload; −20% e-range | CHF; kg; % | Glacier, Renault, Thermo King | low–med |
| Passive insulated roll container | up to 48 h hold time; footprint 0.8 m² | – | Olivo | med |

# Solver recommendation

**Use PyVRP 0.14.1 as the core solver.** Pin it (`pyvrp==0.14.1`, Python ≥ 3.11) because 0.14 changed the API. It natively covers everything this case needs:
- a heterogeneous fleet with the organiser's fixed + CHF/km + CHF/h costs (`VehicleType`), and multi-dimensional `[EUP, kg]` capacity;
- separate routing profiles for road and bike matrices;
- time windows and multi-trip reloading at the hub (`reload_depots`);
- optional clients with prizes, multiple depots and (since 0.14) paired shipments.

It is MIT-licensed, fast (200 clients × 3 vehicle types solved feasibly in 30 s in our test), and its model maps one-to-one onto the cost table. Two gotchas:
- Raise `PenaltyParams(max_penalty=1e9)` when costs are scaled to milli-Rappen.
- Emulate vehicle–client compatibility (chilled → reefer only, bike-only zones) with a zero-capacity extra load dimension.

**Keep OR-Tools 9.15 (pin `<10`) as a fallback** only if a hard requirement appears that free PyVRP can't express: native vehicle–client compatibility, driver breaks, LIFO loading, soft time windows with lateness cost, or hub dock-door constraints.

**Distance and travel-time matrices:** get them once from the hosted ORS API at `api.heigit.org` (`driving-hgv`, `cycling-electric`; 50×50 blocks; well within the free quota for ≤ 200 points). Cache them to disk and apply the congestion / loaded-bike correction factors above. Self-host ORS (not OSRM) only if the point set grows beyond about 500 or HGV restrictions are needed in the matrix.

**SimPy is optional:** add it only to stress-test the chosen plan for hub dock capacity and service-time variability.
