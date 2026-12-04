"""Build web/data/opendata/firm_survey.json: what Zurich firms say about goods handling (Güterumschlag).

HOW TO RE-RUN
-------------
From the project root:

    uv run python scripts/opendata/build_firm_survey.py             # re-uses data/raw/opendata/ cache
    uv run python scripts/opendata/build_firm_survey.py --refresh   # downloads again
    uv run pytest tests/test_opendata.py -q

SOURCE (Stadt Zürich, Stadtentwicklung, CC0)
- Daten der Firmenbefragung 2025 der Stadt Zürich (DemoSCOPE, summer 2025, 1,499 firms and self-employed):
  https://data.stadt-zuerich.ch/dataset/prd_stez_firmenbefragung_2025
  Questions F02xx "Verkehrssituation in der Stadt Zürich": a = importance for the firm
  (0 not relevant, 1 less important, 2 important), b = rating 1 (very poor) .. 6 (very good).

We keep F0206 (traffic flow), F0207 (parking in the city centre) and F0209 (possibilities for goods
handling / loading), overall, by industry (Branche) and by Kreis. The microdata has no weights, so all
shares are unweighted shares of respondents.
"""

from __future__ import annotations

import csv
import io
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from odutil import (  # noqa: E402
    KREISE, PUBLISHER_STZH, RAW, ckan_package, cli, dataset_url, fetch, kreis_id, licence_of, meta, retrieved,
    write_json,
)

PKG = "prd_stez_firmenbefragung_2025"
BASE = f"https://data.stadt-zuerich.ch/dataset/{PKG}/download/"
QUESTIONS = {
    "F0206": "traffic_flow",
    "F0207": "parking_city_centre",
    "F0209": "goods_handling",
}
MIN_N = 30


def stats(rows, q):
    imp = Counter(r.get(q + "a", "").strip() for r in rows)
    n_imp = sum(imp[c] for c in ("0", "1", "2"))
    ratings = [int(r[q + "b"]) for r in rows if (r.get(q + "b") or "").strip() in {"1", "2", "3", "4", "5", "6"}]
    out = {
        "n": len(rows),
        "important_share": round(imp["2"] / n_imp, 3) if n_imp else None,
        "not_relevant_share": round(imp["0"] / n_imp, 3) if n_imp else None,
        "n_rated": len(ratings),
        "rating_mean": round(sum(ratings) / len(ratings), 2) if ratings else None,
        "rating_poor_share": round(sum(v <= 3 for v in ratings) / len(ratings), 3) if ratings else None,
    }
    out["small_sample"] = len(rows) < MIN_N
    return out


def main():
    args = cli(__doc__).parse_args()
    pkg = ckan_package(PKG, refresh=args.refresh)
    raw = fetch(BASE + "Firmenbefragung_2025.csv", RAW / "firmenbefragung" / "Firmenbefragung_2025.csv",
                refresh=args.refresh)
    code = fetch(BASE + "codeliste_2025.csv", RAW / "firmenbefragung" / "codeliste_2025.csv", refresh=args.refresh)
    rows = list(csv.DictReader(io.StringIO(raw.read_bytes().decode("utf-8-sig"))))
    need = {"Branche", "Kreis"} | {q + s for q in QUESTIONS for s in "ab"}
    if not rows or not need <= set(rows[0]):
        raise SystemExit(f"unexpected schema, need {sorted(need)}")
    labels = {}
    for r in csv.reader(io.StringIO(code.read_bytes().decode("utf-8-sig"))):
        if len(r) > 4 and r[0] == "Branche":
            labels[r[1]] = r[2]
        if len(r) > 4 and r[0] in {q + "b" for q in QUESTIONS}:
            labels.setdefault(r[0] + "_text", r[4])

    by_branch = defaultdict(list)
    by_kreis = defaultdict(list)
    for r in rows:
        by_branch[r["Branche"].strip()].append(r)
        k = kreis_id(r["Kreis"])
        if k:
            by_kreis[k].append(r)

    result = {}
    for q, key in QUESTIONS.items():
        result[key] = {
            "question_de": labels.get(q + "b_text", q),
            "all": stats(rows, q),
            "by_branch": {labels.get(b, b): stats(v, q) for b, v in sorted(by_branch.items(), key=lambda kv: int(kv[0]))},
            "by_district": {k: stats(by_kreis[k], q) for k in KREISE if by_kreis[k]},
        }
    g = result["goods_handling"]
    doc = {
        "meta": meta(
            title="Firm survey 2025: importance and rating of goods handling, parking and traffic flow",
            publisher=PUBLISHER_STZH + "; Stadtentwicklung Zürich (survey by DemoSCOPE)",
            url=dataset_url(PKG),
            licence=licence_of(pkg),
            retrieved_date=retrieved(raw),
            records=len(rows),
            notes=[
                "Unweighted shares of respondents (the microdata has no weights). important_share = share answering "
                "'wichtig' among all who answered the importance item; rating 1 = very poor .. 6 = very good; "
                "rating_poor_share = share of ratings 1-3.",
                f"small_sample = fewer than {MIN_N} respondents in the group: do not interpret.",
                "Branche labels are the survey's own industry groups (Detailhandel, Gastgewerbe/Hotel, Medizin. "
                "Dienstl. ...), not NOGA codes.",
            ],
            survey_year=2025,
        ),
        "headline": {
            "goods_handling_important_share": g["all"]["important_share"],
            "goods_handling_rating_mean": g["all"]["rating_mean"],
            "goods_handling_rating_poor_share": g["all"]["rating_poor_share"],
        },
        "questions": result,
    }
    write_json("firm_survey.json", doc)
    print("goods handling:", g["all"])
    for b, s in g["by_branch"].items():
        print(f"  {b}: {s['important_share']} important, mean {s['rating_mean']} (n={s['n']})")


if __name__ == "__main__":
    main()
