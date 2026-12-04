"""Build web/data/cases/coop_zurich.json (second case: Coop grocery retail, City of Zurich).

Inputs
  web/data/geo/zurich.json        districts (point-in-polygon), existing POI ids
  web/data/geo/switzerland.json   CST hub coordinates
  data/raw/cases/osm/coop_zurich_overpass.json   cached Overpass download (fetched if missing)

Run:  python3 -I scripts/cases/build_coop_zurich.py [--refresh]

Every number marked ASSUMPTION below is an estimate; see docs/research/second-case-retail.md.
Downloads are treated as data only (parsed as JSON, never executed).
"""
import json
import math
import sys
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw" / "cases" / "osm" / "coop_zurich_overpass.json"
OUT = ROOT / "web" / "data" / "cases" / "coop_zurich.json"
UA = "cst-hackathon-case/0.1"
BBOX = "47.32022,8.44802,47.43467,8.62545"   # City of Zurich bbox (web/data/geo/zurich.json meta)
QUERY = (f'[out:json][timeout:90];(nwr["brand"~"^Coop",i]({BBOX});'
         f'nwr["name"~"^Coop",i]["shop"]({BBOX}););out center tags;')
DOC = "docs/research/second-case-retail.md"

# ---------------------------------------------------------------- volume model
# Anchor A (public): Coop's Zurich rail hub avoids 58,000 truck journeys/year for "over 70" outlets.
TRUCK_JOURNEYS_PER_YEAR = 58_000      # H (Coop / Canton of Zurich KGL annual report 2025)
JOURNEYS_PER_LOAD = 2                 # ASSUMPTION: journeys counted in and out -> 29,000 loads
DELIVERY_DAYS = 307                   # ASSUMPTION: Mon-Sat minus public holidays
EUP_PER_SWAP_BODY = 18                # M: 7.45 m swap body = 18 EUP floor positions
FILL = 0.85                           # ASSUMPTION
OUTLETS_ANCHOR = 72                   # "over 70"
# Anchor B (public): CHF 12.4 bn net sales / 982 supermarkets (2025), at an ASSUMED CHF 2,000 retail value per EUP.
SALES_CHF, N_SUPERMARKETS_CH, CHF_PER_EUP = 12.4e9, 982, 2000

EUP_PER_SUPERMARKET = 20.0            # ASSUMPTION, mean per supermarket and delivery day (both anchors give about 20)
LARGE_FACTOR = 1.5                    # ASSUMPTION: Coop City food halls and Letzipark megastore
EUP_PER_CONVENIENCE = 2.0             # ASSUMPTION: Coop Pronto / Coop to go
FRESH_SHARE = 0.50                    # ASSUMPTION: fresh wave (chilled, frozen, bread) share of supermarket volume
FROZEN_SHARE = 0.05                   # ASSUMPTION: frozen share of total volume
RC_PER_EUP = 2                        # CST data pack: 1 container = 1 EUP = 2 roll containers
# ASSUMPTION: share of the Zurich volume by upstream source (only named, verified sites are listed)
UPSTREAM_SHARE = {"bell_oensingen": 0.06, "emmi_suhr": 0.06, "coop_nvz_wangen": 0.15,
                  "coop_pratteln": 0.03, "coop_bakery_schafisheim": 0.07}


def haversine_km(a, b):
    (la1, lo1), (la2, lo2) = a, b
    p1, p2 = math.radians(la1), math.radians(la2)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lo2 - lo1) / 2) ** 2
    return 6371.0088 * 2 * math.asin(math.sqrt(h))


def point_in_ring(pt, ring):
    x, y = pt
    inside = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def district_of(lon, lat, districts):
    for d in districts:
        if sum(point_in_ring((lon, lat), r) for r in d["rings"]) % 2:
            return d["id"]
    return None


