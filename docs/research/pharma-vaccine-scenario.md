# Pharma / vaccine + food demand scenario for the CST case

Research for START Hack Zurich 2026, Cargo sous terrain case. Compiled on 4 Dec 2026.

**Confidence labels**
- **H (high):** a primary source (authority, statute, company, official statistics) that I read directly.
- **M (medium):** a secondary or trade source, an older figure, a search-result summary I did not open myself, or a simple derivation from H facts.
- **L (low):** our own estimate or assumption, or an undated or unverified source. Every L value is a tunable scenario parameter.

All volumes are per working day unless stated otherwise. RC = roll container. EUP = Euro pallet (1200 × 800 mm). Per the CST datapack, one CST container slot holds 1 EUP or 2 RC.

---

## 0. Key takeaways

1. **"GKS" almost certainly means GSK** (GlaxoSmithKline AG, Baar ZG). GSK sells several of the relevant vaccines in Switzerland: Fluarix (flu), Shingrix (shingles) and Arexvy (RSV). However, I found no GSK manufacturing or warehouse site in Switzerland. Vaccines are imported, stored at a pre-wholesaler and distributed through full-line wholesalers. **The realistic CST shipper is therefore the wholesaler, not GSK.** The leading wholesaler, **Galexis (Galenica), sits in Niederbipp, about 9.5 km straight-line from Härkingen, i.e. at the planned CST consolidation hub.** Avosano (ex Amedis + Voigt) also runs a Niederbipp site, and the pre-wholesale market leader Alloga is about 31 km away in Burgdorf.
2. **The January change is not that pharmacies may now sell or give vaccines.** Pharmacies may already vaccinate in all 26 cantons; flu, COVID-19 and FSME are allowed everywhere. What changes on **1 Jan 2027** is payment. Prophylactic vaccinations given in pharmacies to people aged **16+**, *without a doctor's prescription*, will be **paid by mandatory health insurance (OKP)**. This covers the vaccine, the injection and the counselling, and is exempt from the deductible (franchise). The legal basis is the KVG revision "Kostendämpfungspaket 2" and the new KLV Art. 4a para. 1 lit. e and para. 1bis. Expect **more pharmacy vaccinations**: 74% of people say they would get vaccinated in a pharmacy if it were reimbursed. Germany has a similar pharmacy-vaccination expansion starting on 1 Jan 2027, which may be where the "from January" remark came from.
3. **Vaccines are a small, high-priority niche by volume.** Switzerland uses about **1.2–1.3 million flu doses per season**. That is roughly 70–130 refrigerated EUP for the *whole country* (estimate). To get a *big* realistic pharma flow, model the **daily pharmacy replenishment** (about 133 million packs a year through pharmacies) and treat vaccines as a seasonal **2–8 °C surge layer** with tight time windows.
4. **Co-loading with food is legally possible but adds complexity.** GDP requires that medicines are protected from temperature excursions and contamination and are stored apart from goods that could affect them. It does not ban mixed transport. Recommended model: **keep each CST container to a single shipper** (pharma totes in one container, bread in another) and allow co-loading only on the last-mile vehicle, with pharma in sealed, qualified totes or cold boxes.
5. **Capacity is not the bottleneck.** The scenario below needs about **110–170 CST container slots a day** for the City of Zurich. That is under 0.3% of the 60,000/day system capacity, or under 6 minutes of one direction's 1,800 containers/hour. The interesting problems are the **time windows** (bakery 04:30–06:30, F&V 05:30–10:00, pharmacies 06:30–08:00 and 13:00–15:30), **cold chain** and **last-mile VRPTW**.

---

## 1. Regulatory change: vaccinations in Swiss pharmacies

| # | Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|---|
| 1.1 | What changes | From **1 Jan 2027**, qualified pharmacists may give **prophylactic vaccinations (vaccine + injection) and vaccination counselling** under KLV Art. 12a **at the expense of the OKP, without a doctor's prescription**, for insured persons **aged 16+**, with some exceptions | BAG commentary on KLV amendments (Art. 4a para. 1 new lit. e and para. 1bis): https://www.bag.admin.ch/dam/it/sd-web/hB7uwEMylr2J/Kommentar%20zu%20den%20%C3%84nderungen%20der%20KLV%20per%201.7.2026%20und%201.1.2027.pdf | Amendment of 9 Jun 2026 (AS 2026 336, published 24 Jun 2026) | H |
| 1.2 | Official announcement | EDI/BAG press release: "pharmacists may newly carry out prophylactic vaccinations at the expense of the OKP". The aim is higher adult vaccination rates, e.g. against flu and FSME. "Die Änderung tritt am 1. Januar 2027 in Kraft." | https://www.bag.admin.ch/de/newnsb/DgXtqEXNUEgU6d5EWY3DA | 11 Jun 2026 | H |
| 1.3 | Legal basis | Parliament amended **KVG Art. 26** (cost-containment package 2, adopted **21 Mar 2025**). Pharmacists may now bill prevention services within cantonal or national programmes to the OKP without a doctor's order. | BAG commentary (as 1.1) | 2026 | H |
| 1.4 | Deductible | Vaccinations under KLV Art. 12a have been **exempt from the deductible (franchise) since 1 Jan 2026**. The 10% co-payment (Selbstbehalt) still applies, according to BAG. | BAG commentary; https://www.bag.admin.ch/de/prophylaktische-impfungen | 2026 | H (franchise) / M (Selbstbehalt) |
| 1.5 | Examples named | "Impfung gegen Grippe, Covid-19, FSME oder Herpes Zoster und diverse Auffrischimpfungen" (flu, COVID-19, FSME, herpes zoster and various boosters) | BAG commentary | 2026 | H |
| 1.6 | Exceptions (still need a doctor's order for OKP payment) | Immunodeficiency; unknown vaccination status; pregnancy; **live vaccines**; post-exposure vaccination (except tetanus after an injury in fully immunised people); catch-up of basic DTP/polio immunisation; Mpox | BAG commentary | 2026 | H |
| 1.7 | Who may vaccinate | Federal pharmacy title from 2022, or the FPH certificate "Impfen und Blutentnahme". **Cantons** grant the vaccination authorisation and decide which vaccines are allowed (HMG Art. 24 para. 3). | BAG commentary | 2026 | H |
| 1.8 | Status before 2027 | Without a prescription, pharmacy vaccinations are **not** paid by the OKP; the patient pays. With a prescription, the OKP pays for the vaccine but not for the injection in the pharmacy. | https://www.bag.admin.ch/de/prophylaktische-impfungen (per search summary) | 2026 | M |
| 1.9 | Which cantons allow it today | **All 26 cantons** allow pharmacy vaccination from **age 16**, and **flu, COVID-19 and FSME are allowed in every canton**. **ZH**: everything except MMR and varicella; **RSV and herpes zoster allowed**. **BE, BL, BS, LU, SO, SZ, VS**: all listed vaccines allowed. Most restrictive: **FR** (no hepatitis, HPV, meningococcus, pneumococcus, zoster, varicella, RSV, rabies), **SG**, **GL**. | pharmaSuisse, "Erlaubte Impfungen in der Apotheke nach Kantonen (Stand 11.11.2026)": https://pharmasuisse.org/system/files/media/documents/2026-09/260902_Erlaubte%20Impfungen%20in%20der%20Apotheke%20nach%20Kantonen.pdf | 11 Nov 2026 | H |
| 1.10 | Share of pharmacies vaccinating | "Two out of three pharmacies" offer vaccination without appointment or prescription | pharmaSuisse "Fakten und Zahlen 2025": https://pharmasuisse.org/system/files/media/documents/2026-09/A4_Fakten_und_Zahlen_2025_DE%202-9-2026_0.pdf | Oct 2026 (data 16 Oct 2026) | H |
| 1.11 | Demand signal | About **25%** of the population has already been vaccinated or advised in a pharmacy. **74%** (47% "yes" + 27% "rather yes") would get vaccinated in a pharmacy **if the OKP paid** (Sotomo survey, Aug 2025; 2022: 69%). | pharmaSuisse "Fakten und Zahlen 2025" | Oct 2026 | H (survey) |
| 1.12 | Tariffs | pharmaSuisse says the tariff basis still has to be negotiated with insurers so that OKP payment works from 1 Jan 2027. **I found no public tariff agreement** as of 4 Dec 2026. | pharmaSuisse press release: https://pharmasuisse.org/system/files/media/documents/2026-06/Medienmitteilung%20Impfen_11.6.26_de.pdf | 11 Jun 2026 | H (statement) / L (status) |
| 1.13 | Not the January change: Epidemics Act | The EpG revision (business 25.069) passed the Council of States and is in the National Council committee (Nov 2026). It lets the Federal Council procure or produce vaccines when shortages occur. BAG's provisional entry into force is **2029**. | https://www.parlament.ch/press-releases/Pages/mm-sgk-n-2026-11-20.aspx ; https://www.bag.admin.ch/de/revision-epidemiengesetz | Nov 2026 | M |
| 1.14 | Not the January change: Therapeutic Products Act | Since **2019** (revised HMG), pharmacists may dispense some prescription-only medicines without a prescription in justified cases. | pharmaSuisse "Fakten und Zahlen 2025" | Oct 2026 | H |
| 1.15 | Possible confusion with Germany | Germany's pharmacy reform (ApoVWG) and its extended vaccination agreement also start on **1 Jan 2027** (all inactivated vaccines in pharmacies, 18+) | https://www.pharmazeutische-zeitung.de/neue-schutzimpfungen-koennen-starten-172150/ | 2026 | M |

**Expected effect on pharmacy vaccine volume (estimate, L).** No public Swiss figure for vaccinations given in pharmacies was found. A trade article from about 2023 reports only 7,258 flu shots in pharmacies in 15 cantons, which is clearly outdated (https://www.lequotidiendupharmacien.fr/exercice-pro/politique-de-sante/suisse-400-pharmacies-pretes-vacciner-contre-la-grippe, L). Scenario assumption: pharmacies give **about 20%** of adult flu doses in 2026/27. With OKP payment this rises to **about 35%** in 2027/28 and **40–45%** in later seasons. Total flu demand also grows slightly (+5–10%) because the payment barrier falls. These are tunable parameters.

---

## 2. GSK in Switzerland and other vaccine suppliers

### 2.1 GSK ("GKS")

| Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|
| Legal entity / HQ | **GlaxoSmithKline AG, Neuhofstrasse 4, CH-6340 Baar (ZG)**; phone +41 31 862 21 11 | https://www.gsk.com/en-gb/locations/switzerland/ ; https://medical.gsk.com/en-ch/contact-us | 2026 | H |
| HQ coordinates | 47.19036 N, 8.51344 E (address geocoded via geo.admin.ch) | api3.geo.admin.ch SearchServer | 4 Dec 2026 | H |
| Employees | About 260: about 140 in the local organisation and about 120 in a global oncology hub (opened Aug 2022) | gsk.com Switzerland page; https://www.greaterzuricharea.com/en/success-stories/gsk-switzerland | 2026 | H |
| Older / second site | Talstrasse 3(-5), 3053 Münchenbuchsee (BE). Third-party listings still show it, and a Bern-area phone number is still used. Unclear whether it is still active. | Search summaries of ichgcp.net, fhir.ch, job ad of Apr 2025 | 2016–2025 | M/L |
| Swiss production or logistics | **None found.** GSK's Swiss page mentions commercial and oncology activities only. | gsk.com | 2026 | M |
| Direct ordering channel | **gskvaccinesdirect.ch**: online direct orders from the manufacturer for registered medical practices, hospitals and **pharmacies**. The page does not name the logistics partner. | https://www.gskvaccinesdirect.ch/ | 2026 | H |
| Vaccines sold in CH (verified) | **Fluarix** (flu; one of the 2026 flu vaccines in CH, listed by BAG; packs of 1 or 10 prefilled syringes on compendium.ch); **Shingrix** (herpes zoster; Swissmedic approval Oct 2021; BAG/EKIF recommend it for people 50+ and immunocompromised people 18+; listed for reimbursement from 1 Feb 2022); **Arexvy** (RSV; Swissmedic approval 2 May 2024) | https://www.bag.admin.ch/de/saisonale-grippe-influenza ; https://compendium.ch/product/1561321-fluarix-tetra-m-sep-nad-2024-2025 ; https://www.swissmedic.ch/swissmedic/de/home/ueber-uns/publikationen/public-summary-swiss-par/public-summary-swiss-par-shingrix.html ; https://www.swissmedic.ch/swissmedic/de/home/ueber-uns/publikationen/public-summary-swiss-par/public-summary-swiss-par-arexvy.html | 2021–2026 | H |
| Other GSK vaccines (portfolio; CH listing not individually verified) | Boostrix (dTpa), Engerix-B, Havrix, Twinrix (hepatitis), Bexsero (MenB), and probably Priorix, Varilrix, Infanrix hexa, Rotarix and Menveo | https://www.gsk.com/en-gb/products/our-vaccines/ | 2026 | M (portfolio) / L (CH availability) |
| Where GSK vaccines are made | Belgium (Wavre, Rixensart, Gembloux) is "the heart of GSK Vaccines". **Dresden (DE)** mainly produces the flu vaccine **Fluarix** (>50 million doses a year). Swiss supply therefore comes by road from BE or DE to a Swiss pre-wholesaler. | https://be.gsk.com/en-be/company/at-a-glance ; https://de.gsk.com/media/7665/aus-dresden-fu-r-die-welt-35-jahre-impfstoffproduktion.pdf | 2022–2026 | M |
| Swiss pre-wholesaler used by GSK | **Not verified.** Alloga works for about 120 pharma partners, but I found no public confirmation that GSK is one of them. | — | — | L |

**Other company names that "GKS" might mean.** For the *logistics* role, **Galexis / Galenica** fits best: it is the leading wholesaler and is located at the CST origin hub. Among flu-vaccine makers, **Sanofi** (Vaxigrip, Efluelda) is GSK's main competitor. I found no Swiss pharma company called "GKS".

### 2.2 Other major vaccine suppliers in Switzerland (brief)

| Company | Swiss site(s) | Vaccines relevant here | Source | Conf. |
|---|---|---|---|---|
| Sanofi (sanofi-aventis (schweiz) ag) | Route de Montfleury 3, 1214 **Vernier (GE)**; also **Rotkreuz (ZG)**; about 150–200 staff | **Vaxigrip, Efluelda** (high-dose flu for 75+, or 65+ with a risk factor) | https://www.sanofi.com/de/schweiz ; https://gesundheit.lu.ch/-/media/Gesundheit/Dokumente/Humanmedizin/Schulgesundheit/Schulimpfungen/Bestellformular_Schulimpfungen_Sanofi_Pasteur.pdf ; BAG flu page | M (sites) / H (flu products) |
| Pfizer AG | Schärenmoosstrasse 99, 8052 **Zürich** (inside the city) | Comirnaty (COVID), FSME-Immun (TBE), probably also Prevenar and Abrysvo (RSV) | https://fhir.ch/ig/ch-vacd/Organization-TC-ORG-PFIZER.html ; BAG Encepur/FSME-Immun limitation notices | M |
| MSD Merck Sharp & Dohme AG | **Lucerne**: new HQ "One Roof", Rösslimatt, opened 2026 (formerly Werftestrasse 4) | Gardasil 9 (HPV), MMR/varicella and pneumococcal vaccines (not individually verified) | https://www.s-ge.com/invest/de/artikel/news/msd-eroeffnet-neuen-schweizer-hauptsitz | M / L (products) |
| Moderna Switzerland GmbH | Peter Merian-Weg 10, 4052 **Basel** | Spikevax (COVID; BAG Sept 2026: Comirnaty and Spikevax recommended equally) | https://www.s-ge.com/en/article/news/20203-life-science-moderna-location-basel ; https://www.bag.admin.ch/fr/ofsp-bulletin-2026-2-43 | M |
| CSL Seqirus | No Swiss vaccine site found. CSL Behring is in Bern (plasma products; general knowledge). | **Flucelvax Tetra not available in CH in 2026** (BAG) | https://www.bag.admin.ch/de/saisonale-grippe-influenza | H (Flucelvax) / L (site) |
| Bavarian Nordic Berna GmbH | Oberriedstrasse 68, 3174 **Thörishaus (BE)**: the **only Swiss vaccine manufacturing site found** (oral vaccines, e.g. Vivotif) | Encepur (TBE), travel vaccines | https://www.bavarian-nordic.com/locations/bern.aspx | M |
| Influvac (flu) | Marketing authorisation holder not verified (Abbott / Viatris) | Influvac is one of the 4 flu vaccines on the 2026 CH list | BAG flu page | H (product) / L (company) |

**2026 flu vaccine line-up (BAG):** Fluarix, Influvac, Vaxigrip and Efluelda; Fluenz and Flucelvax are not available in 2026 (https://www.bag.admin.ch/de/saisonale-grippe-influenza, H). In 2026, **2 of the 4 flu vaccines were delayed**, and BAG expected only **about 60%** of supply to arrive on time (https://www.srf.ch/news/schweiz/grippe-impfung-impfstoff-fehlt-noch-immer, 16 Sep 2026, H). This makes the supply chain's time sensitivity a good pitch point.

---

## 3. Swiss pharma distribution chain (manufacturer to pharmacy)

### 3.1 Chain

```
Manufacturer (e.g. GSK Wavre BE / Dresden DE)
   │  road, 2–8 °C reefer truck, full EUP
   ▼
Pre-wholesaler / 3PL (Alloga Burgdorf = market leader; also Swiss Post Villmergen, Lamprecht Pratteln, DHL, ...)
   │  ~80 % of volume ──► Full-line wholesalers (Galexis Niederbipp/Ecublens, Avosano Niederbipp/Romanshorn/Puidoux,
   │                       Zur Rose Frauenfeld, Pharmapool Widnau, UFD Lugano)
   │                            │ daily tours, reusable totes + cold boxes, 1–3 deliveries/day
   │                            ▼
   │                       Pharmacies, self-dispensing doctors, hospitals, care homes
   └► ~20 % direct ──────► Hospitals, practices, pharmacies (e.g. flu-vaccine pre-orders via manufacturer portals;
                             small parcels via Health Supply AG = Galenica+Planzer JV, or Swiss Post ThermoCare)
```

The about 80/20 split comes from a federal critical-infrastructure factsheet: https://www.babs.admin.ch/dam/de/sd-web/WarxEDuLCFMn/FactsheetSKI-NCSChemieundHeilmittel-de.pdf (M; search summary).

### 3.2 Players, locations, roles and market shares

Coordinates come from api3.geo.admin.ch, WGS84: **address-level** where the address is known, otherwise the municipality centroid. Distances are straight-line to Härkingen (47.30405 N, 7.82177 E); road distance is about 1.2–1.4× longer.

| Company | Role | Location | Coordinates | Dist. to Härkingen | Key figures | Source(s) | Conf. |
|---|---|---|---|---|---|---|---|
| **Galexis AG** (Galenica) | Full-line wholesaler, **No. 1** | **Industriestrasse 2, 4704 Niederbipp (BE)** (main DC); second DC Lausanne-Ecublens | 47.27886, 7.70099 (address) | **9.5 km** | Supplies about **2/3 of all pharmacies and drugstores daily**, about 1/3 of medical practices and about 1/3 of hospitals and care homes. **450,000–500,000 packs/day**; 150,000 order lines/day; >100,000 articles; 750–800 staff; about 70% automated. Wholesale sales **CHF 3,255.3m (2025)**. Cold-zone preparations **+35% since 2020**. Galexis calls itself the "Health wholesaler no. 1". | https://jobs.galenica.com/en/companies/galexis.php ; https://jobs.galenica.com/en/working-at-galenica/working-environments/logistics.php ; https://report.galenica.com/ar25/en?p=5270 ; https://www.galenica.com/en/news/entries/20260113-6399860776-news.php ; onlineinfo.ch register extract (26 May 2026) | H (figures) / M (2/3 share, via news summary) |
| Galexis (old data) | Own fleet | — | — | — | About **110 own vehicles**; about **85%** of drug orders delivered directly, about 15% via Planzer | Ars Medici GDP series 2017 (rosenfluh.ch, search summary only) | L (2017) |
| **Avosano AG** (Phoenix/Voigt 50/50 JV; Amedis-UE + Voigt merged **Jan 2025**) | Full-line wholesaler No. 2, plus pre-wholesale arm (Avosano Industrie Service) | **Romanshorn (TG)**, **Niederbipp (BE)** (DC), **Puidoux (VD)** | Romanshorn 47.565, 9.360; Niederbipp 47.267, 7.701 (municipality) | Niederbipp about 9 km | 650–750 staff. In 2018 Voigt delivered **up to 3× per day, partly 7 days a week, within 2 hours**, from Romanshorn plus a branch in **Neuendorf SO** (1.8 km from Härkingen). | https://valindex.ch/en/industry/healthcare-distribution/ (Oct 2026); job ads (jobup/jobs.ch); https://chemanager-online.com/de/themen/apotheken-dreimal-taeglich-beliefern (2 Oct 2018) | M |
| **Zur Rose Suisse AG** (Medbase group since 2023) | Wholesaler for doctors (self-dispensing) + mail order | **Frauenfeld (TG)** | 47.557, 8.907 (municipality) | 86 km | >400 staff | ValIndex Oct 2026 | M |
| **Pharmapool AG** (Galexis since 2017) | Wholesaler for self-dispensing doctors | **Widnau (SG)** | 47.403, 9.638 (municipality) | 137 km | >110,000 articles | ValIndex Oct 2026 | M |
| **UFD** (Unione Farmaceutica Distribuzione, Galenica) | Regional wholesaler | **Lugano (TI)** | — | — | — | ValIndex Oct 2026 | M |
| **Alloga AG** (Galenica) | **Pre-wholesaler, market leader** | **Buchmattstrasse 10, 3400/3401 Burgdorf (BE)** | 47.06456, 7.60120 (address) | **31.4 km** | **45,000 pallet spaces** (40,000 at 15–25 °C; **2,500 at 2–8 °C**; 150 at −20 °C; 30 at −80 °C); about **120 pharma partners**; supplies about **15,000 customers** of those partners; about 200 staff. "Almost every second pack" reaching patients was stored there. Goods receipt Mon–Fri 07:30–17:00. | Alloga brochure 2025: https://www.alloga.ch/allogaAssets/bin/de/05_downloads/alloga_image_2025_de-rudimentaere-aktualisierung-1.0.pdf ; https://jobs.galenica.com/en/companies/alloga.php ; https://www.alloga.ch/allogaAssets/bin/de/05_downloads/alloga-warenannahme-d.pdf | H |
| Alloga (cold chain) | — | — | — | — | Own **"Alloga Safety Cold Box": 2–8 °C guaranteed for 34.5 h** (paraffin cool elements + vacuum insulation panels); active refrigerated transport for consolidated loads; temperature monitoring; **"Aktivversand Grippeimpfstoffe (2–8 °C)"**. Shipments are packed in **reusable boxes ("Mehrwegboxen")** or on pallets. | Alloga brochure 2025 | H |
| **Health Supply AG** (Galenica + Planzer JV, launched 2024) | Carrier for small pharma consignments | Allmendstrasse 14A, **5612 Villmergen (AG)** | 47.352, 8.242 (municipality) | 32 km | Delivery **within 24 h across Switzerland** to wholesalers, pharmacies, doctors, hospitals and care homes; follows GDP; fuel surcharge 8% (from 1 Dec 2026) | https://www.health-supply.ch/ | H |
| **Swiss Post** | 3PL / pharma warehouse and parcel network | Swissmedic-certified logistics centre in **Villmergen** (Alloga uses 15–25 °C space there) | — | 32 km | ThermoCare GDP boxes (see §5) | https://report.galenica.com/ar25/en?p=5270 ; https://www.post.ch/de/geschaeftsloesungen/gekuehlter-versand | H |
| Lamprecht Pharma Logistics | Pre-wholesale, secondary packaging | Pratteln (BL) | — | — | — | Company profile (search summary) | L |
| DHL, Movianto (Yusen since 2025), Kuehne+Nagel, DSV, Cencora | International pharma 3PLs with GDP cold-chain offers | **Swiss sites not confirmed** (Movianto says its Swiss sites are "very full" but names none) | — | — | — | https://www.dhl.com/ch-de/home/logistik-fur-life-sciences-und-healthcare/pharmazeutika.html ; logistik-heute.de (Movianto) | L |

**Market shares.** No current audited figures are public. Galexis is No. 1 and supplies about **2/3 of pharmacies** (Galenica, Jan 2026, M/H). An older undated trade article gives **Galexis >50%, Amedis about 30%**, with Voigt as a family firm (apotheke adhoc, L). Since Jan 2025, full-line wholesale is "shared by three groups: **Galenica, Avosano and Zur Rose Suisse**" (ValIndex, Oct 2026, M). The Swiss pharma distribution market is about **CHF 7–8bn** (ValIndex, M). **Scenario default: Galexis 60%, Avosano 30%, others 10% of pharmacy deliveries (L).**

### 3.3 Delivery frequency and lead times

| Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|
| Galexis rhythm | "Ordered yesterday, delivered today"; about **2/3 of pharmacies supplied daily** | jobs.galenica.com logistics page | 2026 | H |
| Galexis rush orders | Items not in stock are ordered from Galexis or UFD and **"delivered the same day or early the next morning"** | Galenica annual report 2018 illustration (search summary): https://www.galenica.com/galenicaAssets/bin/de/publikationen/geschaeftsbericht-2018/gb18_illustration_de_web.pdf | 2018 | M |
| Voigt (now Avosano) | **Up to 3 deliveries/day**, partly 7 days/week; delivery **within 2 h** | CHEManager | 2 Oct 2018 | M |
| Health Supply | Within 24 h nationwide | health-supply.ch | 2026 | H |
| Galexis availability | 99% of available medicines deliverable within one day | Galenica news | 13 Jan 2026 | M |
| **Scenario default** | **2 deliveries/day** per pharmacy (morning + early afternoon). Cut-off about 20:00 for the morning delivery and about 11:00 for the afternoon delivery. | Derived from the above | — | L |

---

## 4. Pharmacies

| # | Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|---|
| 4.1 | Pharmacies in Switzerland | **1,830** (1,539 members of pharmaSuisse, 291 not); 20 per 100,000 inhabitants; 4,945 inhabitants per pharmacy | pharmaSuisse "Fakten und Zahlen 2025" | Data as of 31 Dec 2024, publ. Oct 2026 | H |
| 4.2 | Pharmacies per canton (selection) | **ZH 238**, BE 180, BS 70, LU 35, GE 179, VD 249, AG 127, SO 26, TI 210 | Same (table "Anzahl Apotheken 31.12.2024 pro Kanton") | 31 Dec 2024 | H |
| 4.3 | Canton of Zurich (cantonal statistics) | **235** (2025 provisional); 240 (2024) | Statistisches Amt ZH, open data "Apotheken [Anz.]": https://www.web.statistik.zh.ch/ogd/data/KANTON_ZUERICH_546.csv | Modified 27 Mar 2026 | H |
| 4.4 | Canton of Zurich (cantonal medicines inspectorate) | "über 240 öffentliche Apotheken" (more than 240 public pharmacies) | https://www.zh.ch/de/news-uebersicht/medienmitteilungen/2026/06/jahresbericht-2025-der-kantonalen-heilmittelkontrolle.html | 12 Jun 2026 | H |
| 4.5 | **City of Zurich** (BFS no. 261) | **104** (2025 provisional); 104 (2024); 107 (2023); 113 (2020) | Same open-data CSV as 4.3 | 2026 | H |
| 4.6 | City of Winterthur | 23 (2025) | Same | 2026 | H |
| 4.7 | Packs sold via pharmacies | **About 133 million packs** in 2024 (public and mail-order pharmacies); 53% Rx | pharmaSuisse "Fakten und Zahlen 2025" (IQVIA data) | 2024 data | H |
| 4.8 | Packs per pharmacy | 133m / 1,830 ≈ **72,700 packs/year ≈ 240 packs/day** (at about 300 opening days) | Derived from 4.1 and 4.7 | — | M |
| 4.9 | Staff per pharmacy | 12.7 persons (about 9 FTE) on average | pharmaSuisse | Oct 2025 data | H |
| 4.10 | Delivery unit | Wholesalers and pre-wholesalers ship in **reusable plastic totes ("Mehrwegboxen")** or disposable boxes; cold goods go in **qualified passive cold boxes**; pallets only for large customers (hospitals) | Alloga brochure 2025 (Mehrwegboxen, Dispoboxen, Safety Cold Box) | 2025 | H (Alloga) / M (generalised to wholesalers) |
| 4.11 | Tote size | Standard 600 × 400 mm Euro container, 200–320 mm high (about 40–60 L) | Assumption, industry standard | — | L |
| 4.12 | Daily volume per pharmacy | **About 3 totes/day** (range 2–6), split over 2 deliveries; assumes about 80 packs per tote including parapharmacy. That is **about 0.25 RC/day** (12 totes/RC). | Derived from 4.8 plus assumptions | — | L |
| 4.13 | Delivery time windows | Morning delivery **06:30–08:00**, before typical 08:00–08:30 opening; afternoon **13:00–15:30**. City-centre and station pharmacies open longer. | Assumption (Galenica "same day or early next morning", see 3.3) | — | L |
| 4.14 | Service time per stop | 5 min (hand over totes, take back empties, scan) | Assumption | — | L |
| 4.15 | Self-dispensation context | Doctors in the cities of Zurich and Winterthur may dispense medicines since about **2012**, after a 2008 popular vote and a 2011 federal court ruling. Medicines in Zurich are therefore also delivered to many practices (see §7). | apotheke adhoc / Ars Medici (search summary) | 2008–2012 | M |

---

## 5. Cold chain (GDP) for vaccines

| # | Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|---|
| 5.1 | Legal framework in CH | The Medicinal Products Licensing Ordinance (AMBV) requires distribution according to **GDP (Annex 2)**. Swissmedic bases its licence requirements on the **EU GDP Guidelines 2013/C 343/01**. | Swissmedic licence requirements (search summary): https://www.swissmedic.ch/dam/jcr:5f6b4896-c52d-4dfb-93b3-c60608f9024b/ | — | M |
| 5.2 | Temperature class | Vaccines: **2–8 °C**. Normal medicines: **15–25 °C** (room temperature, also temperature-controlled under GDP). Some products need −20 °C or −80 °C (e.g. some mRNA products). | Alloga brochure 2025 (zones); BAG/infovac storage guidance | 2025 | H |
| 5.3 | GDP 9.1–9.2 | The supplying wholesaler is responsible for keeping temperatures in an acceptable range during transport and must be able to show that products were not exposed to harmful conditions. Transport planning is **risk-based**. | EU GDP 2013/C 343/01, ch. 9 (German OJ version: https://www.gesundheit.bremen.de/sixcms/media.php/13/GUTE%2BVERTRIEBSPRAXIS%2BGDP%2BGUIDELINE.pdf) | 23 Nov 2013 | H |
| 5.4 | GDP 9.3 | Containers must not harm product quality and must **protect against external influences and contamination**. Choice depends on space, outside temperature, maximum transit time (incl. intermediate storage) and the **qualification status of packaging / validation of shipping containers**. | Same | 2013 | H |
| 5.5 | GDP 9.4 (temperature-sensitive) | Use **qualified equipment: thermal packaging, temperature-controlled containers or temperature-controlled vehicles**. Monitoring equipment must be maintained and **calibrated** regularly, with **temperature mapping** under representative conditions **including seasonal variation**. Temperature records must be available to the customer on request. **Cool packs must not touch the product**; staff must be trained in packing (season-dependent); reuse of cool packs must be controlled; frozen and chilled packs kept physically apart. | Same | 2013 | H |
| 5.6 | GDP 5.5 (storage) | Medicines must be **stored separately from other products that could alter them** and protected from light, temperature and humidity | Same | 2013 | H |
| 5.7 | Transport options in CH | (a) **Passive qualified boxes**: Alloga Safety Cold Box **2–8 °C for 34.5 h**; Swiss Post **ThermoCare Cold (2–8 °C)** and Ambient (15–25 °C), reusable, PCM, GDP-certified (DQS), next-day delivery by **09:00** ("Mond") or same-day by 17:00. (b) **Active refrigerated vehicles** for full or consolidated loads (Alloga "aktive Kühlung bei Stückgut"; Alloga "Aktivversand Grippeimpfstoffe"). | Alloga brochure 2025; https://www.post.ch/de/geschaeftsloesungen/gekuehlter-versand | 2025–2026 | H |
| 5.8 | Cost premium (passive box) | Post ThermoCare: **CHF 21.00 per Cold box** vs **CHF 18.00 per Ambient box** (excl. VAT, **excl. postage**); minimum 16 boxes per temperature band; boxes must return within 10 days | post.ch ThermoCare page | 2026 | H |
| 5.9 | Cost premium (vehicle) | CST datapack reference: **refrigerated vehicles +20%** (Citytrans, Apr 2025). US market cross-check: reefer rates **about 15–20% above dry van** (DAT, 2026). | CST datapack `4_Umschlag.csv`; https://www.ajot.com/news/dat-7-day-national-average-spot-truckload-rates-nov-14-20-2026 | 2025–2026 | H (datapack) / M (DAT) |
| 5.10 | Co-loading vaccines with food under GDP | **Not explicitly prohibited.** GDP requires protection from contamination and temperature excursions, separation from products that could affect quality, qualified packaging and a documented risk assessment. In practice, Post ThermoCare boxes already travel through the general parcel network, which shows that **sealed, qualified boxes can share a vehicle with other goods**. Conditions to model: (1) pharma only in **closed, qualified totes or cold boxes**, never loose; (2) physically separated from wet or soiled produce and from strong odours or chemicals; (3) temperature monitoring with a data logger or qualified box; (4) the carrier works under a GDP quality agreement or wholesale licence; (5) food hygiene law is respected on the food side. **Chilled food (2–8 °C) and vaccines (2–8 °C) can share an actively cooled compartment only if the compartment is GDP-mapped and monitored.** A pragmatic model is passive cold boxes in an ambient or chilled compartment. | Interpretation of EU GDP 5.5 / 9.3 / 9.4 + Post ThermoCare practice | — | M (interpretation) |
| 5.11 | **Recommendation for the CST model** | Keep CST containers **single-shipper and single-temperature class** (pharma ambient totes; pharma cold boxes may share a pharma container; food separate). Allow **multi-shipper co-loading only in the last-mile vehicle**, with pharma in sealed totes or cold boxes. Count the 34.5 h box hold time as the cold-chain constraint (end-to-end time from packing to delivery). | Our proposal | — | L |

---

## 6. Vaccine volumes and conversion to pallets / roll containers

| # | Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|---|
| 6.1 | Flu doses per season (CH) | **1.2–1.3 million** doses planned by manufacturers for **2025/26** (from a BAG survey of manufacturers). Supply is a free market; BAG does not buy seasonal flu vaccine. | https://www.srf.ch/news/schweiz/fertig-husten-und-rotznase-schnodderfrei-aufatmen-die-grippewelle-ist-vorbei | 20 Mar 2026 | H (as reported by SRF) |
| 6.2 | Earlier season | About **1.4 million** doses available (2022) | Canton Neuchâtel FAQ (search summary): https://www.ne.ch/autorites/DFS/SCSP/medecin-cantonal/maladies-vaccinations/Documents/Grippe_FAQ_2023_F.pdf | 2022/23 | M |
| 6.3 | Vaccination coverage | Only **37% of people aged 65+** vaccinated against flu (2023/24, BAG survey) | https://www.srf.ch/news/schweiz/geteilte-meinungen-vor-der-grippe-saison-inwiefern-lohnt-sich-die-impfung | 16 Oct 2026 | H |
| 6.4 | Seasonality | BAG recommends vaccination **from mid-October until the flu wave starts**. **National vaccination weeks 2026: 2–7 Nov and 23–28 Nov** (flu + COVID-19 + RSV). Deliveries to pharmacies and practices run **late Sep to Nov**. In 2026, delayed vaccines arrived mid-Nov or even in **January**. | https://www.bag.admin.ch/de/saisonale-grippe-influenza ; https://www.bag.admin.ch/de/newnsb/UhZ5xgU3Ltn4 ; SRF 16 Sep 2026 | 2026 | H |
| 6.5 | Other seasonal patterns | FSME (TBE) vaccination peaks in **spring (Feb–May)**; COVID-19 and RSV vaccinations peak in **Oct–Nov** together with flu; shingles (Shingrix, 2 doses) is spread over the year | General knowledge, consistent with the BAG campaign timing | — | L |
| 6.6 | Pack sizes (CH) | Flu vaccines: packs of **1 or 10 prefilled syringes × 0.5 ml** (Fluarix Tetra, Vaxigrip Tetra on compendium.ch) | https://compendium.ch/product/1561321-fluarix-tetra-m-sep-nad-2024-2025 ; https://compendium.ch/product/1632157-vaxigriptetra-inj-susp-2025-2026/mpro | 2024–2026 | H |
| 6.7 | Volume per dose, reference | WHO PQS cold-chain volume in secondary packaging, **vials** (not CH presentations): Influvac 1-dose vial 26.3 cm³/dose; Fluzone 10 vials 18.4 cm³/dose; multi-dose vials 2–7 cm³/dose | https://extranet.who.int/prequal/vaccines/p/influvacr-tetra ; https://extranet.who.int/prequal/vaccines/p/vaxigriptetra | 2024–2026 | H (for those products) |
| 6.8 | **Volume per dose, scenario** | **About 60 cm³/dose** for a 10-prefilled-syringe pack (secondary packaging); about 120 cm³/dose for single-syringe packs | Assumption (PFS packs are bulkier than vials) | — | L |
| 6.9 | Doses per passive cold box | Net payload about 10 L → **about 150 doses per cold box** | Assumption | — | L |
| 6.10 | Cold boxes per roll container | About 12 → **about 1,800 doses per RC** | Assumption | — | L |
| 6.11 | Doses per refrigerated EUP (bulk, active reefer) | About 1.0 m³ net cartons → **about 16,000 doses/EUP** (range 10,000–18,000) | Assumption | — | L |
| 6.12 | **National flu volume in pallets** | 1.25m / 16,000 ≈ **80 EUP per season** (range 70–125) for bulk manufacturer → pre-wholesaler flows | Derived | — | L |
| 6.13 | **City of Zurich flu volume** | Population **452,421** (end 2025) ≈ **5.0%** of CH (about 9.1m) → **about 62,000 doses/season**. Of these, the pharmacy channel gets about **12,500 doses (20%, 2026/27)** or **about 22,000 doses (35%, from 2027/28)**. | Population: https://www.stadt-zuerich.ch/de/aktuell/news/2026/bevoelkerung-2025.html (M, search summary); shares L | 2026 | M / L |
| 6.14 | City of Zurich pharmacy flu volume in boxes | 22,000 doses / 150 ≈ **150 cold boxes per season ≈ 12 RC per season**. Peak delivery wave (about 60% in weeks 40–44, 15 working days): **about 6 boxes/day ≈ 0.5 RC/day**. Multiply by about 1.5 to include COVID-19 and RSV vaccines given in the same weeks: **about 0.75 RC/day** to pharmacies. | Derived | — | L |

**Interpretation:** vaccines alone are only about 1 RC a day for the City of Zurich at peak. Their value for the pitch is **criticality, value and cold chain, not volume**. Use them as a priority and constraint layer on top of the daily pharma replenishment.

---

## 7. Doctors and hospitals as additional customers (optional)

| # | Fact | Value | Source | Date | Conf. |
|---|---|---|---|---|---|
| 7.1 | Ambulatory doctors, **City of Zurich** | **2,233** (doctors whose main activity is ambulatory; 2024 provisional); 2,162 (2023) | Statistisches Amt ZH, "Aerzte [Anz.]": https://www.web.statistik.zh.ch/ogd/data/KANTON_ZUERICH_542.csv | Modified 27 Mar 2026 | H |
| 7.2 | Ambulatory doctors, Canton of Zurich | 4,612 (2024) | Same | 2026 | H |
| 7.3 | Practices with a dispensing licence, Canton of Zurich | **About 2,200** | KHZ annual report 2025: https://www.zh.ch/de/news-uebersicht/medienmitteilungen/2026/06/jahresbericht-2025-der-kantonalen-heilmittelkontrolle.html | 12 Jun 2026 | H |
| 7.4 | Doctors licensed to practise, Canton of Zurich | 8,901 | https://www.zh.ch/de/gesundheit/strategien-programme/xsunds-zueri-jahresbericht-amt-fuer-gesundheit-2025/zahlen-und-fakten.html (search summary) | 2026 | M |
| 7.5 | Hospitals, Canton of Zurich (2025) | 26 acute hospitals, 3 birth centres, 7 rehabilitation clinics, 12 psychiatric clinics | Same as 7.4 | 2026 | M |
| 7.6 | Galexis share of practices / hospitals | About 1/3 of medical practices; about 1/3 of hospitals and care homes | jobs.galenica.com logistics page | 2026 | H |
| 7.7 | Self-dispensing practices in the City of Zurich | Not published. Scenario assumption: **about 1,000** (city share 48% of canton's ambulatory doctors × 2,200 practices), receiving **about 0.5 tote/day** on average | Assumption | — | L |
| 7.8 | Hospital sites in the City of Zurich | Scenario assumption: **about 10** hospital pharmacies receiving **1–3 EUP/day** (largely direct from pre-wholesalers or manufacturers) | Assumption | — | L |

---

## 8. Proposed scenario

### 8.1 Set-up
- **Origin:** CST **consolidation hub Härkingen-Niederbipp** (first section Härkingen to Zurich, about 70 km; start of operations planned for 2031; Sachplan Verkehr adopted Jun 2025: https://www.admin.ch/de/newnsb/6jRzWMXwSjGVXwkDJL9C4, M).
  - Pharma shippers: Galexis or Avosano DCs in Niederbipp (about 9.5 km, delivered by shuttle truck) and Alloga Burgdorf (about 31 km).
  - Food shippers deliver to the same hub.
- **Destination:** one **CST distribution hub in the City of Zurich** (the team chooses its location). The last mile is done with vans, e-vans or cargo bikes (see the CST datapack `2_Fahrzeugkosten.csv`).
- **CST main haul:** 1 container = 1 EUP or 2 RC; 1,800 containers/h per direction; 60,000/day system capacity; 1.7 min/km (36 km/h). Source: CST datapack `5_System.csv` (H).

### 8.2 Shipper table (City of Zurich, typical weekday)

| ID | Shipper / flow | Origin → CST hub | Customers in City of Zurich | Drop size | Drops per customer per day | Delivery window | Temp class | Daily volume | Peak volume | Basis |
|---|---|---|---|---|---|---|---|---|---|---|
| **P1** | Pharma full-line wholesaler (Galexis-type) → **pharmacies** | Galexis/Avosano DC **Niederbipp** → Härkingen-Niederbipp (shuttle truck, about 12 km road) | **104 pharmacies** (H). Galexis alone: about 70 (2/3). | 1.5 totes (≈ 0.125 RC ≈ 0.06 EUP) | 2 | **06:30–08:00** and **13:00–15:30** | 15–25 °C (GDP ambient); about 8% of totes are 2–8 °C cold boxes | **312 totes = 26 RC = 13 slots** (all wholesalers) | Jan–Feb ×1.1 (respiratory season); Mon ×1.15 (post-weekend) | §4 (L for totes) |
| **V1** | Vaccine surge layer: pre-wholesaler (Alloga) and wholesaler → pharmacies + practices | **Alloga Burgdorf** (31 km) or Galexis Niederbipp → Härkingen | 104 pharmacies + about 300 vaccinating practices (L) | 1–3 cold boxes (≈ 0.1–0.25 RC) | 1 per order (lumpy) | 06:30–10:00 (must arrive before the vaccination slots) | **2–8 °C**, qualified passive box (34.5 h) | Off-season about 0.2 RC; **weeks 40–48: about 1.5 RC/day** (0.75 pharmacies + 0.75 practices) | Weeks 40–44 pre-order wave; national vaccination weeks (2–7 Nov, 23–28 Nov 2026) | §6 (L) |
| **P2** *(optional)* | Pharma wholesaler (Zur Rose, Galexis, Pharmapool, Avosano) → **self-dispensing doctors' practices** | Niederbipp DCs → Härkingen (Zur Rose Frauenfeld would rather feed from the east) | About **1,000 practices** (L) | 1 tote (0.08 RC) | 0.5 (every 2nd day) | 07:30–11:30 | 15–25 °C + about 8% 2–8 °C | **500 totes = 42 RC = 21 slots** | Oct–Nov ×1.2 (vaccines) | §7 (L) |
| **P3** *(optional)* | Pre-wholesaler / manufacturer → **hospital pharmacies** | Alloga Burgdorf / Swiss Post Villmergen → Härkingen | About **10 hospitals** (L) | 2 EUP | 1 | 06:00–10:00 (goods receipt) | 15–25 °C; about 10% 2–8 °C | **20 EUP = 20 slots** | Winter ×1.1 | L |
| **B1** | **Bakery chain** (central bakery in the Mittelland near the CST line) → branches + B2B | Central bakery → Härkingen-Niederbipp (or an intermediate hub on the line) | **40 branches + 60 B2B** customers (cafés, hotels, canteens) (L) | Branch 1.5 RC (≈ 0.75 EUP); B2B 0.3 RC | 1 (+ optional 2nd top-up delivery at 10:00 for branches) | **04:30–06:30** (branches open 06:00–06:30); B2B 05:00–07:00 | Ambient 85%; chilled 2–5 °C 15% (cream cakes, sandwiches) | **78 RC = 39 slots** | **Sat ×1.3**; Dec ×1.2; summer holidays ×0.85 | L |
| **F1** | **Fruit and vegetable wholesaler** → restaurants, canteens, care homes, small retailers | Wholesaler consolidates at Härkingen (imports via Basel/Gotthard; Swiss produce from Seeland/Mittelland) | **About 300 customers** (≈ 20% market share of 1,375 restaurants (H, 2023) + canteens and institutions) (L) | 0.4 RC (≈ 0.2 EUP; IFCO crates 600 × 400) | 1 | **05:30–10:00** (before lunch prep) | Chilled **2–8 °C** (tropical fruit and tomatoes 8–12 °C) | **120 RC = 60 slots** | **Fri ×1.2**, Sat ×0.5, Sun 0; Jun–Sep ×1.1 | Restaurants: https://www.web.statistik.zh.ch/ogd/data/KANTON_ZUERICH_304.csv (H); rest L |

**Totals (City of Zurich):**
- **Core scenario (P1 + V1 + B1 + F1):** about 224 RC/day ≈ **112 CST container slots/day**. In the flu season (V1 at 1.5 RC): about 226 RC ≈ 113 slots.
- **Full scenario (+ P2 + P3):** about 266 RC + 20 EUP ≈ **153 slots/day**.
- **Peak Friday in October:** F&V ×1.2, P2 ×1.2 and the vaccine wave together give about 300 RC + 20 EUP ≈ **170 slots**.
- **Comparison with capacity:** 153 slots is about 0.26% of the 60,000/day system capacity, or about 5 minutes of one direction's 1,800/h capacity.
- **Last-mile workload:**
  - Core: about **610 stops/day** (208 pharmacy drops + 100 bakery + 300 F&V).
  - With P2: about **1,100 stops/day** (adds about 500 practice drops a day).
  - Either way, a good VRPTW instance.

**Timeline per day (assumption, L):**

| Time | Flow |
|---|---|
| 22:00–02:00 | Bakery production |
| 02:00–03:00 | Bakery containers enter CST |
| ~03:30 | Bakery arrives at the Zurich hub (about 55 km × 1.7 min/km ≈ 90 min + handling) |
| 04:30–06:30 | Bakery deliveries |
| 00:00–03:00 | F&V picking and CST departure |
| 05:30–10:00 | F&V deliveries |
| 22:00–04:00 | Galexis night picking (orders cut off about 20:00); CST departure about 04:00 |
| 06:30–08:00 | Pharmacy deliveries, wave 1 |
| 11:00 | Pharma cut-off for wave 2 |
| 13:00–15:30 | Pharmacy deliveries, wave 2 |

### 8.3 Scaling to other cities on a future CST network
Pharmacy counts per canton are from pharmaSuisse (31 Dec 2024, H). City-level numbers other than Zurich are **assumptions (L)**. Use the same per-pharmacy volume of 0.25 RC/day.

| City | Pharmacies (canton, H) | Pharmacies in city (L unless noted) | P1 daily (RC) | Notes |
|---|---|---|---|---|
| Zurich | 238 (ZH) | **104 (H, 2025)** | 26 | Doctors may self-dispense |
| Basel | 70 (BS) | about 65 (BS ≈ city + Riehen/Bettingen) | 16 | Pharmacy-heavy canton |
| Bern | 180 (BE) | about 50 | 13 | Galexis Niederbipp and Alloga Burgdorf are in the same canton |
| Lucerne | 35 (LU) | about 20 | 5 | **Self-dispensation canton**: more doctor deliveries (P2-type) |
| Geneva | 179 (GE) | about 90 | 22 | Supplied from Galexis **Ecublens** and Avosano **Puidoux** rather than Niederbipp |

### 8.4 Pitch hooks
- **"The hub is already there":** Galexis Niederbipp (No. 1 wholesaler, about 2/3 of pharmacies, 450k–500k packs/day) and Avosano Niederbipp are about 10 km from the CST Härkingen-Niederbipp hub, and Alloga Burgdorf (the pre-wholesale leader with 2,500 cold pallet spaces) is about 31 km away.
- **Regulatory tailwind:** from 1 Jan 2027 the OKP pays for pharmacy vaccinations (16+, no prescription). 74% of people say they would use it, which points to **more, smaller, time-critical 2–8 °C drops** to pharmacies in Oct–Nov.
- **Resilience:** in 2026, about 40% of flu vaccine was late. A time-reliable underground main haul plus a central urban buffer hub reduces road-congestion risk. The CST datapack has a congestion surcharge of 7.28%.

---

## 9. Recommended scenario defaults

| Parameter | Value | Unit | Source | Confidence |
|---|---|---|---|---|
| Regulatory change effective | 2027-01-01 | date | BAG press release 11 Jun 2026; KLV Art. 4a | H |
| Min. age for OKP-paid pharmacy vaccination | 16 | years | BAG KLV commentary 2026 | H |
| Cantons allowing pharmacy flu vaccination | 26 / 26 | cantons | pharmaSuisse table 11 Nov 2026 | H |
| Share of pharmacies offering vaccination | 67 | % | pharmaSuisse F&Z 2025 | H |
| Pharmacies, Switzerland | 1,830 | count | pharmaSuisse F&Z 2025 (31 Dec 2024) | H |
| Pharmacies, Canton of Zurich | 235 | count | Statistisches Amt ZH (2025 prov.) | H |
| Pharmacies, City of Zurich | 104 | count | Statistisches Amt ZH (2025 prov.) | H |
| Ambulatory doctors, City of Zurich | 2,233 | count | Statistisches Amt ZH (2024 prov.) | H |
| Self-dispensing practices, Canton of Zurich | 2,200 | count | KHZ annual report 2025 | H |
| Self-dispensing practices, City of Zurich (P2) | 1,000 | count | Derived assumption | L |
| Restaurants, City of Zurich | 1,375 | count | Statistisches Amt ZH (2023) | H |
| Population, City of Zurich | 452,421 | persons | Statistik Stadt Zürich, end 2025 | M |
| Packs sold via pharmacies, CH | 133,000,000 | packs/year | pharmaSuisse F&Z 2025 (2024 data) | H |
| Packs per pharmacy | 240 | packs/day | Derived (300 opening days) | M |
| Packs per tote | 80 | packs | Assumption | L |
| Totes per pharmacy | 3 (range 2–6) | totes/day | Derived assumption | L |
| Totes per roll container | 12 (range 10–16) | totes/RC | Assumption (600 × 400 totes on a 720 × 800 RC) | L |
| Roll containers per CST container | 2 | RC/container | CST datapack | H |
| Wholesaler deliveries per pharmacy | 2 (range 1–3) | deliveries/day | Galenica / Voigt (2018), derived | M |
| Pharmacy delivery windows | 06:30–08:00; 13:00–15:30 | time | Assumption | L |
| Pharmacy service time | 5 | min/stop | Assumption | L |
| Galexis share of pharmacy deliveries | 60–67 | % | Galenica (about 2/3 of pharmacies) | M |
| Galexis throughput | 450,000–500,000 | packs/day | Galenica jobs pages 2026 | H |
| Cold-chain share of pharma totes | 8 | % | Assumption (cold-zone volume +35% since 2020) | L |
| Pharma temperature classes | 15–25 and 2–8 | °C | EU GDP / Alloga | H |
| Passive cold-box hold time | 34.5 | h | Alloga brochure 2025 | H |
| Passive cold-box cost (Post ThermoCare Cold) | 21.00 | CHF/box excl. VAT and postage | post.ch 2026 | H |
| Refrigerated vehicle cost premium | +20 | % | CST datapack (Citytrans 04/2025); DAT 15–20% | H / M |
| Flu doses, CH | 1,250,000 (1.2–1.3m) | doses/season | SRF 20 Mar 2026 (BAG survey) | H |
| Flu doses, City of Zurich | 62,000 | doses/season | Derived (5.0% population share) | M |
| Pharmacy share of flu vaccinations | 20 (2026/27) → 35 (2027/28) | % | Assumption, supported by Sotomo (74% willing) | L |
| Flu delivery wave | weeks 40–48; national weeks 2–7 Nov and 23–28 Nov 2026 | weeks | BAG 2026 | H |
| Volume per flu dose (10-PFS pack) | 60 | cm³ | Assumption | L |
| Doses per passive cold box | 150 | doses | Assumption | L |
| Doses per refrigerated EUP | 16,000 (10k–18k) | doses | Assumption | L |
| Bakery branches served (City of Zurich) | 40 (+60 B2B) | stops | Assumption | L |
| Bakery drop size | 1.5 (branch) / 0.3 (B2B) | RC/stop | Assumption | L |
| Bakery window | 04:30–06:30 | time | Assumption | L |
| Bakery service time | 10 | min/stop | Assumption | L |
| F&V customers (City of Zurich) | 300 | stops | Assumption (≈ 20% of 1,375 restaurants + institutions) | L |
| F&V drop size | 0.4 | RC/stop | Assumption | L |
| F&V window | 05:30–10:00 | time | Assumption | L |
| F&V service time | 8 | min/stop | Assumption | L |
| Daily CST demand, core scenario | 112 (113 in flu season) | containers/day | Derived (§8.2) | L |
| Daily CST demand, full scenario | 153 (peak about 170) | containers/day | Derived (§8.2) | L |
| CST capacity per direction | 1,800 | containers/h | CST datapack | H |
| CST system capacity | 60,000 | containers/day | CST datapack | H |
| CST transit time | 1.7 | min/km | CST datapack | H |
| Distance Galexis Niederbipp → Härkingen | 9.5 (straight line) | km | geo.admin.ch coordinates, haversine | H |
| Distance Alloga Burgdorf → Härkingen | 31.4 (straight line) | km | geo.admin.ch coordinates, haversine | H |
| Distance Härkingen → Zürich HB | 54.8 (straight line); datapack reference 50 | km | Computed; CST datapack | H |

---

## 10. Open points and follow-ups
1. **Tariffs for OKP-paid pharmacy vaccination** (pharmaSuisse and insurers): no agreement found as of 4 Dec 2026. If it is not ready on 1 Jan 2027, the volume effect shifts to the 2027/28 season.
2. **Actual share of flu vaccinations given in pharmacies:** no public Swiss figure. Ask pharmaSuisse (impfen@pharmasuisse.org) or use the assumption.
3. **GSK's Swiss pre-wholesaler and logistics partner:** not public. GSK customer service is +41 31 862 21 21, swiss.customerservice@gsk.com.
4. **Real wholesaler cut-offs, windows, tote dimensions and fill rates:** not public. Galexis info line 058 851 71 11. Otherwise keep the L defaults and run sensitivities.
5. **City-level pharmacy counts** for Bern, Lucerne and Geneva are assumptions. Cantonal open data exists for some cantons.
6. **Bakery and F&V shippers are generic.** If the team wants named examples, check industrial bakeries and produce wholesalers located along the CST line (Härkingen / Neuendorf / Suhr / Spreitenbach). Confirm names before using them in the pitch.

---

## Sources (main)
- pharmaSuisse press release, 11 Jun 2026: https://pharmasuisse.org/system/files/media/documents/2026-06/Medienmitteilung%20Impfen_11.6.26_de.pdf
- BAG press release, 11 Jun 2026: https://www.bag.admin.ch/de/newnsb/DgXtqEXNUEgU6d5EWY3DA
- BAG commentary on KLV changes 1 Jul 2026 / 1 Jan 2027: https://www.bag.admin.ch/dam/it/sd-web/hB7uwEMylr2J/Kommentar%20zu%20den%20%C3%84nderungen%20der%20KLV%20per%201.7.2026%20und%201.1.2027.pdf
- BAG prophylactic vaccinations: https://www.bag.admin.ch/de/prophylaktische-impfungen
- pharmaSuisse canton table (11 Nov 2026): https://pharmasuisse.org/system/files/media/documents/2026-09/260902_Erlaubte%20Impfungen%20in%20der%20Apotheke%20nach%20Kantonen.pdf
- pharmaSuisse "Fakten und Zahlen 2025" (Oct 2026): https://pharmasuisse.org/system/files/media/documents/2026-09/A4_Fakten_und_Zahlen_2025_DE%202-9-2026_0.pdf
- Statistisches Amt Kanton Zürich open data: pharmacies https://www.web.statistik.zh.ch/ogd/data/KANTON_ZUERICH_546.csv ; doctors https://www.web.statistik.zh.ch/ogd/data/KANTON_ZUERICH_542.csv ; restaurants https://www.web.statistik.zh.ch/ogd/data/KANTON_ZUERICH_304.csv
- KHZ annual report 2025: https://www.zh.ch/de/news-uebersicht/medienmitteilungen/2026/06/jahresbericht-2025-der-kantonalen-heilmittelkontrolle.html
- GSK Switzerland: https://www.gsk.com/en-gb/locations/switzerland/ ; https://medical.gsk.com/en-ch/contact-us ; https://www.gskvaccinesdirect.ch/
- Galenica / Galexis: https://jobs.galenica.com/en/companies/galexis.php ; https://jobs.galenica.com/en/working-at-galenica/working-environments/logistics.php ; https://report.galenica.com/ar25/en?p=5270 ; https://www.galenica.com/en/news/entries/20260113-6399860776-news.php
- Alloga brochure 2025: https://www.alloga.ch/allogaAssets/bin/de/05_downloads/alloga_image_2025_de-rudimentaere-aktualisierung-1.0.pdf
- Health Supply AG: https://www.health-supply.ch/
- ValIndex healthcare distribution report (Oct 2026): https://valindex.ch/en/industry/healthcare-distribution/
- CHEManager on Voigt (2018): https://chemanager-online.com/de/themen/apotheken-dreimal-taeglich-beliefern
- Swiss Post ThermoCare: https://www.post.ch/de/geschaeftsloesungen/gekuehlter-versand
- EU GDP Guidelines 2013/C 343/01 (DE): https://www.gesundheit.bremen.de/sixcms/media.php/13/GUTE%2BVERTRIEBSPRAXIS%2BGDP%2BGUIDELINE.pdf
- BAG seasonal flu: https://www.bag.admin.ch/de/saisonale-grippe-influenza
- SRF on flu vaccine doses (20 Mar 2026): https://www.srf.ch/news/schweiz/fertig-husten-und-rotznase-schnodderfrei-aufatmen-die-grippewelle-ist-vorbei
- SRF on 2026 flu vaccine delays (16 Sep 2026): https://www.srf.ch/news/schweiz/grippe-impfung-impfstoff-fehlt-noch-immer
- SRF on flu vaccination coverage (16 Oct 2026): https://www.srf.ch/news/schweiz/geteilte-meinungen-vor-der-grippe-saison-inwiefern-lohnt-sich-die-impfung
- WHO PQS: https://extranet.who.int/prequal/vaccines/p/influvacr-tetra ; https://extranet.who.int/prequal/vaccines/p/vaxigriptetra
- Coordinates: https://api3.geo.admin.ch/rest/services/api/SearchServer
- CST datapack (local): `/Users/t.betz/hackathon/data/raw/cst_datapack/` (`5_System.csv`, `4_Umschlag.csv`, `7_Volumen.csv`)
