-- CST last-mile digital twin: normalized data model.
--
-- Every value carries provenance so the UI can label it honestly:
--   origin = 'cst'        value from the CST data pack (source_ref = sheet!cell)
--          | 'derived'    computed by an equation from other values (source_ref = equation key)
--          | 'research'   public source found by the team (source_ref = URL / citation)
--          | 'assumption' our own assumption, must be flagged in the model and UI
-- The data pack's rule "CST-Daten und eigene Annahmen im Modell klar trennen" is enforced here.

PRAGMA foreign_keys = ON;

CREATE TABLE source (
  id          TEXT PRIMARY KEY,          -- e.g. 'astag_2024', 'swisspost_cargo_2026_07'
  title       TEXT NOT NULL,
  publisher   TEXT,
  date        TEXT,
  url         TEXT,
  note        TEXT
);

-- Generic scalar parameters (system specs, staff costs, assumptions, scenario knobs).
CREATE TABLE parameter (
  key         TEXT PRIMARY KEY,          -- dotted key, e.g. 'funicular.cycle_s'
  label       TEXT NOT NULL,
  label_de    TEXT,
  value       REAL,                      -- NULL = must be set by the team
  low         REAL,                      -- plausible range for sliders / sensitivity
  high        REAL,
  unit        TEXT NOT NULL,
  category    TEXT NOT NULL,             -- 'funicular' | 'staff' | 'hub' | 'road' | 'lastmile' | 'emissions' | ...
  origin      TEXT NOT NULL CHECK (origin IN ('cst','derived','research','assumption')),
  source_id   TEXT REFERENCES source(id),
  source_ref  TEXT,
  note        TEXT
);

CREATE TABLE vehicle_type (
  id                 TEXT PRIMARY KEY,   -- 'van35_diesel', 'truck18_bev', 'semi40_diesel', 'cargobike_bev'
  label              TEXT NOT NULL,
  label_de           TEXT,
  vehicle_class      TEXT NOT NULL,      -- 'van35' | 'truck18' | 'semi40' | 'cargobike'
  powertrain         TEXT NOT NULL,      -- 'diesel' | 'bev'
  gross_weight_t     REAL,
  payload_t          REAL,
  purchase_chf       REAL,
  lifetime_years     REAL,
  km_per_year        REAL,
  hours_per_year     REAL,
  var_chf_per_km     REAL,               -- variable rate (energy, tyres, maintenance)
  fix_chf_per_h      REAL,               -- fixed rate incl. driver (wage, relief, social, expenses)
  total_chf_per_h    REAL,
  total_chf_per_km   REAL,
  capacity_eup       REAL,               -- floor positions; not in the data pack -> assumption/research
  capacity_origin    TEXT,
  heavy_vehicle      INTEGER NOT NULL,   -- 1 if > 3.5 t (night and Sunday driving ban apply)
  origin             TEXT NOT NULL CHECK (origin IN ('cst','derived','research','assumption')),
  source_id          TEXT REFERENCES source(id),
  source_ref         TEXT,
  note               TEXT
);

CREATE TABLE surcharge (
  id          TEXT PRIMARY KEY,          -- 'congestion', 'fuel_diesel', 'delivery_by_0800', ...
  label       TEXT NOT NULL,
  label_de    TEXT NOT NULL,
  value       REAL NOT NULL,             -- fraction for pct kinds, CHF otherwise
  kind        TEXT NOT NULL,             -- 'pct_freight' | 'pct_hourly_rate' | 'pct_vehicle_rate' |
                                         -- 'chf_per_order' | 'chf_per_shipment' | 'chf_per_hour' | 'chf_per_100kg'
  min_chf     REAL,
  max_chf     REAL,
  applies_to  TEXT NOT NULL,
  diesel_only INTEGER NOT NULL DEFAULT 0,
  origin      TEXT NOT NULL,
  source_id   TEXT REFERENCES source(id),
  source_ref  TEXT,
  note        TEXT
);

CREATE TABLE hub_rent (
  location_class      TEXT PRIMARY KEY,  -- 'periphery' | 'suburban' | 'city_centre' | 'cold_storage'
  label               TEXT NOT NULL,
  label_de            TEXT NOT NULL,
  low_chf_m2_year     REAL NOT NULL,
  high_chf_m2_year    REAL,
  basis               TEXT,
  origin              TEXT NOT NULL,
  source_id           TEXT REFERENCES source(id),
  source_ref          TEXT
);