def fetch_overpass(refresh=False):
    if RAW.exists() and not refresh:
        return json.loads(RAW.read_text())
    RAW.parent.mkdir(parents=True, exist_ok=True)
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    for attempt in range(5):
        try:
            req = urllib.request.Request("https://overpass-api.de/api/interpreter", data=body, headers={"User-Agent": UA})
            raw = urllib.request.urlopen(req, timeout=120).read()
            data = json.loads(raw)
            RAW.write_bytes(raw)
            return data
        except Exception as exc:  # busy server: back off and retry
            print(f"overpass attempt {attempt + 1} failed: {exc}", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
    raise SystemExit("Overpass download failed")


def classify(tags):
    brand, name, shop = tags.get("brand") or "", tags.get("name") or "", tags.get("shop") or ""
    label = f"{brand} {name}".lower()
    if "coop" not in label:
        return None
    if shop == "supermarket":
        return "supermarket"
    if shop == "department_store" and "city" in label:
        return "city"
    if shop == "convenience" or (brand == "Coop to go" and not tags.get("amenity")):
        return "convenience"
    return None            # fuel, pharmacy (Coop Vitality: first case), restaurant, wine, vacant


def build(refresh=False):
    zurich = json.loads((ROOT / "web/data/geo/zurich.json").read_text())
    swiss = json.loads((ROOT / "web/data/geo/switzerland.json").read_text())
    hubs = {n["id"]: n for n in swiss["nodes"] if n["id"].startswith("hub_")}
    osm = fetch_overpass(refresh)

    stores = []
    for e in osm["elements"]:
        tags = e.get("tags", {})
        kind = classify(tags)
        lat = e.get("lat") or (e.get("center") or {}).get("lat")
        lon = e.get("lon") or (e.get("center") or {}).get("lon")
        if not kind or lat is None:
            continue
        district = district_of(lon, lat, zurich["districts"])
        if not district:
            continue           # outside the City of Zurich
        branch = tags.get("branch") or " ".join(x for x in (tags.get("addr:street"), tags.get("addr:housenumber")) if x)
        base = tags.get("brand") or tags.get("name") or "Coop"
        osm_name = tags.get("name") or ""
        if base.lower() == "coop" and osm_name.lower().startswith(("coop to go", "coop pronto", "coop city")):
            base = " ".join(osm_name.split()[:3]) if "to go" in osm_name.lower() else " ".join(osm_name.split()[:2])
        if "Baslerstrasse 50" in branch and kind == "supermarket":
            branch = "Zürich Letzipark"
        name = base if not branch or branch.lower().startswith(base.lower()) else f"{base} {branch}"
        stores.append({"id": f"osm:{e['type']}/{e['id']}", "kind": kind, "name": name, "lat": round(lat, 5),
                       "lon": round(lon, 5), "district": district})
    stores.sort(key=lambda s: s["id"])

    city = [s for s in stores if s["kind"] == "city"]
    supers = [s for s in stores if s["kind"] == "supermarket"]
    conv = []
    for s in (s for s in stores if s["kind"] == "convenience"):     # drop duplicates of one shop (fuel-station shop + Pronto)
        if all(haversine_km((s["lat"], s["lon"]), (c["lat"], c["lon"])) > 0.04 or
               ("to go" in s["name"].lower()) != ("to go" in c["name"].lower()) for c in conv):
            conv.append(s)
    for s in supers:
        in_city_store = any(haversine_km((s["lat"], s["lon"]), (c["lat"], c["lon"])) < 0.06 for c in city)
        s["large"] = in_city_store or "Baslerstrasse 50" in s["name"] or "Letzipark" in s["name"]
        if in_city_store and "City" not in s["name"]:
            s["name"] = s["name"].replace("Coop", "Coop City", 1)

    n_large = sum(s["large"] for s in supers)
    rc_day_std = EUP_PER_SUPERMARKET * RC_PER_EUP * len(supers) / (len(supers) - n_large + LARGE_FACTOR * n_large)

    def half(x):
        return round(x * 2) / 2

    def cust(s, rc):
        return {"id": s["id"], "name": s["name"], "lat": s["lat"], "lon": s["lon"], "district": s["district"], "rc_per_drop": rc}

    def rc_for(s, share):
        return half(rc_day_std * (LARGE_FACTOR if s["large"] else 1) * share)

    r1 = [cust(s, rc_for(s, FRESH_SHARE)) for s in supers]
    r2 = [cust(s, rc_for(s, 1 - FRESH_SHARE)) for s in supers]
    r3 = [cust(s, EUP_PER_CONVENIENCE * RC_PER_EUP) for s in conv]
    eup = {k: sum(c["rc_per_drop"] for c in v) / RC_PER_EUP for k, v in (("R1", r1), ("R2", r2), ("R3", r3))}
    total = sum(eup.values())
    anchor_a = TRUCK_JOURNEYS_PER_YEAR / JOURNEYS_PER_LOAD / DELIVERY_DAYS * EUP_PER_SWAP_BODY * FILL
    anchor_b = SALES_CHF / N_SUPERMARKETS_CH / CHF_PER_EUP / DELIVERY_DAYS

    # ------------------------------------------------------------ sites
    def near(lat, lon, first_section_only=True):
        cand = [h for h in hubs.values() if h.get("role") != "city_distribution"
                and (not first_section_only or h.get("stage") == "first_section")]
        h = min(cand, key=lambda h: haversine_km((lat, lon), (h["lat"], h["lon"])))
        return h["id"], haversine_km((lat, lon), (h["lat"], h["lon"]))

    def site(id_, kind, name, lat, lon, products, conf, source, feeds=None):
        hub_id, km = near(lat, lon)
        feeds = feeds or hub_id
        d = haversine_km((lat, lon), (hubs[feeds]["lat"], hubs[feeds]["lon"]))
        return {"id": id_, "kind": kind, "name": name, "lat": lat, "lon": lon,
                "products": f"{products} [{d:.1f} km straight line to {feeds}]", "feeds": feeds,
                "confidence": conf, "source": source}

    S_NVZ = "https://so.ch/fileadmin/internet/bjd/bjd-arp/Mitwirkung/NVZ_Coop/13-Beilage_8_KNP_NVZ_Coop_Mobilitaetskonzept_Mitwirkungsexemplar.pdf"
    S_SCHAF = "https://www.yumda.com/de/news/1150744/lebensmittellogistik-der-superlative.html"
    S_KGL = "https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/mobilitaet/mobilitaetsplanung/güterverkehr-und-logistikkozept/kgl_jahresbericht_2025.pdf"
    sites = [
        site("coop_vz_schafisheim", "distribution_centre", "Coop Verteilzentrale Schafisheim (regional DC + national frozen DC)",
             47.3880, 8.1410, "Full Coop range for about 360 outlets in Zurich, north-west and central Switzerland; "
             "national frozen DC; empties centre; rail siding (railCare). Position: next to bus stop 'Schafisheim, Coop'", "H", S_SCHAF),
        site("coop_bakery_schafisheim", "producer", "Coop Grossbäckerei Schafisheim (Panofina)", 47.3875, 8.14211,
             "Bread and pastry, 60,000 t/year, largest bakery in Switzerland; same building complex as the DC", "H", S_SCHAF),
        site("coop_nvz_wangen", "distribution_centre", "Coop Nationale Verteilzentrale Wangen bei Olten / Rickenbach",
             47.33891, 7.86339, "National DC for near-food and non-food for all Coop outlets; 450 heavy-vehicle trips/working day (2023), "
             "about 285 rail wagons/week; a candidate CST hub plot lies directly west of the site", "H", S_NVZ),
        site("bell_oensingen", "producer", "Bell Schweiz AG, fresh meat plant Oensingen", 47.27911, 7.71646,
             "Fresh meat and charcuterie (Bell Food Group, majority-owned by Coop). Position from OSM. "
             "hub_niederbipp (later stage) is nearer, about 0.9 km", "M", "https://www.bellfoodgroup.com/en/"),
        site("emmi_suhr", "vendor", "Emmi Schweiz AG, Suhr dairy (ex Mittelland Molkerei)", 47.36627, 8.07696,
             "Milk, cream, butter, milk drinks. Emmi as Coop supplier of this volume is an assumption", "L",
             "https://www.yumda.com/en/news/1189748/emmi-invests-in-the-suhr-site-thus-expanding-100-years-of-dairy-tradition.html"),
        site("coop_pratteln", "producer", "Coop Produktionszentrum Pratteln (Chocolats Halba, Sunray, Cave)", 47.53004, 7.68941,
             "Chocolate, dried fruit/nuts/spices, wine bottling. Not on the first CST section: road or rail to the Gäu hubs",
             "M", "https://www.yumda.com/de/news/1152321/coop-eroeffnet-groessten-produktionsstandort-in-pratteln.html", feeds="hub_haerkingen"),
        site("swissmill_zurich", "vendor", "Swissmill (Coop), Sihlquai, Zürich", 47.39027, 8.52594,
             "Flour for all Coop bread; bulk counter-flow Zurich -> Schafisheim bakery, not palletised, so no CST flow is modelled",
             "M", "https://en.wikipedia.org/wiki/Swissmill", feeds="hub_schafisheim"),
        site("railcare_haerkingen", "distribution_centre", "railCare AG (Coop rail subsidiary), Härkingen", 47.31728, 7.81142,
             "Coop-owned rail operator and intermodal terminal (swap bodies rail <-> truck). Position from OSM", "M",
             "https://www.uirr.com/web-news/swiss-coop-opens-zurich-rail-hub"),
    ]
    hardfeld = {"id": "coop_hardfeld_zurich", "kind": "distribution_centre", "name": "Coop / railCare rail transhipment Zürich Hardfeld (today's city hub)",
                "lat": 47.3868, "lon": 8.5118, "products": "3 trains/day from Schafisheim since 26.06.2025 (opened 07.11.2025); swap bodies to trucks for "
                "over 70 city outlets. Position approximate: SBB site between Hardbrücke and Duttweilerbrücke",
                "feeds": "hub_zurich_zentrum_sued", "confidence": "M", "source": S_KGL}
    d = haversine_km((hardfeld["lat"], hardfeld["lon"]), (hubs["hub_zurich_zentrum_sued"]["lat"], hubs["hub_zurich_zentrum_sued"]["lon"]))
    hardfeld["products"] += f" [{d:.1f} km straight line to hub_zurich_zentrum_sued]"
    sites.append(hardfeld)
    for hid in ("hub_schafisheim", "hub_rickenbach", "hub_haerkingen", "hub_neuendorf", "hub_suhr", "hub_zurich_zentrum_sued"):
        h = hubs[hid]
        sites.append({"id": hid, "kind": "cst_hub", "name": h["name"], "lat": h["lat"], "lon": h["lon"],
                      "products": "CST hub (coordinates from web/data/geo/switzerland.json, SUG sectoral plan)", "feeds": hid,
                      "confidence": "M", "source": "https://www.bav.admin.ch/"})

    # ------------------------------------------------------------ upstream flows (Zurich-city share only)
    names = {"bell_oensingen": ("fresh meat, charcuterie", "chilled_2_8"), "emmi_suhr": ("dairy", "chilled_2_8"),
             "coop_nvz_wangen": ("near-food and non-food", "ambient"), "coop_pratteln": ("chocolate, nuts, wine", "ambient"),
             "coop_bakery_schafisheim": ("bread and pastry", "ambient")}
    flows = []
    for sid, share in UPSTREAM_SHARE.items():
        product, temp = names[sid]
        basis = f"ASSUMPTION: {share:.0%} of the Zurich-city volume ({total:.0f} EUP/day); supplier relation public, volume not."
        if sid == "coop_nvz_wangen":
            basis += " Rail share NVZ -> regional DCs 40% (2023), target 70%."
        if sid == "coop_bakery_schafisheim":
            basis += " Same site as the DC: in-house transfer, about 0 km."
        flows.append({"from": sid, "to": "coop_vz_schafisheim", "product": product, "temp_class": temp,
                      "eup_per_day": round(total * share, 1), "mode_today": "road", "confidence": "L", "basis": basis})
    frozen = round(total * FROZEN_SHARE, 1)
    trunk = (("fresh and chilled incl. bread (store-ready roll containers)", "chilled_2_8", round(eup["R1"] + eup["R3"] - frozen, 1)),
             ("frozen", "frozen", frozen), ("ambient food, beverages, near/non-food", "ambient", round(eup["R2"], 1)))
    for product, temp, v in trunk:
        flows.append({"from": "coop_vz_schafisheim", "to": "hub_schafisheim", "product": product, "temp_class": temp,
                      "eup_per_day": v, "mode_today": "rail", "confidence": "M" if temp != "frozen" else "L",
                      "basis": "Sum of the shipper drops below. Today: railCare train Schafisheim -> Zürich Hardfeld (3 trains/day), "
                               "then truck; before 26.06.2025 direct trucks via the A1. Split by temperature class is an ASSUMPTION."})

    def shipper(id_, label, temp, windows, service, kg, customers):
        return {"id": id_, "label": label, "sector": "retail", "origin_site": "coop_vz_schafisheim", "temp_class": temp,
                "windows": windows, "service_min": service, "night_ban": 1, "kg_per_rc": kg,
                "baseline_vehicle": "truck18_diesel", "customers": customers}

    shippers = [
        shipper("R1", "Coop fresh wave (chilled, frozen, bread) → supermarkets", "chilled_2_8", [[5.0, 7.5]], 15, 110, r1),
        shipper("R2", "Coop ambient wave (dry food, beverages, near/non-food) → supermarkets", "ambient", [[8.0, 12.0]], 15, 150, r2),
        shipper("R3", "Coop Pronto / Coop to go (mixed, chilled) → convenience shops", "chilled_2_8", [[5.0, 9.0]], 8, 100, r3),
    ]

    by_district = {}
    for s in supers + conv:
        by_district.setdefault(s["district"], [0, 0])[0 if s in supers else 1] += 1
    meta = {
        "generated": date.today().isoformat(),
        "title": f"Coop → {len(supers) + len(conv)} Zurich outlets: the retailer that already built its own 'CST' by rail",
        "story": ("Coop is a main shareholder of Cargo sous terrain, and its sites sit on the first section: the regional distribution centre "
                  "Schafisheim is about 0.3 km from the planned hub, and a candidate hub plot lies directly west of the national DC in Wangen/Rickenbach. "
                  "Since 2025 Coop has moved its Zurich city volume by train from Schafisheim to a city transhipment site at Hardfeld (3 trains a day, "
                  "58,000 truck journeys a year avoided), which is the CST logic on rails. "
                  f"The case is about {total:,.0f} EUP a day for {len(supers)} supermarkets and {len(conv)} convenience shops, roughly eleven times the pharma case."),
        "sources": [
            {"what": "Store locations (Coop supermarkets, Coop City, Coop Pronto, Coop to go)", "source": "OpenStreetMap via Overpass API, "
             + osm.get("osm3s", {}).get("timestamp_osm_base", ""), "url": "https://www.openstreetmap.org/copyright", "licence": "ODbL 1.0, (c) OpenStreetMap contributors"},
            {"what": "Districts, hub coordinates", "source": "web/data/geo/zurich.json, web/data/geo/switzerland.json", "url": "https://data.stadt-zuerich.ch/dataset/geo_stadtkreise", "licence": "CC0 1.0"},
            {"what": "Zurich rail hub Hardfeld: 3 trains/day since 26.06.2025, 58,000 truck journeys/year avoided", "source": "Kanton Zürich, Koordinationsstelle Güterverkehr und Logistik, Jahresbericht 2025 (15.01.2026)", "url": S_KGL, "licence": "public document, facts only"},
            {"what": "Hardfeld hub: over 70 outlets, -80% CO2, railCare, biodiesel last-mile trucks", "source": "UIRR / Keystone-SDA via blue News, 07–11.11.2025", "url": "https://www.uirr.com/web-news/swiss-coop-opens-zurich-rail-hub", "licence": "press, facts only"},
            {"what": "Coop NVZ Wangen/Rickenbach: role, truck trips, rail share, CST hub plot next to the site", "source": "BSB + Partner for Kanton Solothurn / Coop, Mobilitätskonzept Coop NVZ (version 30.06.2025)", "url": S_NVZ, "licence": "public planning document, facts only"},
            {"what": "Schafisheim: about 360 outlets, national frozen DC, bakery 60,000 t/year, CHF 600 m", "source": "yumda.com, 09.03.2017", "url": S_SCHAF, "licence": "press, facts only"},
            {"what": "Coop 2025: supermarkets net sales CHF 12.4 bn, 982 supermarkets", "source": "SRF / Keystone-ATS via swissinfo, 2026", "url": "https://www.srf.ch/news/wirtschaft/wachstum-an-mehreren-orten-coop-erzielt-2025-umsatzrekord-und-gewinnt-marktanteile", "licence": "press, facts only"},
        ],
        "notes": [
            f"Research and method: {DOC}. Confidence: H = primary source read, M = secondary source or derivation, L = our assumption.",
            f"Volume anchor A: 58,000 truck journeys/year (H) / {JOURNEYS_PER_LOAD} (ASSUMED: counted in and out) / {DELIVERY_DAYS} delivery days (ASSUMED) "
            f"x {EUP_PER_SWAP_BODY} EUP per swap body (M) x {FILL:.0%} fill (ASSUMED) = {anchor_a:,.0f} EUP/day for 'over 70' outlets, about {anchor_a / OUTLETS_ANCHOR:.0f} EUP per outlet.",
            f"Volume anchor B: CHF 12.4 bn / 982 supermarkets (M) / CHF {CHF_PER_EUP:,} retail value per EUP (ASSUMED) / {DELIVERY_DAYS} days = {anchor_b:.1f} EUP per supermarket and day.",
            f"Model: mean {EUP_PER_SUPERMARKET:.0f} EUP/day per supermarket (ASSUMED from A and B); {n_large} large stores (Coop City food halls, Letzipark) x{LARGE_FACTOR} (ASSUMED); "
            f"all other supermarkets identical because store sizes are not public; convenience shops {EUP_PER_CONVENIENCE:.0f} EUP/day (ASSUMED).",
            f"Totals per delivery day: R1 {eup['R1']:.0f} + R2 {eup['R2']:.0f} + R3 {eup['R3']:.0f} = {total:.0f} EUP = {total:.0f} CST containers "
            f"(1 EUP = 2 roll containers), i.e. {total / 1800 * 60:.0f} minutes of one tunnel direction at 1,800 containers/h. Model total is {total / anchor_a - 1:+.0%} against anchor A.",
            f"Split fresh/ambient {FRESH_SHARE:.0%}/{1 - FRESH_SHARE:.0%}, frozen {FROZEN_SHARE:.0%} of total, delivery windows, service times and kg per roll container are ASSUMED. "
            "Frozen and bread ride with the fresh wave R1 (the shipper schema has no frozen class); upstream_flows keeps frozen separate.",
            "rc_per_drop is per delivery window; each shipper has one window, so it is also the daily volume. A supermarket drop is about 9.5 EUP: "
            "it does not fit a 3.5 t van (5 EUP). Use truck18_bev for the last mile of R1/R2; vans or cargo bikes only suit R3.",
            "night_ban = 1: trucks over 3.5 t may not drive 22:00–05:00, so windows start at 05:00.",
            "Baseline 'direct trucks' = the state before 26.06.2025 (trucks Schafisheim -> city via A1, about 30 km). Today's real baseline is rail + truck from Hardfeld; "
            "compare CST against both.",
            "upstream_flows cover only the Zurich-city share and only named sites (about 37% of the volume); the rest (fruit and vegetables, beverages, brand suppliers) "
            "reaches Schafisheim from many suppliers and is not modelled.",
            "Store list = OSM inside the city boundary: supermarkets (incl. food halls of 4 Coop City stores), Coop Pronto and Coop to go. Excluded: Coop Vitality pharmacies "
            "(first case, supplied by pharma wholesale), Coop restaurants, fuel pumps, Coop City non-food floors (folded into the food-hall drop). "
            "Shops sharing an address (e.g. Coop + Coop to go at Stauffacher) are separate customers; merge them as shared-address stops.",
            "Stores by district [supermarkets, convenience]: " + ", ".join(f"{k} {v}" for k, v in sorted(by_district.items(), key=lambda kv: int(kv[0].split('_')[1]))),
        ],
    }
    case = {"meta": meta, "sites": sites, "upstream_flows": flows, "shippers": shippers}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(case, ensure_ascii=False, indent=1) + "\n")
    print(f"{OUT.relative_to(ROOT)}: {OUT.stat().st_size / 1024:.0f} KB; supermarkets {len(supers)} (large {n_large}), convenience {len(conv)}, "
          f"EUP/day R1 {eup['R1']:.1f} R2 {eup['R2']:.1f} R3 {eup['R3']:.1f} total {total:.1f}; anchor A {anchor_a:.0f}, anchor B {anchor_b:.1f}/store")
    print("by district [super, conv]:", dict(sorted(by_district.items(), key=lambda kv: int(kv[0].split('_')[1]))))
    for s in sites:
        print(" ", s["id"], "->", s["feeds"], s["products"].rsplit("[", 1)[-1].rstrip("]") if "[" in s["products"] else "")
    return case


if __name__ == "__main__":
    build(refresh="--refresh" in sys.argv)
