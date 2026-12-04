# Zurich context and demand inputs for CST last-mile modelling

Retrieved 2026-12-04. Public sources only, primary sources preferred (CST, BAV/UVEK Sachplan, Fedlex VRV, Stadt Zürich, ASTRA, BFS, OSM).
Confidence: **high** means primary or legal text read directly. **medium** means a reputable secondary source or a primary source with some ambiguity. **low** means my own derivation or assumption, or a weak source.
Rows marked "own calc." are my computations on open data, run on 2026-12-04.

---

## 0. Key takeaways

1. **CST's real-world status (high).** In September 2025 CST said that building the system is "betriebswirtschaftlich nicht vertretbar" (not commercially justifiable) for now. It cut more than 10 jobs and shifted its focus to city logistics. On 22 Sep 2025 the Confederation, the host cantons and the City of Zurich paused work on the Sachplan (the federal sectoral plan). The Sachplan's first stage had been adopted on 25 Jun 2025. The technology is now rope-hauled, based on funicular technology: 36 km/h, one pallet-size container every 2 s, which matches the case. Public documents place the line in a **tunnel**. The "motorway median" in the case brief is the case's own framing, so treat it as a case assumption.
2. **Zurich hub locations (high).** The Sachplan names these planning perimeters in Zurich: **two "Zürich Zentrum" hubs**, at least one north and one south of the main rail yard (Gleisfeld); **Zürich Oerlikon** (about 11,000 m²); and **Urdorf** (about 15,000 m²). All of them are for fine distribution or regional distribution. Zürich Nord and Zürich Ost are also listed. In 2024 the city rejected CST's earlier sites at Albisrieden, Herdern and Oerlikon.
3. **The national night ban hardly binds the baseline (high).** Under VRV Art. 91a Abs. 1 lit. g, fresh food with a use-by period of 30 days or less is **exempt** from the national ban (22:00–05:00 and Sundays). That covers bread and fresh fruit and vegetables. Zero-emission vehicles up to 4.25 t are exempt too. A direct diesel truck carrying bakery goods can therefore legally leave Härkingen at 03:30. The binding limits are **local**: the pedestrian zones only allow delivery access 05:00–12:00; the Kreis 4/5 local night-driving bans run until 03:00 or 05:30; and the noise rules set Nachtruhe (night quiet) at 22:00–07:00.
4. **Pilot area: Kreis 1 plus Kreis 4/5 (high).** These are the densest districts, with 373, 183 and 172 licensed gastro and food outlets per km² respectively (own calc. on City of Zurich open data). They sit 2–6 km from a Zentrum-Nord hub site, and the city's fruit and vegetable wholesale market (Engrosmarkt, Aargauerstrasse 1) is about 2 km away. Oerlikon is the alternative because a CST hub perimeter is located there.
5. **Congestion (high, TomTom 2025, city area).** Weekday 04:00–06:00 runs at about **34 km/h**, the 07:00–09:00 peak at about **20 km/h** (1.7× the 04:00 travel time), and the 17:00 peak at about **17 km/h** (2.0×). The before-07:00 delivery window falls almost entirely in the free-flow period.
6. **No CST tariff per pallet has been published (high).** CST only says prices must be "competitive with road". The road benchmark for a single pallet moved Zurich to Bern is about CHF 100–200 (low confidence).

---

## 1. CST public facts

| # | Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|---|
| 1.1 | Corporate status | CST says building the system is "currently not commercially justifiable", because the legal framework does not reliably secure private financing. It is refocusing on city logistics and has started consultation on cutting more than 10 jobs. | https://www.cst.ch/wp-content/uploads/2025/09/250908_MM_CST_D.pdf | 2025-09-08 | high |
| 1.2 | Sachplan paused | The Confederation, the cantons and the City of Zurich paused Sachplan work: several requirements of the underground freight transport law (UGüTG) are not met, and the Confederation will not invest public money. Work may resume once open points are clarified. | https://www.srf.ch/news/schweiz/unerfuellte-voraussetzungen-schweiz-legt-projekt-cargo-sous-terrain-voruebergehend-auf-eis ; https://www.cst.ch/cargo-sous-terrain-bund-unterstuetzt-die-vision-verlangt-zusaetzliche-abklaerungen-2/ | 2025-09-22/24 | high |
| 1.3 | Sachplan adopted | The Federal Council adopted the first stage of the Sachplan Verkehr, Teil Unterirdischer Gütertransport (SUG). | https://www.bav.admin.ch/dam/de/sd-web/QE5cCy-jM91H/sachplan-verkehr-teil-unterirdischer-guetertransport.pdf | 2025-06-25 | high |
| 1.4 | First section | From the Zurich area to the Gäu (Neuendorf/Härkingen), **about 75 km, 12 hubs** (Sachplan). CST itself says "Härkingen-Niederbipp to Zurich, about 70 km". | Sachplan p. 21; https://www.cst.ch/wp-content/uploads/2025/04/250424_MM_CST_D.pdf | 2025 | high |
| 1.5 | Route | Zürich Flughafen – Zürich – Urdorf – Spreitenbach – Suhr – Härkingen (SRF says 11 hubs). The Sachplan adds Schafisheim. | SRF link in 1.2; Sachplan OB 8.1 | 2025 | high |
| 1.6 | Consolidation hubs (Gäu) | **Härkingen** is the main hub (about 15,000 m²) and the stage-1 link to western Switzerland. **Neuendorf** has about 15,000 m² plus about 19,000 m² for site development. **Niederbipp** (about 13,000 m²) is planned for a later stage only (Vororientierung). | Sachplan OB 4.1, pp. 37–38 | 2025-06-25 | high |
| 1.7 | Zurich hubs (Sachplan perimeters) | Zürich–Limmattal section: 6–8 hub sites. **Urdorf** (about 15,000 m², collection and regional distribution). **Two hubs "Zürich Zentrum"**, at least one north and one south of the Gleisfeld, size to be clarified, for fine distribution in the city. **Zürich Oerlikon** (about 11,000 m² plus 3,000 m², fine distribution). **Zürich Nord** (airport region: Opfikon, Glattbrugg, Kloten). **Zürich Ost**. The Nord/Ost need "must be clarified". | Sachplan OB 1.1, pp. 28–29 | 2025-06-25 | high |
| 1.8 | Earlier Zurich sites, rejected by the city | Albisrieden (residential area, school-route safety), Herdern (groundwater; would need a 6–7 m transport tube over the rail yard), Oerlikon (densification zone). The city wants at least 3 hubs and a cost-benefit analysis. It estimates CST would cut surface freight traffic in the city by about **3%**, which is about **0.3% of all motorised traffic**. | https://www.stadt-zuerich.ch/de/aktuell/medienmitteilungen/2024/05/stadt-zuerich-lehnt-die-vorgeschlagenen-logistik-hubs-auf-dem-stadtgebiet-ab.html | 2024-05 | high |
| 1.9 | CST/ZHAW benefit claim | More than **5,200 truck-km per day** saved in Zurich by 2050. For 18 t trucks, vehicle-km fall by 22–32%. | https://www.cst.ch/wp-content/uploads/2024/06/240516_MM_CST-reduces-freight-traffic_in_Zurich_by_5200_km_per_day.pdf | 2024-05-16 | medium (company claim) |
| 1.10 | Technology | Rope-hauled system based on proven funicular (Standseilbahn) technology plus conveyors, with vertical lifts at the hubs. **Up to 1,800 pallets/h per direction**; loading and unloading **up to 1,000 pallets/h per site**; design target **45,000 pallets/day**; **max 1 t per pallet**; cycle **2 s per pallet**. | https://www.cst.ch/projekt/ ; https://www.cst.ch/was-steckt-hinter-der-seilbahntechik/ | 2025–2026 | high |
| 1.11 | Speed, spacing, payload | **10 m/s (36 km/h)**; vehicles every **60 m**; **3 pallet-size containers per vehicle**. That works out to one container every 2 s. | https://www.wirsindlogistik.org/2026/04/08/aufs-seil-setzen-wie-das-projekt-cargosousterrain-nun-neu-konzipiert-und-mit-geringeren-kosten-aber-mehr-durchsatz-doch-noch-umgesetzt-werden-soll/ | 2026-04-08 | medium (interview-based trade article) |
| 1.12 | Tunnel geometry | Diameter about 8 m, max gradient 3% at the hubs, 20/30–80 m below ground. This is the March 2024 planning, from before the switch to cable; CST says the new technology allows a smaller diameter. | Sachplan pp. 22, 29, 38 | 2025-06-25 | high (may be outdated) |
| 1.13 | Timeline | Originally 2031. After the April 2025 switch to cable: **2036 at the earliest** (SRF), or "mid-2030s" (2026 article). No timeline has been given since the September 2025 pause. | https://www.srf.ch/news/schweiz/unterirdischer-guetertransport-radikaler-wechsel-bei-der-planung-von-cargo-sous-terrain ; 1.11 | 2025-04-25 / 2026-04 | high |
| 1.14 | Cost | Full network about **CHF 25 bn** after the cable switch, about one third less than before. Earlier estimates were CHF 30–35 bn for the network and about CHF 3–3.6 bn for the first section (pre-2025 concept). | SRF link in 1.13; https://www.srf.ch/news/schweiz/unterirdischer-guetertransport-cargo-sous-terrain-wird-wahrscheinlich-nicht-realisiert | 2025 | medium |
| 1.15 | Tariff or price per pallet | **None published.** CST only says the price must be competitive with road freight. | 1.11; CST media centre https://www.cst.ch/en/media-center/ | 2026 | high (that none exists) |
| 1.16 | Road benchmark per pallet | Single-pallet road transport Zurich to Bern, "from CHF 120"; very short regional runs under CHF 100; express with tail-lift over CHF 200. | https://www.spedifux.ch/en/post/kurierdienst-schweiz-effiziente-palettentransporte-innerhalb-der-schweiz | 2025/26 | low |
| 1.17 | Road distance Härkingen to Zurich (baseline truck) | To Herdern/Engrosmarkt area **66.8 km / 48 min**; to Zürich HB 70.5 km / 55 min; to Oerlikon 72.8 km / 54 min. Free-flow car routing via the OSRM public demo, Härkingen at 47.308 N, 7.817 E. | router.project-osrm.org (own calc.) | 2026-12-04 | medium |
| 1.18 | Implied CST transit time | 70–75 km at 36 km/h gives **about 1 h 57 min to 2 h 05 min** on the line, plus lifts and buffering at both ends. A night truck takes about 50 min, so CST is slower point to point. Its value has to come from bundling, avoiding congestion and time-window decoupling. | derived from 1.4 and 1.11 | — | medium |

---

## 2. Regulations relevant to deliveries

### 2a. National night and Sunday ban (VRV, SR 741.11)

The consolidated text was read from Fedlex (version of 2025-07-01): https://www.fedlex.admin.ch/eli/cc/1962/1364_1409_1420/de

