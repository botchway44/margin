"""What a spreadsheet is made of (tabs, sizes, merged and protected ranges), read from Google's spreadsheets.get answer, and how it is shown."""

from __future__ import annotations

from dataclasses import dataclass

from .google_a1 import Box
from .google_errors import GoogleError, SheetTextError
from .google_sheets_text import clean

INFO_FIELDS = ("spreadsheetId,properties(title,locale,timeZone),sheets(properties(sheetId,title,index,sheetType,hidden,gridProperties(rowCount,columnCount,frozenRowCount)),"
               "merges,protectedRanges(range,description))")
MAX_LISTED = 20  # merged and protected ranges named in the answer


@dataclass(frozen=True)
class Tab:
    sheet_id: int  # the number after gid= in the browser's address
    title: str
    index: int
    kind: str  # GRID, OBJECT (a chart or image tab) or DATA_SOURCE
    hidden: bool
    rows: int  # the grid's size, not the last filled row
    cols: int
    frozen: int  # frozen header rows

    @property
    def grid(self) -> bool:
        return self.kind == "GRID"


@dataclass(frozen=True)
class Info:
    id: str
    title: str
    zone: str
    tabs: tuple[Tab, ...]
    merges: tuple[tuple[int, Box], ...]  # (sheetId, block)
    protected: tuple[tuple[int, Box, str], ...]

    def names(self, limit: int = 20) -> str:
        shown = ", ".join(clean(t.title, 80) for t in self.tabs[:limit]) or "none"
        return shown + (f", and {len(self.tabs) - limit} more (see sheets_info)" if len(self.tabs) > limit else "")

    def find(self, name: str) -> Tab | None:
        """The tab with exactly this name, or failing that this name in any case."""
        wanted = name.strip()
        return next((t for t in self.tabs if t.title == wanted), None) or next((t for t in self.tabs if t.title.lower() == wanted.lower()), None)

    def resolve(self, tab: object, gid: int | None) -> Tab | None:
        """The tab a name (any case), a sheetId or a pasted link's gid points at. None when nothing was asked for. Raises when it names no tab."""
        if isinstance(tab, str) and tab.strip():
            wanted = tab.strip()
            found = self.find(wanted)
            if found is not None:
                return found
            if wanted.isdigit():
                for t in self.tabs:
                    if t.sheet_id == int(wanted):
                        return t
            raise SheetTextError(f"There is no tab '{clean(wanted, 80)}' in that spreadsheet. Tabs: {self.names()}.")
        if gid is not None:
            for t in self.tabs:
                if t.sheet_id == gid:
                    return t
            raise SheetTextError(f"There is no tab with gid {gid} in that spreadsheet. Tabs: {self.names()}.")
        return None

    def first_grid(self) -> Tab:
        for t in self.tabs:
            if t.grid:
                return t
        raise GoogleError("That spreadsheet has no tab with cells (only charts or other objects).")

    def title_of(self, sheet_id: int) -> str:
        return next((t.title for t in self.tabs if t.sheet_id == sheet_id), "?")


def _d(value: object) -> dict:
    return value if isinstance(value, dict) else {}


def _l(value: object) -> list:
    return value if isinstance(value, list) else []


def _i(value: object, default: int = 0) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else default


def _s(value: object) -> str:
    return value if isinstance(value, str) else ""


def _box(grid: dict) -> tuple[int, Box]:
    """A GridRange (end indexes are exclusive and may be missing) as (sheetId, Box)."""
    def end(key: str) -> int | None:
        return grid[key] - 1 if isinstance(grid.get(key), int) else None
    return _i(grid.get("sheetId")), Box(_i(grid.get("startColumnIndex")), _i(grid.get("startRowIndex")), end("endColumnIndex"), end("endRowIndex"))


def parse_info(ssid: str, data: dict) -> Info:
    props = _d(data.get("properties"))
    tabs: list[Tab] = []
    merges: list[tuple[int, Box]] = []
    protected: list[tuple[int, Box, str]] = []
    for sheet in _l(data.get("sheets")):
        p, grid = _d(_d(sheet).get("properties")), _d(_d(_d(sheet).get("properties")).get("gridProperties"))
        tabs.append(Tab(_i(p.get("sheetId")), _s(p.get("title")), _i(p.get("index")), _s(p.get("sheetType")) or "GRID", p.get("hidden") is True,
                        _i(grid.get("rowCount")), _i(grid.get("columnCount")), _i(grid.get("frozenRowCount"))))
        merges += [_box(_d(m)) for m in _l(_d(sheet).get("merges"))]
        protected += [(*_box(_d(_d(r).get("range"))), _s(_d(r).get("description"))) for r in _l(_d(sheet).get("protectedRanges"))]
    tabs.sort(key=lambda t: t.index)
    return Info(_s(data.get("spreadsheetId")) or ssid, _s(props.get("title")), _s(props.get("timeZone")), tuple(tabs), tuple(merges), tuple(protected))


def render_info(info: Info) -> str:
    lines = [f"spreadsheet: {clean(info.title, 200)} (id {info.id}{', time zone ' + clean(info.zone, 60) if info.zone else ''})",
             f"tabs ({len(info.tabs)}); row counts are the grid size, not the last filled row:"]
    for n, t in enumerate(info.tabs, 1):
        if t.grid:
            size = f"{t.rows:,} rows (grid size) x {t.cols} cols" + (f" ({t.frozen} header row{'s' if t.frozen != 1 else ''} frozen)" if t.frozen else "")
        else:
            size = "chart or image, no cells" if t.kind == "OBJECT" else "connected data source, no cells"
        lines.append(f"{n}. {clean(t.title, 200)} | sheetId {t.sheet_id} | {size} | {t.kind.lower() if t.grid else 'object'}" + (" | HIDDEN" if t.hidden else ""))
    if info.merges:
        lines.append("merged ranges: " + "; ".join(f"{clean(info.title_of(s), 80)} {b.a1()}" for s, b in info.merges[:MAX_LISTED]) + (f"; and {len(info.merges) - MAX_LISTED} more" if len(info.merges) > MAX_LISTED else ""))
    if info.protected:
        lines.append("protected ranges: " + "; ".join(f"{clean(info.title_of(s), 80)} {b.a1()}" + (f' ("{clean(d, 60)}")' if d else "") for s, b, d in info.protected[:MAX_LISTED]))
    return "\n".join(lines)
