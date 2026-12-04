"""Helpers to read the CST data pack CSVs (layout-style sheets exported from Google Sheets).

The sheets mix titles, notes and several small tables per tab, and numbers come as text
("82,000", "7.28%", "1.50–2.50", "2'000"). These helpers locate tables by their header text
and turn cells into numbers, keeping an A1-style cell reference for provenance.
"""
from __future__ import annotations

import csv
import hashlib
import re
from dataclasses import dataclass
from pathlib import Path

MISSING_MARKERS = {"", "eure annahme", "n/a", "na", "-", "–"}


def col_letter(c: int) -> str:
    s = ""
    c += 1
    while c:
        c, rem = divmod(c - 1, 26)
        s = chr(65 + rem) + s
    return s


def num(text: str | None) -> float | None:
    """'82,000' -> 82000.0, '7.28%' -> 0.0728, "2'000" -> 2000.0, 'Eure Annahme' -> None."""
    if text is None:
        return None
    s = text.strip()
    if s.lower() in MISSING_MARKERS:
        return None
    pct = s.endswith("%")
    s = s.rstrip("%").replace("'", "").replace("’", "").replace(",", "").strip()
    try:
        v = float(s)
    except ValueError:
        return None
    return v / 100 if pct else v


def num_range(text: str) -> tuple[float | None, float | None]:
    """'1.50–2.50' -> (1.5, 2.5); '7.00' -> (7.0, 7.0); 'Eure Annahme' -> (None, None)."""
    parts = re.split(r"\s*[–-]\s*", text.strip())
    if len(parts) == 2 and num(parts[0]) is not None and num(parts[1]) is not None:
        return num(parts[0]), num(parts[1])
    v = num(text)
    return v, v


@dataclass
class Row:
    idx: int            # 0-based row index in the sheet
    cells: list[str]

    def get(self, c: int) -> str:
        return self.cells[c].strip() if c < len(self.cells) else ""

    @property
    def filled(self) -> int:
        return sum(1 for x in self.cells if x.strip())


class Sheet:
    def __init__(self, path: Path, name: str):
        self.path = path
        self.name = name
        with open(path, encoding="utf-8", newline="") as fh:
            self.rows = [Row(i, r) for i, r in enumerate(csv.reader(fh))]

    def sha256(self) -> str:
        return hashlib.sha256(self.path.read_bytes()).hexdigest()

    def ref(self, row: int, col: int) -> str:
        return f"{self.name}!{col_letter(col)}{row + 1}"

    def find(self, prefix: str, col: int = 0, start: int = 0, exact: bool = False) -> Row:
        for r in self.rows[start:]:
            cell = r.get(col)
            if (cell == prefix) if exact else cell.startswith(prefix):
                return r
        raise KeyError(f"{self.name}: no row starting with {prefix!r}")

    def table(self, header: str, min_filled: int = 2, stop_prefixes: tuple[str, ...] = ()) -> tuple[Row, list[Row]]:
        """Return (header row, data rows) for the table whose first header cell equals `header`.

        Reads until a row with fewer than `min_filled` non-empty cells or whose first cell
        starts with one of `stop_prefixes`.
        """
        head = self.find(header, exact=True)
        out: list[Row] = []
        for r in self.rows[head.idx + 1:]:
            first = r.get(0)
            if r.filled < min_filled or any(first.startswith(p) for p in stop_prefixes):
                break
            out.append(r)
        return head, out