| Rule | Value | Source | Conf. |
|---|---|---|---|
| Night ban | **22:00–05:00** (Art. 91 Abs. 2) | VRV Art. 91 | high |
| Sunday ban | All Sundays plus New Year, Good Friday, Easter Monday, Ascension, Whit Monday, 1 August, Christmas, and 26 December when Christmas is not on a Monday or Friday | VRV Art. 91 Abs. 1 | high |
| Vehicles covered | Heavy motor vehicles (over 3.5 t); semi-trailer tractors with gross combination weight over 5 t; any vehicle towing a trailer over 3.5 t; commercial tractors | VRV Art. 91 Abs. 3; https://www.astra.admin.ch/de/sonntags-und-nachtfahrten | high |
| **Exemption: fresh food** | "Transporte von Lebensmitteln … die nicht tiefgefroren, ultrahocherhitzt oder sterilisiert sind und deren **Verbrauchsfrist höchstens 30 Tage** beträgt" (transport of food that is not frozen, UHT or sterilised and has a use-by period of 30 days or less). This covers bread, fresh fruit and vegetables, and chilled dairy. | VRV Art. 91a Abs. 1 lit. g | high |
| Exemption: zero-emission vehicles | Heavy motor vehicles up to **4,250 kg** with zero-emission drive, where the weight above 3.5 t comes only from the drivetrain (lit. m). Semi-trailer tractors up to 5,750 kg on the same basis (lit. n). | VRV Art. 91a lit. m/n (in force since 2022-04-01) | high |
| Mixed loads | Under exemptions f–j, **one quarter of the load volume may be other goods**. An empty run of **30 min or less** before or after is allowed; longer empty runs need a permit. | VRV Art. 91a Abs. 3 | high |
| Noise duty | "jede vermeidbare Ruhestörung zu unterlassen" (all avoidable disturbance of the peace must be avoided) during ban periods | VRV Art. 91a Abs. 4 | high |
| Permits | Only if a trip is urgent and cannot be avoided by organisational measures. Issued by the canton. | VRV Art. 92; ASTRA page above | high |
| Pending change | A 2025 consultation proposes widening the cut-flower exemption to all "leicht verderbliche Güter" (perishable goods consumed or processed within a day). Food already falls under lit. g. Whether it has been adopted is not verified. | https://www.demokratis.ch/consultazione/t4y6xzgw (UVEK explanatory report, 2025-05-14) | medium |

### 2b. Vehicle dimensions, e-vehicle privileges and charges

| Rule | Value | Source | Date | Conf. |
|---|---|---|---|---|
| Max width | 2.55 m; **2.60 m for temperature-controlled bodies** (insulated walls of at least 45 mm). Local signs can limit width to 2.30 m. | VRV Art. 64 | in force | high |
| Max length | 12.00 m for a rigid motor vehicle or trailer; 16.50 m for an articulated vehicle; 18.75 m for a road train | VRV Art. 65 | in force | high |
| Max weight | 18 t for a 2-axle motor vehicle; 25–26 t for 3 axles; 40 t for combinations | VRV Art. 67 | in force | high |
| City-centre weight or length limits | **No blanket weight or length limit for Zurich's centre was found.** Restrictions are street by street (signage, pedestrian or meeting zones). Check the zone polygons in the `geo_verkehrszonen` dataset (section 4). | Stadt Zürich pages in 2c | 2026 | medium |
| E-vans up to 4.25 t | Category B driving licence (up to 750 kg extra for the battery, since April 2022). **From 2026-10-01:** "no trucks" signs no longer apply, no tachograph and no driving or rest-time rules in domestic traffic, 120 km/h. Also exempt from the night/Sunday ban (2a) and from LSVA. | https://www.astra.admin.ch/de/erleichterungen-fuer-elektro-nutzfahrzeuge-bis-425-tonnen ; https://www.electrive.net/2026/08/21/schweiz-erleichtert-nutzung-von-e-transportern-mit-425-tonnen/ | 2026-08 | medium–high |
| LSVA (heavy vehicle fee) | Euro VI (category 3): **2.39 Rp per tonne-km** since 2025-01-01, after a 5% inflation adjustment. The fee base is the maximum permissible gross weight × km driven in Switzerland, empty km included. | https://www.bazg.admin.ch/de/lsva-berechnung ; https://www.drweb.de/e-lkw-schweiz-lsva-2031/ | 2025 | medium |
| LSVA for e-trucks | **Exempt until end of 2030.** Then a discount of 70% (2031), 50% (2032), 30% (2033), 20% (2034), 10% (2035), and the full rate from 2036. Parliament's final vote was on 2026-10-02 and the referendum period is still running. | https://www.electrive.net/2026/10/06/schweiz-e-lkw-maut-ab-2031/ | 2026-10-06 | medium |
| Low-emission zone | **None found for Zurich.** There is no LEZ or ZEZ in Swiss law today. | search, no hits | 2026 | medium |
| City cargo-bike subsidy | "CarGoVelo für Züri": the city pays **half the purchase price** of an e-cargo bike. | https://www.stadt-zuerich.ch/de/mobilitaet/logistik-gewerbeverkehr.html | 2026 | high |

### 2c. Stadt Zürich local rules

