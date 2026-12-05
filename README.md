# CST last-mile twin

Hackathon prototype for the **Cargo sous terrain (CST) case at START Hack Zurich 2026**:

> Design the last mile so the whole chain beats the direct truck per pallet, in cost and in time.
> Then tell us the most our main haul may cost per pallet.

The app has three parts:
- **A normalized data model.** The messy CST data pack is turned into SQLite, and every value carries its provenance.
- **A live cost model.** It compares the direct truck with the CST hub chain, and its equations are kept in a registry the UI renders.
- **Last-mile routing with PyVRP.** It uses a mixed fleet, delivery deadlines, reloads and pickups.

The site has two pages:
- **`/` the pitch.** A scroll walkthrough over one map of the Zurich agglomeration: the question, the truck status quo,
  the four customer groups with their delivery windows, the day hour by hour, return flows, hubs, a solved day of tours,
  then the money and the volume the tunnel needs. Everything on it comes from `web/data/pitch.json`.
- **`/lab.html` the model lab.** The earlier walkthrough with every assumption, equation and live lever.

### The pitch model

```bash
uv run python scripts/geo/build_agglo.py   # city + 26 contiguous municipalities, large sites from OpenStreetMap
uv run python -m cst.pitch                 # demand, truck baseline, CST plan, economics -> web/data/pitch.json (about 10 min)
uv run python -m cst.pitch --quick         # short solver runs, to check the pipeline
```

Demand follows the canton table (pallets a day per customer group), scaled to the agglomeration by the `CANTON`
shares at the top of `cst/pitch.py`. Change a share or a window there and rebuild.

## Run

```bash
uv sync                                   # Python 3.12 env (FastAPI, PyVRP)
uv run python -m cst.db                   # CSV -> data/cst.db  (needs data/raw, see below)
uv run uvicorn cst.api:app --port 8650    # API + site on http://127.0.0.1:8650
uv run pytest -q                          # backend tests
```

### Docker (local only)

```bash
docker build -t cst-twin .                       # builds data/cst.db and pre-computes the Zurich routes
docker run --rm -p 8650:8650 cst-twin            # -> http://localhost:8650
```

The image contains the CST data pack. Keep it on this machine and don't push it to any registry.

### Data (not in git)

`data/` is gitignored on purpose. The CST data pack may only be used for this hackathon: it must not be published (for example in a public repository) and has to be deleted after the event. Put the files here:

```
data/raw/cst_datapack/{0_README,1_Strasse,2_Fahrzeugkosten,3_Hubflaechen,4_Umschlag,5_System,6_Hub_und_Gebiet,7_Volumen,8_Personal_Emissionen}.csv
data/raw/mobitool/mobitool_goods_factors_tidy.csv   # derived from mobitool v3.1 (energieschweiz.ch)
```

The CSVs are the per-tab CSV exports of the shared Google Sheet.

## Architecture

```
cst/
  parse.py            sheet reader: finds tables by header text, parses "82,000" / "7.28%" / "1.50–2.50", keeps sheet!cell refs
  ingest/datapack.py  one extractor per data-pack table (vehicles, surcharges, rents, handling, funicular, staff, emissions)
  ingest/mobitool.py  mobitool v3.1 goods factors (g/tkm -> kg per vehicle-km at default load)
  schema.sql          normalized tables + network graph + demand + scenarios + ingest log
  assumptions.py      everything the data pack does not give us, flagged origin='assumption', each with a range
  equations.py        equation registry (LaTeX + inputs + data-pack cell), rendered in the UI
  model.py            cost / time / CO2e per pallet, max main-haul price, sensitivity, volume curve
  routing.py          PyVRP last mile
  api.py              FastAPI: /api/meta, /api/schema, /api/data/{table}, /api/evaluate, /api/sensitivity,
                      /api/volume-curve, /api/route, /api/rebuild ; serves web/
web/                  no-build ES-module frontend (walkthrough + live model)
docs/research/        research notes with sources
tests/                pytest: data-pack numbers reproduced, equations <-> model, API, routing
```

### Provenance labels

Every stored value has an `origin`:

| origin | meaning |
|---|---|
| `cst` | From the CST data pack. `source_ref` gives the sheet and cell, e.g. `2_Fahrzeugkosten!H8`. |
| `derived` | Computed by an equation from other values. |
| `research` | From a public source we found, cited in `source`. |
| `assumption` | Our own assumption. It is shown as one in the UI and stress-tested with its low/high range. |

This keeps the data pack's rule: *CST-Daten und eigene Annahmen im Modell klar trennen.*

### The core equation

$$X_{max} = c_{road} - c_{chain}$$

This is the most the freight funicular may charge per pallet. In it:

- $c_{road}$ is the direct truck's full cost per pallet: the data-pack rates (`km × variable + h × fixed`), the surcharges, and the night ban, which forces a 05:00 departure for trucks over 3.5 t.
- $c_{chain}$ is everything in the hub chain except the main haul: CST container loading, container unloading, cross-docking, hub space, and the last mile.

### What-if knobs

- `road.linehaul_delay_min`: road works or an incident on the motorway section.
- `road.price_factor`: road pricing, tolls or fuel taxes, e.g. 1.2 for +20 %.
- `road.congestion_time_factor`: congestion on the line haul.
- Scenarios in `assumptions.SCENARIOS` bundle these settings for one-click comparison.
