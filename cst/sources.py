"""Bibliography of every source the data pack and our research cite."""

SOURCES = [
    # id, title, publisher, date, url, note
    ("cst_datapack", "CST-Datenpaket – START Hack Zürich 2026", "Cargo sous terrain", "2026-11", None,
     "Use only for the hackathon; do not publish; delete after the event."),
    ("astag_cost_model", "CST-Berechnung auf Basis des ASTAG-Kostenmodells (Selbstkostenrechnung)", "CST / ASTAG", "2024-12", None,
     "Vehicle full-cost rates; 2,000 operating hours and 260 days per year; driver included in the fixed rate."),
    ("carrier_congestion_2025", "Durchschnitt der Carrier-Stauzuschläge 2025", "CST", "2025", None, None),
    ("astag_fuel_2026", "ASTAG-Treibstofftabelle national 2026 (Quelle IRU)", "ASTAG", "2026", None,
     "0 % at CHF 1.64/l, +1 % per CHF 0.09/l; October 2026 mean CHF 2.40/l (KW 47/2026)."),
    ("swisspost_cargo_2026", "Swiss Post Cargo, Konditionen Zusatzleistungen und Zuschläge", "Swiss Post", "2026-07", None, None),
    ("citytrans_2025", "Citytrans GmbH, Preisliste B2B", "Citytrans GmbH", "2025-04", None, "Market prices incl. margin."),
    ("fulfillment_oberbipp", "Fulfillment Service Oberbipp, Preisliste", "Fulfillment Service", None, None, "Market prices incl. margin."),
    ("handling_ranges", "Einfache Vollkostenschätzung Stückgutumschlag (Branchenspannen)", "CST", "2026", None, None),
    ("jll_2026", "JLL Logistikmarkt Schweiz 2026; IMMOBILIA 11/2026", "JLL / IMMOBILIA", "2026-11", None,
     "Market rents for logistics space, derived by CST."),
    ("cst_hub_estimates", "CST-Grobkostenschätzungen Referenz-Hubs Neubau (±25 %)", "Cargo sous terrain", "2026", None,
     "Anonymised as 'Land' (rural) and 'City'."),
    ("cst_system", "Systemspezifikationen CST", "Cargo sous terrain", "2026", None, None),
    ("lohncheck_2026", "lohncheck.ch, Lagermitarbeiter/in Kanton Zürich", "lohncheck.ch", "2026-Q1", None, None),
    ("mobitool_v30", "mobitool v3.0 (Sacchi & Bauer, PSI 2023), as used by ZHAW", "PSI / mobitool", "2023", None, None),
    ("ewz_2022", "ewz-Stromkennzeichnung 2022", "ewz", "2022", None, None),
    ("mobitool_v31", "mobitool-Faktoren v3.1", "EnergieSchweiz / mobitool", "2025-04-08",
     "https://www.energieschweiz.ch/umweltrechner-verkehr/", "Life-cycle factors; goods per tkm at default load."),
    ("team_assumption", "Team assumption", "our team", None, None, "Flagged as assumption in model and UI."),
]