| Rule | Value | Source | Date | Conf. |
|---|---|---|---|---|
| Pedestrian zones in the old town (Niederdorf between Central and Bellevue; left bank from Rudolf-Brun-Brücke via Lindenhof and Münsterhof to Rathausbrücke) | Vehicles may enter **only 05:00–12:00** for loading or unloading (Güterumschlag). Walking pace; no parking. **Loading is allowed anywhere** as long as a **3 m passage** stays free. | https://www.stadt-zuerich.ch/de/mobilitaet/zu-fuss/projekte-und-massnahmen/fussgaengerzone.html | current | high |
| Pedestrian zones (A1) | Driving ban **12:00–05:00**. Day permit for loading outside the window: **CHF 10 per day**. Annual exception permit: CHF 30. | https://www.stadt-zuerich.ch/de/mobilitaet/parkieren/zufahrtsbewilligungen.html | current | high |
| Night-driving ban zones (all motor vehicles, permit CHF 30 per year) | **H1** (Kreis 4: inner Schöneggstrasse, Militärstrasse, Kanonengasse, Hohlstrasse, Feldstrasse) **22:00–05:30**. **K1** (inner Kreis 5, Langstrasse perimeter up to Limmatstrasse and the SBB tracks) **22:00–03:00**. **C1** (Zähringer-/Häringstrasse) 22:00–05:00. **S1** (Müllerstrasse) 22:00–05:00. **L1** (Zollstrasse area) 22:00–03:00 or 05:00; the page layout is ambiguous for this zone. | same page | current | medium (page layout garbled) |
| Langstrasse filter | A 60 m stretch is closed to private traffic **05:30–22:00**; only buses, taxis and bikes may pass. Camera enforcement, CHF 100 fine. Delivery vans must route around it. | https://www.srf.ch/news/schweiz/fahrverbot-in-zuerich-zuercher-langstrasse-in-einem-monat-17-000-autofahrer-gebuesst | 2024-02-21 | medium |
| Zähringer-/Häringstrasse | Becoming a pedestrian zone (works from autumn 2026 to about end of 2027). Loading stays allowed throughout, and marked loading bays are removed. | https://www.stadt-zuerich.ch/de/aktuell/medienmitteilungen/2026/04/aufwertung-der-zaehringer-und-haeringstrasse.html | 2026-04 | high |
| Bahnhofstrasse | **No primary source found for its own delivery hours.** City permit zone B1 covers the left-bank old town bounded by part of Bahnhofstrasse. Model it with the same **05:00–12:00** window plus tram-priority constraints. | permits page above | — | low |
| Noise (city general police ordinance, APV) | **Nachtruhe 22:00–07:00**; during summer time, Fri/Sat from 23:00. Disturbing behaviour outdoors is forbidden during Nachtruhe (Art. 20). Deliveries before 07:00 therefore need quiet equipment: electric vehicles, quiet roll containers, no engine idling. | https://www.stadt-zuerich.ch/dam/web/de/politik-verwaltung/politik-recht/amtliche-sammlung/551/110/551.110-apv-09-2025-v5.pdf (Art. 19–20, in force 2026-04-01) | 2026 | high |
| City freight strategy | "Urbane Logistik und Gewerbeverkehr" has six thrusts: secure hub sites, provide loading space at destinations, minimise vehicle-km, climate-neutral remaining trips, integrated planning, innovation. Pilots: **Planzer Mobile Micro-Hub@Zürich** (since July 2025: a trailer on Ausstellungsstrasse with small Kyburz vehicles for the last metres) and SalüBox (2022–24). | https://www.stadt-zuerich.ch/de/mobilitaet/logistik-gewerbeverkehr.html | 2026 | high |
| Freight share of traffic | Commercial vehicles were about **8.2%** of vehicles on the city's access roads (vans about 6%, heavy goods vehicles about 2.2%; 2013 counts). | ARE, "Wirtschaftsverkehr in urbanen Räumen" (2021), p. ~70: https://www.are.admin.ch/dam/it/sd-web/giPqol7mXls3/bericht-wive-01-01-2021.pdf | 2021 | medium |

### 2d. Cargo bikes and e-bikes