CREATE TABLE hub_reference_build (
  hub                         TEXT PRIMARY KEY,   -- 'land' (rural) | 'city'
  investment_chf              REAL NOT NULL,
  gross_floor_area_m2         REAL NOT NULL,
  complementary_invest_chf    REAL,
  complementary_area_m2       REAL,
  origin                      TEXT NOT NULL,
  source_id                   TEXT REFERENCES source(id),
  source_ref                  TEXT
);

CREATE TABLE handling_cost_component (
  id          TEXT PRIMARY KEY,          -- 'staff_direct', 'equipment', ...
  label       TEXT NOT NULL,
  label_de    TEXT NOT NULL,
  low_chf_eup REAL NOT NULL,
  high_chf_eup REAL NOT NULL,
  cost_group  TEXT NOT NULL,             -- 'direct' | 'indirect'
  is_building INTEGER NOT NULL DEFAULT 0,
  origin      TEXT NOT NULL,
  source_id   TEXT REFERENCES source(id),
  source_ref  TEXT
);

CREATE TABLE handling_rate (
  id             TEXT PRIMARY KEY,       -- 'pallet_move', 'cross_dock', 'goods_in', 'picking', 'cst_container_unload', 'chilled'
  label          TEXT NOT NULL,
  label_de       TEXT NOT NULL,
  chf_low        REAL,                   -- NULL = team assumption needed
  chf_high       REAL,
  chf_extra_item REAL,                   -- picking: + CHF per further item
  unit           TEXT NOT NULL,
  time_min       REAL,                   -- NULL = team assumption needed
  basis          TEXT NOT NULL,          -- 'market_price_incl_margin' | 'derived' | 'missing'
  origin         TEXT NOT NULL,
  source_id      TEXT REFERENCES source(id),
  source_ref     TEXT,
  note           TEXT
);

CREATE TABLE emission_factor (
  id                  TEXT PRIMARY KEY,
  label               TEXT NOT NULL,
  vehicle_class       TEXT,              -- links to vehicle_type.vehicle_class where applicable
  powertrain          TEXT,
  distance_class      TEXT,              -- mobitool: '<150 km' | '150-400 km' | '>400 km'
  kg_co2e_per_vkm     REAL,              -- per vehicle-km
  g_co2e_per_tkm      REAL,              -- per tonne-km (mobitool default load)
  kg_co2e_per_kwh     REAL,              -- electricity factors
  default_load_t      REAL,
  electricity_kwh_per_100km REAL,
  origin              TEXT NOT NULL,
  source_id           TEXT REFERENCES source(id),
  source_ref          TEXT,
  note                TEXT
);

CREATE TABLE regulation (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  applies_to  TEXT NOT NULL,             -- e.g. 'heavy_vehicle' (> 3.5 t), 'driver'
  start_time  TEXT,                      -- 'HH:MM'
  end_time    TEXT,
  days        TEXT,                      -- 'daily' | 'sunday'
  effect      TEXT NOT NULL,             -- 'ban' | 'time_surcharge'
  value       REAL,                      -- e.g. 0.10 time surcharge
  origin      TEXT NOT NULL,
  source_id   TEXT REFERENCES source(id),
  source_ref  TEXT,
  note        TEXT
);

-- Equation registry: every relationship the model uses, with LaTeX for the UI.
CREATE TABLE equation (
  key         TEXT PRIMARY KEY,          -- e.g. 'road.trip_cost'
  title       TEXT NOT NULL,
  latex       TEXT NOT NULL,
  description TEXT NOT NULL,
  output_unit TEXT NOT NULL,
  category    TEXT NOT NULL,
  inputs_json TEXT NOT NULL,             -- JSON list of symbol -> parameter key / equation key
  source_ref  TEXT                       -- where the data pack states it, if it does
);

-- Constraint registry: every rule/limit of the case, its source and how the model uses it.
CREATE TABLE constraint_rule (
  id          TEXT PRIMARY KEY,
  category    TEXT NOT NULL,
  title       TEXT NOT NULL,
  statement   TEXT NOT NULL,
  value       TEXT,
  source      TEXT,
  modelled    TEXT NOT NULL CHECK (modelled IN ('hard','parameter','accounting','not_yet')),
  how         TEXT NOT NULL,
  refs_json   TEXT NOT NULL DEFAULT '[]'
);