The rules below have applied since 2025-07-01. Sources: Pro Velo summary (https://www.pro-velo.ch/fileadmin/redaktion/Dateien/Velos/2025_Fahrrad-Bike-Bestimmungen_Pro_Velo.pdf) and SRF (https://www.srf.ch/radio-srf-1/verkehr-mobilitaet-neue-regeln-fuer-e-bikes-und-lastenvelos-ab-juli). Confidence: high.

| Category | Assist up to | Motor | Max total weight | Max width | Licence / plate | Cycle infrastructure |
|---|---|---|---|---|---|---|
| Bicycle (VTS Art. 213 ff.) | – | – | per manufacturer | 1.00 m | none | counts as a bicycle; must use cycle paths |
| **Light e-bike** (Art. 18 lit. b) | **25 km/h** | ≤ 0.5 kW | **250 kg** | 1.00 m | no plate; category M only for ages 14–16 | covered by the "Fahrrad" (bicycle) sign, so cycle lanes and paths |
| Fast e-bike (S-Pedelec, Art. 18 lit. a) | **45 km/h** | ≤ 1.0 kW | 200 kg | 1.00 m | plate plus category M licence, helmet | covered by the "Motorfahrrad" (moped) sign; cantons or municipalities decide |
| **Heavy cargo e-bike** (Art. 18 lit. e, 3 or more wheels) | 25 km/h | ≤ 2.0 kW | **450 kg** | 1.00 m | plate plus category M licence | covered by the "Motorfahrrad" sign; not allowed on footways |

Consequence for modelling: a light cargo bike (250 kg total) carries roughly 100–150 kg of payload. A heavy cargo bike (450 kg total) carries roughly 250–300 kg, about one half-pallet roll container (low confidence on payload). The 1 m width limit rules out a full Euro pallet lengthwise. Only an 800 mm-wide footprint fits.

---

## 3. Candidate pilot neighbourhoods, chains and wholesalers

### 3a. Density by Kreis (own calc., 2026-12-04)

Data: City of Zurich licensed food-and-drink outlets ("Gastwirtschaftsbetriebe", 3,488 open sites, CC0), joined to district polygons ("Stadtkreise") from the city's WFS. Cross-checked against OSM (query in section 4).

| Kreis | Area km² | City-licensed sites (all) | of which restaurants, bars, take-away (Gastwirtschaft and similar) | of which small shops and kiosks | **sites/km²** | OSM bakeries / cafés / restaurants+fast food / groceries |
|---|---|---|---|---|---|---|
| **1 (Altstadt, City)** | 1.79 | 667 | 474 | 163 | **373** | 35 / 100 / 317 / 36 |
| **4 (Aussersihl)** | 2.89 | 529 | 385 | 132 | **183** | 16 / 47 / 249 / 49 |
| **5 (Industriequartier)** | 1.98 | 341 | 238 | 87 | **172** | 11 / 29 / 164 / 39 |
| 3 (Wiedikon) | 8.59 | 349 | 231 | 107 | 41 | 15 / 33 / 156 / 34 |
| 8 (Riesbach) | 4.77 | 182 | 121 | 53 | 38 | 12 / 21 / 71 / 25 |
| 6 | 5.07 | 158 | 106 | 49 | 31 | 10 / 16 / 82 / 23 |
| **11 (Oerlikon)** | 13.34 | 394 | 250 | 125 | 30 | 19 / 32 / 162 / 56 |
| 9 | 11.97 | 270 | 157 | 92 | 23 | 13 / 21 / 109 / 48 |
| 2 | 10.98 | 227 | 146 | 66 | 21 | 13 / 23 / 84 / 32 |
| 10 / 12 / 7 | – | 134 / 79 / 155 | – | – | 15 / 13 / 10 | – |

Top statistical quarters by count: Langstrasse (K4) 360, City (K1) 241, Rathaus (K1) 227, Altstetten (K9) 210, **Oerlikon (K11) 200**, Gewerbeschule (K5) 185, Sihlfeld (K3) 181, Escher Wyss (K5) 152. Confidence: high for the counts. The licence type ("Betriebsart") reflects the premises, not the business model.

**How the candidate areas compare (medium):**
- **Kreis 1 (Altstadt).** Highest density by far, and the best showcase. The 05:00–12:00 window fits "before 07:00" deliveries. Constraints: narrow lanes, walking pace, 3 m passage rule, protected townscape (ISOS). Favours small e-vans up to 4.25 t, cargo bikes and roll containers.
- **Kreis 4/5 (Langstrasse, Gewerbeschule, Escher Wyss).** Second highest density, mixed residential and nightlife, so noise is a real risk before 07:00. The H1 night ban until 05:30 and the Langstrasse filter make it a good test of "works in today's rules". It is closest to the Sachplan "Zürich Zentrum" hub perimeters around the rail yard and to the Engrosmarkt.
- **Oerlikon (Kreis 11).** A dense local centre with a named CST hub perimeter (Oerlikon, about 11,000 m²), which gives the cleanest CST story. Lower density across the whole district, and the city objected to heavy-vehicle traffic there.
- **Suggested pilot:** a Zentrum-Nord hub (Herdern/Hardturm area as a proxy) serving a **K5 → K4 → K1 corridor**. Road distances from the proxy point (OSRM): K5 2.1–2.5 km, K4 3.7–3.9 km, K1 5.3–6.0 km, Oerlikon 6.0–6.5 km.

### 3b. Bakery and café chains with about 10 branches in Stadt Zürich

Branch counts are OSM objects inside the city boundary on 2026-12-04, grouped by brand. OSM can double-count a shop and its café, and can miss branches. Confidence for the counts: **low–medium**.

| Chain | OSM branches in city (postcodes) | Notes |
|---|---|---|
| Walter Buchmann ("Buchmann Beck") | 12 (8001–8008, 8032, 8045, 8050, 8057) | Zurich bakery; includes Shopville HB (https://www.sbb.ch/en/travel-information/stations/find-station/zuerich-hb-station/shops/shop-detail.html/geo-baeckerei-buchmann-f33e) |
| **Bäckerei Jung ("jung seit 1976")** | 10 (8001–8008, 8037, 8048) | Directory pages list about 9 sites: Central, Schanzengraben, Altstetten, Vulkanplatz, Wipkingen, Kreuzplatz, Limmatplatz, Bahnhof Enge, Goldbrunnenplatz (https://www.zuerich.com/de/besuchen/restaurants/baeckerei-jung-central). **Closest match to the case's "10 shops".** |
| Hug | 8 | bakery |
| Steiner ("Flughafebeck") | 8 (8004, 8005, 8037, 8049, 8050) | bakery |
| St. Jakob Beck | 7 | bakery / pâtisserie |
| Wüst | 6 (8006, 8008, 8041, 8057) | https://www.zuerich.com/de/besuchen/restaurants/baeckerei-wuest |
| Stocker / John Baker / Babu's | 5 / 4 / 4 | John Baker has 3 confirmed sites: Stadelhofen, Helvetiaplatz, Bahnhofstrasse |
| Sprüngli (confiserie, reference only) | 12 in OSM | About 28–35 shops in Switzerland, many in and around Zurich (https://en.wikipedia.org/wiki/Confiserie_Spr%C3%BCngli) |

### 3c. Fruit and vegetable wholesalers serving Zurich gastronomy

| Supplier | Facts | Source | Conf. |
|---|---|---|---|
| **Engrosmarkt Zürich** (ZEMAG, Aargauerstrasse 1, 8048) | About 40–50 traders in a 6,500 m² hall, trading about **04:15–10:00**, six days a week, with about 700 registered professional buyers. Fruit, vegetables and dairy only; no fish or meat. | https://www.fruitnet.com/fruchthandel/zuricher-großmarkt-produkte-verkaufen-ratschläge-und-informationen-tauschen/227682.article ; https://www.srf.ch/radio-srf-1/radio-srf-1-die-drehscheibe-fuer-fruechte-und-gemuese | medium |
| Ernst Welti AG (Aargauerstrasse 1B) | Family fruit and vegetable wholesaler serving gastronomy, hotels, catering and retail. Sites in Zurich, Zug and Lucerne. | https://zuri.net/de/zurich/obst-gemuese/ernst-welti-ag-16896.htm | medium |
| Marinello & Co AG (Aargauerstrasse 1a) | Has supplied gastronomy for over 100 years with fresh fruit, vegetables and frozen goods. | https://zuri.net/de/zurich/shopping/marinello-und-co-ag-5577.htm | medium |
| Strimport AG, Früchte Bamert | Importer and stand-holders at the Engrosmarkt | https://ch.kompass.com/c/strimport-ag/ch303186/ | low |
| National food-service wholesalers | Transgourmet/Prodega (Coop group), Saviva (Migros group) | general knowledge, not verified here | low |

Modelling hint: the Engrosmarkt is **about 2 km from a Herdern/Hardturm "Zentrum-Nord" hub proxy** (OSRM). It therefore works either as an injection point for step 2 of the case (fruit and vegetables) or as a co-located hub.

---

## 4. Open data for customer locations and demand

### 4a. Overpass QL (tested 2026-12-04 on overpass-api.de: 2,473 objects)

```overpassql
[out:json][timeout:180];
area["boundary"="administrative"]["wikidata"="Q72"]->.zh;   // Stadt Zürich
(
  nwr["shop"~"^(bakery|pastry|confectionery)$"](area.zh);
  nwr["amenity"~"^(cafe|restaurant|fast_food)$"](area.zh);
  nwr["shop"~"^(supermarket|convenience|greengrocer|deli)$"](area.zh);
);
out center tags;   // nodes give lat/lon; ways/relations give a "center"
```

Result counts: restaurant 1,141, fast_food 380, cafe 362, convenience 188, supermarket 166, bakery 125, deli 51, pastry 32, confectionery 9, greengrocer 9.
To filter a chain, add for example `["brand"~"Jung|Buchmann",i]` or `["name"~"^Jung",i]`.
To assign a Kreis, do a point-in-polygon join with the city's Stadtkreise polygons (WFS below). OSM district relations are less reliable than the city's polygons.
The public endpoint was overloaded during a second test. If that happens, retry with backoff or use an Overpass mirror.

### 4b. Stadt Zürich open data (CC0 unless noted)

| Dataset | Use | URL | Conf. |
|---|---|---|---|
| **Gastwirtschaftsbetriebe** | 3,488 licensed outlets with coordinates (LV95 `ekoord`/`nkoord`), `betriebsart`, `kreislang`, `quarlang`, `oeffnungszeit`. Updated 2026-11-30. | https://data.stadt-zuerich.ch/dataset/geo_gastwirtschaftsbetriebe ; GeoJSON via WFS: `https://www.ogd.stadt-zuerich.ch/wfs/geoportal/Gastwirtschaftsbetriebe?SERVICE=WFS&VERSION=1.1.0&REQUEST=GetFeature&TYPENAME=gastwirtschaftsbetriebe&OUTPUTFORMAT=application/vnd.geo%2Bjson` | high |
| Stadtkreise polygons | Kreis assignment | https://data.stadt-zuerich.ch/dataset/geo_stadtkreise ; WFS layer `adm_stadtkreise_a` at `https://www.ogd.stadt-zuerich.ch/wfs/geoportal/Stadtkreise` | high |
| Verkehrszonen | Polygons of pedestrian zones, meeting zones and 30 km/h zones, with in-force dates | https://data.stadt-zuerich.ch/dataset/geo_verkehrszonen | high |
| Public street parking (2021) | Includes parking type and maximum duration; usable for loading-bay proxies | https://data.stadt-zuerich.ch/dataset/geo_oeffentlich_zugaengliche_strassenparkplaetze_ogd | medium |
| Motor-traffic counts, hourly since 2012 | Time-of-day volume profiles | https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031 | high |
| STATENT workplaces and employees by industry cluster (citywide, annual) | Scaling businesses to employees | https://data.stadt-zuerich.ch/dataset/bfs_wir_statent_ast_beschaeftigte_vza_branchencluster_jahr_od2555 | high |
| STATENT by quarter and NOGA industry code | Older release (published 2012) | https://data.stadt-zuerich.ch/dataset/wirtschaft-arbeitsstaetten-beschaeftigte-jahr-quartier-noga | medium |

City key figure: 545,295 employees in 47,829 workplaces in 2024 (https://www.stadt-zuerich.ch/de/aktuell/news/2026/unternehmens-zahlen-2024.html). Confidence: medium.

### 4c. BFS and federal sources

| Source | What it gives | URL | Conf. |
|---|---|---|---|
| STATENT hectare geodata (BFS GEOSTAT) | About 600 attributes (workplaces and employees by NOGA 2008) per 100 m cell; open by request | https://www.bfs.admin.ch/bfs/en/home/services/geostat/swiss-federal-statistics-geodata/business-employment/structural-business-statistics-statent-from-2011-onwards.html | high |
| Goods transport survey (GTE, heavy vehicles) | Trips, loads, commodity type (NST), origins and destinations; microdata on request | https://www.bfs.admin.ch/bfs/de/home/statistiken/mobilitaet-verkehr/erhebungen/gte.html | high |
| Light goods vehicle survey (LWE) | Vans: 2023/24 about **5.1–5.2 bn km** per year, **8%** of road vehicle-km, only **37%** of van-km mainly for goods transport | https://www.bfs.admin.ch/bfs/de/home/statistiken/mobilitaet-verkehr/erhebungen/lwe.html ; https://www.admin.ch/de/newnsb/nq9bOAi0Hgvg9a3qW70s3 | high |
| ARE study "Wirtschaftsverkehr in urbanen Räumen" | Swiss urban freight baseline: 89% of goods-transport volume touches urban areas; freight volume scales with population plus employees | https://www.are.admin.ch/dam/it/sd-web/giPqol7mXls3/bericht-wive-01-01-2021.pdf | high |

### 4d. Delivery frequency and drop size (no Swiss primary data found)

| Business | Frequency | Drop size | Basis | Conf. |
|---|---|---|---|---|
| Bakery or café branch supplied from a central bakery | **Daily, 6–7 days a week**, before opening (case: before 07:00) | **2 pallets per shop** (case) | Case brief; industry practice of night baking with early-morning delivery (https://www.deutsche-handwerks-zeitung.de/?p=93956) | medium |
| Restaurant or café, fruit and vegetables from one wholesaler | 3–6 times a week | 1–6 crates (15–80 kg), or 0.25–0.5 roll container | assumption. Benchmarks: Amsterdam hospitality businesses reach up to about 40 deliveries a week from all suppliers combined (https://de.slideshare.net/WaltherPloosvanAmste/citylogistics-in-amsterdams-oude-pijp). In Basel and Bern, "fresh goods for cafés, bars, restaurants" is the second-largest inner-city delivery segment, at 13.6% of shops. | low |
| Small grocery or convenience store | Daily | 1–3 roll containers | assumption | low |
| Inner-city shops in general | Over 50% receive parcels or courier-express-parcel (KEP) / groupage consignments; only 8% receive pallet consignments | Bern city logistics concept (June 2020), Table 2: https://bern.ch/politik-und-verwaltung/stadtverwaltung/sue/amt-fur-umweltschutz/umwelt-und-energie/fachstelle-mobilitatsberatung/projekte-und-berichte/konzept-stadtlogistik-bern-1/logistikkonzept-stadt-bern-abschlussbericht-def-1.pdf | medium |

---

## 5. Pallet and roll-container weights

| Item | Value | Source | Conf. |
|---|---|---|---|
| EPAL 1 Euro pallet | 1,200 × 800 × 144 mm, tare about **25 kg**, safe working load **1,500 kg** | https://www.epal-pallets.org/eu-en/load-carriers/epal-euro-pallet | high |
| CST limit per pallet | **1,000 kg max** | https://www.cst.ch/projekt/ | high |
| Bread density | 0.22–0.27 g/cm³ (220–270 kg/m³) for common yeast breads | https://modernistcuisine.com/2018/06/ | medium |
| Bakery crate | 600 × 400 × 280 mm, 57 L, tare 2 kg (a 130 mm-high crate is rated at 15 kg max) | https://transoplast.de/produkt/baeckerkiste-stapelbehaelter-r128-600-x-400-x-h-280-mm-verstaerkter-boden/pdf/ | medium |
| **Bakery pallet, gross** | **About 200–350 kg; default 250 kg.** Derivation: 4 crates per layer × 6 layers = 24 crates = 1.37 m³ × 0.25 t/m³ × 60–80% fill = 205–275 kg of product, plus 48 kg of crates and 25 kg of pallet. Volume-limited, not weight-limited. | own calc. | low–medium |
| Produce crate (IFCO-type returnable crate) | 600 × 400 mm, tare 1.8 kg, **max load 17.6–18.8 kg**, 9–11 layers per pallet | https://catalogue.fyffes.com/wp-content/uploads/2026/05/IFCO-DS-1007-CAJA-ORO-DE-EN-1.pdf | high (spec) |
| **Fruit and vegetable pallet, gross** | **About 450–750 kg; default 550 kg.** Euro pallet: 4 crates × 9–11 layers = 36–44 crates × 10–15 kg typical fill = 360–660 kg net, plus about 70–80 kg of crates and 25 kg of pallet. At max crate load the ceiling is about 900 kg. | own calc. | low–medium |
| Roll container, food-retail type | 724 × 815 × 1,678 mm, tare 31 kg (Transoplast); 720 × 810 × 1,800 mm, **500 kg** max (Kaiserkraft); 700 × 800 mm nestable, 400 kg | https://dev.transoplast.de/produkt/rollcontainer-rollbehaelter-815-x-724-mm-2-seitenwaende-und-1-rueckwand-verzinkt-rot/pdf ; https://www.galaxus.de/en/s4/product/kaiserkraft-steel-roll-container-500-kg-transport-carts-9158284 | medium |
| Half-pallet roll container | 800 × 600 mm, 250–500 kg dynamic load. **Two of them equal one Euro pallet footprint** (1,200 × 800). | https://transoplast.de/wp-content/uploads/2025/05/TP_Food_DE_2024.pdf ; https://www.bueromarkt-ag.de/rollwagen,h-hmh.html | medium |
| Pallet-to-roll-container ratio | **1 pallet ≈ 2 roll containers** by footprint and volume. This matches the case's container definition. | case brief; geometry | medium |
| Truck capacity reference | An 18 t (e-)truck carries about **30 roll containers** (German pilot of quiet night delivery with an e-truck between 22:00 and 24:00) | Bern concept (above), project summary of the "GeNaLog" pilot | medium |

---

## 6. Congestion and speeds (TomTom Traffic Index 2025, Zurich city area)

Source: https://www.tomtom.com/traffic-index/zurich-traffic/ (2025 data, read on 2026-12-04). The hourly table was parsed from the page HTML. The data comes from car probe vehicles on all roads in the city area, highways included. Delivery trucks will be somewhat slower, and pedestrian zones are walking pace.

| Metric | Value | Conf. |
|---|---|---|
| Average congestion level | 48.9% (2nd in Switzerland after Geneva) | high |
| Average travel time per 10 km | 26 min 47 s | high |
| Morning rush | 10 km in 30 min 56 s, 19.4 km/h, congestion 72.2% | high |
| Evening rush | 10 km in 34 min 53 s, **17.2 km/h**, congestion 93.3% | high |
| Hours lost in rush hour per year | 116 h | high |
| Average highway speed | 63 km/h | high |

Weekday average by hour (own calc. from the TomTom hourly travel-time table, City area, 10 km):

| Hour | 00 | 02 | 03 | **04** | **05** | **06** | **07** | **08** | 10 | 12 | 15 | 16 | **17** | 18 | 20 | 22 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| min per 10 km | 22.0 | 20.3 | 19.6 | **17.6** | **17.7** | **23.3** | **29.4** | **30.8** | 27.2 | 26.9 | 28.9 | 32.9 | **34.7** | 30.6 | 24.4 | 23.1 |
| km/h | 27.3 | 29.5 | 30.7 | **34.1** | **33.8** | **25.8** | **20.4** | **19.5** | 22.0 | 22.3 | 20.8 | 18.2 | **17.3** | 19.6 | 24.6 | 26.0 |
| factor vs 04:00 | 1.25 | 1.15 | 1.11 | 1.00 | 1.01 | 1.32 | 1.67 | 1.75 | 1.55 | 1.53 | 1.64 | 1.87 | 1.97 | 1.74 | 1.39 | 1.31 |

Saturday and Sunday stay at about 19–21 min per 10 km until 09:00. Confidence: high for the TomTom figures, medium for my parsing.

---

## 7. Recommended modelling defaults

| Parameter | Value | Unit | Source | Conf. |
|---|---|---|---|---|
| Consolidation hub location | Härkingen (SO), main Gäu hub (47.308 N, 7.817 E) | – | Sachplan OB 4.1 | high |
| City distribution hub (CST) | "Zürich Zentrum Nord" perimeter. Proxy: Herdern/Hardturm area (47.392 N, 8.503 E). Alternative: Oerlikon (47.411 N, 8.545 E). | – | Sachplan OB 1.1 (perimeter); exact point is my assumption | medium (perimeter) / low (point) |
| CST line length | 70 (sensitivity range 67–75) | km | CST; Sachplan | high |
| CST line speed | 36 | km/h | CST interview 2026; case | medium–high |
| CST line transit time | ≈ 117 (70 km); add about 10–15 min per end for lift and buffering | min | derived; buffer is my assumption | medium / low |
| CST line capacity | 1 container per 2 s, i.e. 1,800 per hour per direction | containers/h | CST project page | high |
| CST hub handling capacity | 1,000 | pallets/h per site | CST project page | high |
| CST container | 1 Euro pallet or 2 roll containers; ≤ 1,000 kg | – | case; CST | high |
| CST tariff | not published; run scenarios at CHF 20–120 per container | CHF/container | my assumption; road benchmark CHF 100–200 per single pallet | low |
| Baseline truck distance, Härkingen to Zurich hub area | 67 (to K1: 72) | km | OSRM | medium |
| Baseline truck free-flow time | 48 (to K1: 56) | min | OSRM | medium |
| City speed 04:00–06:00 | 34 | km/h | TomTom 2025 | high |
| City speed 06:00–07:00 | 26 | km/h | TomTom 2025 | high |
| City speed 07:00–09:00 (peak) | 20 | km/h | TomTom 2025 | high |
| City speed 10:00–15:00 | 21–22 | km/h | TomTom 2025 | high |
| City speed 17:00 (peak) | 17 | km/h | TomTom 2025 | high |
| Highway speed (average) | 63 | km/h | TomTom 2025 | high |
| Speed in pedestrian zones | ≈ 5–6 (walking pace) | km/h | Stadt Zürich rule; numeric value is my assumption | medium |
| Hub to customer distances (Zentrum-Nord proxy) | K5 2.1–2.5; K4 3.7–3.9; K1 5.3–6.0; Oerlikon 6.0–6.5 | km | OSRM | medium |
| Delivery deadline, bakery | 07:00, 7 days a week | – | case | high |
| Earliest access, old-town pedestrian zones | 05:00 (window 05:00–12:00; outside it, day permit CHF 10) | time | Stadt Zürich | high |
| Earliest access, Kreis 4 H1 zone | 05:30 (or permit CHF 30 per year) | time | Stadt Zürich | medium |
| Earliest access, inner Kreis 5 K1 zone | 03:00 | time | Stadt Zürich | medium |
| National night ban (vehicles > 3.5 t) | 22:00–05:00; **fresh food with use-by ≤ 30 days is exempt**; ≤ 25% other goods allowed | – | VRV Art. 91/91a | high |
| Zero-emission van exemption | ≤ 4.25 t: exempt from the night ban and LSVA; category B licence | – | VRV Art. 91a lit. m; ASTRA | high |
| Noise quiet hours | 22:00–07:00 | – | APV Art. 19 | high |
| Bakery demand per shop | 2 | pallets/day | case | high |
| Bakery pallet gross weight | 250 (range 150–350) | kg | own calc. | low–medium |
| Fruit and vegetable pallet gross weight | 550 (range 450–750) | kg | own calc. from IFCO specs | low–medium |
| Fruit and vegetable drop per gastro customer | 0.25–0.5 roll container (≈ 60–150 kg), 3–6 times a week | – | assumption | low |
| Roll container | 800 × 600 (half pallet) or 720 × 810 mm; tare ≈ 30 kg; ≤ 400–500 kg | – | supplier specs | medium |
| Pallet-equivalent of a roll container | 0.5 | pallets | geometry; case | medium |
| Euro pallet tare / safe working load | 25 / 1,500 | kg | EPAL | high |
| 18 t truck capacity | ≈ 30 roll containers (≈ 15 pallets) | units | GeNaLog pilot via Bern concept | medium |
| Max width, temperature-controlled truck | 2.60 | m | VRV Art. 64 | high |
| Max gross weight, 2-axle truck | 18 | t | VRV Art. 67 | high |
| Light cargo e-bike | ≤ 250 kg total, ≤ 1.0 m wide, 25 km/h, uses cycle lanes | – | VTS Art. 18 (1.7.2025) | high |
| Heavy cargo e-bike | ≤ 450 kg total, ≤ 1.0 m wide, 25 km/h, plate plus category M licence | – | VTS Art. 18 (1.7.2025) | high |
| LSVA, diesel Euro VI | 2.39 Rp × t (max gross weight) × km | CHF | BAZG / secondary source | medium |
| LSVA, e-truck | 0 until 2030 (70% discount in 2031, full from 2036) | – | Parliament, 2 Oct 2026 | medium |
| Pilot area density (licensed outlets) | K1 373, K4 183, K5 172, K11 30 | per km² | own calc., Stadt Zürich open data | high |

### Open gaps and caveats

- **Bahnhofstrasse delivery hours** and any **street-specific weight limits** in Kreis 1: no primary source found. Check signage, or the polygons in `geo_verkehrszonen`.
- **CST in a motorway median** is not in public CST documents, which describe a tunnel. Use the case's framing, but state it as a case assumption.
- **Delivery frequency and drop size for gastronomy and small grocery:** no Swiss primary data found. Values above are assumptions; run them as sensitivity cases.
- **The 2025 VRV consultation** (perishable goods, empty runs) may have changed Art. 91a/92 after 2025-07-01. Re-check Fedlex before the pitch.
- **Hub location:** the case's Zurich distribution hub is not fixed publicly. The Sachplan gives only perimeters, and the city rejected the earlier sites.