-- Network graph (digital twin). Nodes are places, edges are links with a mode.
CREATE TABLE node (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,             -- 'consolidation_hub' | 'distribution_hub' | 'customer' | 'production_site' | 'wholesaler' | 'junction'
  label       TEXT NOT NULL,
  lat         REAL,
  lon         REAL,
  attrs_json  TEXT NOT NULL DEFAULT '{}',
  origin      TEXT NOT NULL,
  source_ref  TEXT
);

CREATE TABLE edge (
  id               TEXT PRIMARY KEY,
  from_node        TEXT NOT NULL REFERENCES node(id),
  to_node          TEXT NOT NULL REFERENCES node(id),
  mode             TEXT NOT NULL,        -- 'road' | 'rail' | 'funicular' | 'lift' | 'lastmile'
  label            TEXT,
  distance_km      REAL NOT NULL,
  base_time_min    REAL NOT NULL,
  capacity_eup_h   REAL,                 -- NULL = unconstrained
  bidirectional    INTEGER NOT NULL DEFAULT 1,
  attrs_json       TEXT NOT NULL DEFAULT '{}',
  origin           TEXT NOT NULL,
  source_ref       TEXT
);

-- Demand side.
CREATE TABLE shipper (
  id          TEXT PRIMARY KEY,
  case_id     TEXT NOT NULL DEFAULT 'zurich',   -- demand scenario this shipper belongs to
  label       TEXT NOT NULL,
  sector      TEXT NOT NULL,             -- 'bakery' | 'produce' | 'pharma' | 'retail' | ...
  origin_node TEXT REFERENCES node(id),
  temp_class  TEXT NOT NULL,             -- 'ambient' | 'chilled_2_8' | 'cold_chain_2_8' | 'frozen'
  kg_per_rc   REAL NOT NULL DEFAULT 125, -- average roll-container weight (1 EUP = 2 RC)
  night_ban   INTEGER NOT NULL DEFAULT 0,-- 1 if the freight is not exempt from the 22:00-05:00 ban
  baseline_vehicle TEXT NOT NULL DEFAULT 'truck18_diesel',  -- today's direct vehicle
  origin      TEXT NOT NULL,
  source_ref  TEXT,
  note        TEXT
);

-- Upstream supply chain of a case (vendor/producer -> DC -> CST hub), for the map and the story.
CREATE TABLE upstream_flow (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id     TEXT NOT NULL,
  from_node   TEXT NOT NULL REFERENCES node(id),
  to_node     TEXT NOT NULL REFERENCES node(id),
  product     TEXT,
  temp_class  TEXT,
  eup_per_day REAL,
  mode_today  TEXT,
  confidence  TEXT,
  basis       TEXT
);

CREATE TABLE demand (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  shipper_id      TEXT NOT NULL REFERENCES shipper(id),
  customer_node   TEXT NOT NULL REFERENCES node(id),
  eup_per_day     REAL NOT NULL,
  roll_containers_per_day REAL,
  window_start    TEXT,                  -- 'HH:MM'
  window_end      TEXT,
  service_min     REAL,
  returns_eup     REAL DEFAULT 0,        -- backhaul: empties, returns, waste
  origin          TEXT NOT NULL,
  source_ref      TEXT
);

-- What-if scenarios: modifiers applied on top of the base data.
CREATE TABLE scenario (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  description TEXT
);

CREATE TABLE scenario_modifier (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id  TEXT NOT NULL REFERENCES scenario(id) ON DELETE CASCADE,
  target       TEXT NOT NULL,            -- 'parameter' | 'edge' | 'mode' | 'surcharge' | 'vehicle_type'
  selector     TEXT NOT NULL,            -- parameter key, edge id, mode name, ...
  field        TEXT NOT NULL,            -- 'value' | 'time_factor' | 'time_add_min' | 'cost_factor' | 'capacity_factor'
  value        REAL NOT NULL,
  note         TEXT
);

-- Ingestion log: what was loaded from where, for traceability.
CREATE TABLE ingest_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  file        TEXT NOT NULL,
  sha256      TEXT NOT NULL,
  table_name  TEXT NOT NULL,
  rows        INTEGER NOT NULL,
  loaded_at   TEXT NOT NULL
);
