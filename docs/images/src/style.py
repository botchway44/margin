"""Shared drawing helpers for the architecture diagrams (docs/images/src/diagrams.py).

Plain SVG text, no libraries. One look for every diagram:
  warm cream page, terracotta for the main path, near-black for emphasis and heavy arrows,
  white rounded boxes for ordinary parts, grey for secondary paths, red only for "leaves this Mac" / failures.
Light theme only (the docs are read on GitHub in light and dark; the cream page keeps both readable).

Text is wrapped by an estimate of character width. `box()` raises when its text does not fit, so a clipped label
cannot be committed by accident.
"""

from __future__ import annotations

from xml.sax.saxutils import escape

COLORS = {
    "bg": "#F0EEE6",
    "terra": "#C6613F",
    "terra_dark": "#A94E2F",
    "terra_tint": "#F7E4DA",
    "ink": "#1F1E1D",
    "white": "#FFFFFF",
    "line": "#D5D0C0",
    "grey": "#8B887E",
    "grey_dark": "#5F5C54",
    "grey_tint": "#E6E3D8",
    "text": "#2B2A28",
    "mute": "#66635B",
    "green": "#3E7B57",
    "red": "#B3261E",
    "red_tint": "#F8E3E1",
}
C = COLORS
SERIF = "Georgia, 'Times New Roman', serif"
SANS = "Helvetica, Arial, sans-serif"
MONO = "Menlo, Consolas, monospace"

WIDTH = 1200
PAD = 16


def text_width(s: str, size: float, weight: int = 400, family: str = SANS) -> float:
    """A safe over-estimate of the width of one line (Helvetica and Georgia average about 0.5 em)."""
    factor = 0.52 if family != MONO else 0.62
    if weight >= 600:
        factor += 0.04
    return len(s) * size * factor


def wrap(s: str, width: float, size: float, weight: int = 400, family: str = SANS) -> list[str]:
    lines: list[str] = []
    for paragraph in s.split("\n"):
        words = paragraph.split()
        current = ""
        for word in words:
            trial = f"{current} {word}".strip()
            if text_width(trial, size, weight, family) <= width or not current:
                current = trial
            else:
                lines.append(current)
                current = word
        lines.append(current)
    return lines


class Box:
    def __init__(self, x: float, y: float, w: float, h: float) -> None:
        self.x, self.y, self.w, self.h = x, y, w, h

    def t(self, f: float = 0.5) -> tuple[float, float]:
        return (self.x + self.w * f, self.y)

    def b(self, f: float = 0.5) -> tuple[float, float]:
        return (self.x + self.w * f, self.y + self.h)

    def l(self, f: float = 0.5) -> tuple[float, float]:
        return (self.x, self.y + self.h * f)

    def r(self, f: float = 0.5) -> tuple[float, float]:
        return (self.x + self.w, self.y + self.h * f)


STYLES = {
    # fill, stroke, title colour, body colour, stroke width
    "white": (C["white"], C["line"], C["ink"], C["mute"], 1.5),
    "primary": (C["terra"], C["terra"], "#FFFFFF", "#FBEBE3", 1.5),
    "tint": (C["terra_tint"], C["terra"], C["ink"], C["grey_dark"], 1.5),
    "dark": (C["ink"], C["ink"], "#FFFFFF", "#E4E1D6", 1.5),
    "grey": (C["grey_tint"], C["grey"], C["ink"], C["grey_dark"], 1.5),
    "red": (C["red_tint"], C["red"], C["ink"], C["grey_dark"], 2),
}

HEAD = {"main": (C["terra"], 3.0, "ah-terra"), "dark": (C["ink"], 4.5, "ah-ink"), "grey": (C["grey"], 2.2, "ah-grey"), "red": (C["red"], 3.0, "ah-red")}


class Canvas:
    def __init__(self, title: str, subtitle: str, width: int = WIDTH) -> None:
        self.width = width
        self.parts: list[str] = []
        self.bottom = 0.0
        self.under: list[str] = []  # drawn first (group frames)
        self.heading(title, subtitle)

    # -- primitives --------------------------------------------------------------------------------------
    def _grow(self, y: float) -> None:
        self.bottom = max(self.bottom, y)

    def text(self, x: float, y: float, s: str, size: float = 14, weight: int = 400, fill: str = C["text"], family: str = SANS, anchor: str = "start", italic: bool = False) -> None:
        style = ' font-style="italic"' if italic else ""
        self.parts.append(f'<text x="{x:g}" y="{y:g}" font-family="{family}" font-size="{size:g}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}"{style}>{escape(s)}</text>')
        self._grow(y + 6)

    def lines(self, x: float, y: float, lines: list[str], size: float, fill: str, weight: int = 400, family: str = SANS, lead: float = 1.38, anchor: str = "start") -> float:
        for i, line in enumerate(lines):
            self.text(x, y + i * size * lead, line, size, weight, fill, family, anchor)
        return y + len(lines) * size * lead

    def heading(self, title: str, subtitle: str) -> None:
        self.text(40, 66, title, 36, 400, C["ink"], SERIF)
        sub = wrap(subtitle, self.width - 80, 16)
        self.lines(40, 96, sub, 16, C["mute"])
        self.bottom = 96 + len(sub) * 22

    # -- boxes -------------------------------------------------------------------------------------------
    def box(self, x: float, y: float, w: float, h: float | None, title: str = "", body: str = "", style: str = "white", dashed: bool = False,
            size: float = 14, title_size: float = 19, align: str = "left", radius: float = 14, badge: str | None = None) -> Box:
        fill, stroke, tcol, bcol, sw = STYLES[style]
        inner = w - 2 * PAD
        tl = wrap(title, inner, title_size, 400, SERIF) if title else []
        bl = wrap(body, inner, size) if body else []
        need = PAD + len(tl) * title_size * 1.25 + (6 if tl and bl else 0) + len(bl) * size * 1.38 + PAD - 4
        if h is None:
            h = need
        elif need > h + 0.5:
            raise ValueError(f"box '{title}' needs {need:.0f}px of height, has {h:.0f}")
        for line in tl + bl:
            pass
        dash = ' stroke-dasharray="7 6"' if dashed else ""
        self.parts.append(f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h:g}" rx="{radius:g}" fill="{fill}" stroke="{stroke}" stroke-width="{sw:g}"{dash}/>')
        cx = x + w / 2 if align == "center" else x + PAD
        anchor = "middle" if align == "center" else "start"
        ty = y + PAD + title_size * 0.85
        if tl:
            for i, line in enumerate(tl):
                self.text(cx, ty + i * title_size * 1.25, line, title_size, 400, tcol, SERIF, anchor)
            ty += (len(tl) - 1) * title_size * 1.25 + title_size * 0.4 + 14
        else:
            ty = y + PAD + size
        for i, line in enumerate(bl):
            self.text(cx, ty + i * size * 1.38, line, size, 400, bcol, SANS, anchor)
        self._grow(y + h)
        if badge:
            self.badge(x + w - 18, y + 18, badge)
        return Box(x, y, w, h)

    def measure(self, w: float, title: str, body: str, size: float = 14, title_size: float = 19) -> float:
        inner = w - 2 * PAD
        tl = wrap(title, inner, title_size, 400, SERIF) if title else []
        bl = wrap(body, inner, size) if body else []
        return PAD + len(tl) * title_size * 1.25 + (6 if tl and bl else 0) + len(bl) * size * 1.38 + PAD - 4

    def row(self, y: float, w: float, xs: list[float], specs: list[tuple[str, str, str]], **kw: float) -> list[Box]:
        """Boxes side by side, all as tall as the tallest."""
        h = max(self.measure(w, t, b, title_size=kw.get("title_size", 19)) for t, b, _ in specs)
        return [self.box(x, y, w, h, t, b, st, **kw) for x, (t, b, st) in zip(xs, specs)]

    def group(self, x: float, y: float, w: float, h: float, title: str, note: str = "") -> Box:
        """A large frame drawn BEHIND everything else, with a serif heading."""
        self.under.append(f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h:g}" rx="20" fill="#F8F6F0" stroke="{C["line"]}" stroke-width="1.5" stroke-dasharray="3 7"/>')
        self.under.append(f'<text x="{x + 18:g}" y="{y + 30:g}" font-family="{SERIF}" font-size="22" fill="{C["ink"]}">{escape(title)}</text>')
        if note:
            self.under.append(f'<text x="{x + 18:g}" y="{y + 50:g}" font-family="{SANS}" font-size="13" fill="{C["mute"]}">{escape(note)}</text>')
        self._grow(y + h)
        return Box(x, y, w, h)

    def pill(self, x: float, y: float, s: str, style: str = "dark", size: float = 14) -> Box:
        fill, stroke, tcol, _, _ = STYLES[style]
        w = text_width(s, size, 600) + 28
        self.parts.append(f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{size + 16:g}" rx="{(size + 16) / 2:g}" fill="{fill}" stroke="{stroke}" stroke-width="1.5"/>')
        self.text(x + w / 2, y + size + 3, s, size, 600, tcol, SANS, "middle")
        self._grow(y + size + 16)
        return Box(x, y, w, size + 16)

    def badge(self, cx: float, cy: float, s: str) -> None:
        self.parts.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="11" fill="{C["terra"]}"/>')
        self.text(cx, cy + 5, s, 13, 700, "#FFFFFF", SANS, "middle")

    # -- arrows ------------------------------------------------------------------------------------------
    def arrow(self, pts: list[tuple[float, float]], kind: str = "main", dashed: bool = False, head: bool = True, radius: float = 12) -> None:
        color, width, marker = HEAD[kind]
        d = rounded_path(pts, radius)
        dash = ' stroke-dasharray="8 7"' if dashed else ""
        mark = f' marker-end="url(#{marker})"' if head else ""
        self.parts.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width:g}" stroke-linecap="round" stroke-linejoin="round"{dash}{mark}/>')
        for _, py in pts:
            self._grow(py + 4)

    def tag(self, x: float, y: float, s: str, style: str = "dark", size: float = 13) -> None:
        """A short bold label sitting on a line (Yes / No / Ready / Not yet). (x, y) is its centre."""
        w = text_width(s, size, 700) + 18
        h = size + 10
        fill = {"dark": C["ink"], "main": C["terra"], "grey": C["grey_dark"], "red": C["red"], "green": C["green"], "plain": C["bg"]}[style]
        tcol = C["ink"] if style == "plain" else "#FFFFFF"
        self.parts.append(f'<rect x="{x - w / 2:g}" y="{y - h / 2:g}" width="{w:g}" height="{h:g}" rx="{h / 2:g}" fill="{fill}"/>')
        self.text(x, y + size * 0.36, s, size, 700, tcol, SANS, "middle")

    def note(self, x: float, y: float, s: str, width: float, size: float = 13, fill: str = C["mute"], anchor: str = "start", italic: bool = False) -> float:
        lines = wrap(s, width, size)
        for i, line in enumerate(lines):
            self.text(x, y + i * size * 1.4, line, size, 400, fill, SANS, anchor, italic)
        return y + len(lines) * size * 1.4

    # -- status shapes: a colour AND a shape, never colour alone -----------------------------------------
    def shape(self, cx: float, cy: float, kind: str) -> None:
        g, r, ink, gr = C["green"], C["red"], C["ink"], C["grey"]
        p = self.parts
        if kind == "dot":  # running / ready / on
            p.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="8" fill="{g}"/>')
        elif kind == "ring":  # stopped on purpose
            p.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="7" fill="none" stroke="{gr}" stroke-width="2.5"/>')
        elif kind == "pending":  # starting: a grey dot with a halo (it pulses in the app)
            p.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="10" fill="{gr}" fill-opacity="0.3"/><circle cx="{cx:g}" cy="{cy:g}" r="5.5" fill="{gr}"/>')
        elif kind == "ringdot":  # needs setup
            p.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="8" fill="none" stroke="{gr}" stroke-width="2.5"/><circle cx="{cx:g}" cy="{cy:g}" r="3" fill="{gr}"/>')
        elif kind == "reddot":  # down / failed
            p.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="8" fill="{r}"/>')
        elif kind == "triangle":  # leaves this Mac / needs attention
            p.append(f'<path d="M{cx:g},{cy - 10:g} L{cx + 10:g},{cy + 8:g} L{cx - 10:g},{cy + 8:g} z" fill="{r}" stroke="{r}" stroke-width="2" stroke-linejoin="round"/>')
            p.append(f'<rect x="{cx - 1:g}" y="{cy - 4:g}" width="2" height="6" fill="#FFFFFF"/><circle cx="{cx:g}" cy="{cy + 5:g}" r="1.2" fill="#FFFFFF"/>')
        elif kind == "square":  # failed
            p.append(f'<rect x="{cx - 7:g}" y="{cy - 7:g}" width="14" height="14" rx="2" fill="{r}"/>')
        elif kind == "check":  # allowed / stays here
            p.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="10" fill="{g}"/><path d="M{cx - 5:g},{cy:g} L{cx - 1:g},{cy + 4:g} L{cx + 6:g},{cy - 4:g}" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>')
        elif kind == "ask":  # asks you
            p.append(f'<circle cx="{cx:g}" cy="{cy:g}" r="10" fill="{C["terra"]}"/>')
            self.text(cx, cy + 5, "?", 14, 700, "#FFFFFF", SANS, "middle")
        elif kind == "stop":  # refused
            p.append(f'<rect x="{cx - 9:g}" y="{cy - 9:g}" width="18" height="18" rx="3" fill="{ink}"/><path d="M{cx - 4:g},{cy - 4:g} L{cx + 4:g},{cy + 4:g} M{cx + 4:g},{cy - 4:g} L{cx - 4:g},{cy + 4:g}" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round"/>')
        else:
            raise ValueError(kind)

    def legend(self, x: float, y: float, items: list[tuple[str, str]], title: str = "") -> None:
        """items: (swatch, label). A swatch is a box style name or 'shape:<kind>' or 'arrow:<kind>'."""
        cx = x
        if title:
            self.text(cx, y + 5, title, 13, 700, C["ink"])
            cx += text_width(title, 13, 700) + 16
        for swatch, label in items:
            if swatch.startswith("shape:"):
                self.shape(cx + 10, y, swatch[6:])
                cx += 28
            elif swatch.startswith("arrow:"):
                self.arrow([(cx, y), (cx + 34, y)], swatch[6:])
                cx += 46
            else:
                fill, stroke, _, _, _ = STYLES[swatch]
                self.parts.append(f'<rect x="{cx:g}" y="{y - 8:g}" width="26" height="16" rx="5" fill="{fill}" stroke="{stroke}" stroke-width="1.5"/>')
                cx += 36
            self.text(cx, y + 5, label, 13, 400, C["text"])
            cx += text_width(label, 13) + 28
        self._grow(y + 14)

    # -- output ------------------------------------------------------------------------------------------
    def svg(self) -> str:
        height = int(self.bottom + 36)
        defs = "".join(
            f'<marker id="{m}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="15" markerHeight="15" markerUnits="userSpaceOnUse" orient="auto"><path d="M0.5,0.8 L9.5,5 L0.5,9.2 z" fill="{col}" stroke="{col}" stroke-width="0.8" stroke-linejoin="round"/></marker>'
            for col, _, m in HEAD.values()
        )
        head = f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.width}" height="{height}" viewBox="0 0 {self.width} {height}">'
        return "\n".join([head, f"<defs>{defs}</defs>", f'<rect width="{self.width}" height="{height}" fill="{C["bg"]}"/>', *self.under, *self.parts, "</svg>", ""])


def rounded_path(pts: list[tuple[float, float]], r: float) -> str:
    """A polyline with rounded elbows."""
    if len(pts) == 2:
        return f"M{pts[0][0]:g},{pts[0][1]:g} L{pts[1][0]:g},{pts[1][1]:g}"
    d = f"M{pts[0][0]:g},{pts[0][1]:g}"
    for i in range(1, len(pts) - 1):
        (x0, y0), (x1, y1), (x2, y2) = pts[i - 1], pts[i], pts[i + 1]
        l1 = max(abs(x1 - x0), abs(y1 - y0))
        l2 = max(abs(x2 - x1), abs(y2 - y1))
        rr = min(r, l1 / 2, l2 / 2)
        ax, ay = x1 - rr * _sign(x1 - x0), y1 - rr * _sign(y1 - y0)
        bx, by = x1 + rr * _sign(x2 - x1), y1 + rr * _sign(y2 - y1)
        d += f" L{ax:g},{ay:g} Q{x1:g},{y1:g} {bx:g},{by:g}"
    d += f" L{pts[-1][0]:g},{pts[-1][1]:g}"
    return d


def _sign(v: float) -> float:
    return (v > 0) - (v < 0)


def elbow(p: tuple[float, float], q: tuple[float, float], mode: str = "hv", mid: float | None = None) -> list[tuple[float, float]]:
    """Right-angle route from p to q. hv: across then down. vh: down then across. vhv / hvh: three legs (mid is the middle leg's coordinate)."""
    (px, py), (qx, qy) = p, q
    if mode == "hv":
        return [p, (qx, py), q]
    if mode == "vh":
        return [p, (px, qy), q]
    if mode == "vhv":
        m = (py + qy) / 2 if mid is None else mid
        return [p, (px, m), (qx, m), q]
    if mode == "hvh":
        m = (px + qx) / 2 if mid is None else mid
        return [p, (m, py), (m, qy), q]
    raise ValueError(mode)


def hl(p: tuple[float, float], q: tuple[float, float]) -> list[tuple[float, float]]:
    """Sideways link: straight when level, otherwise a tidy elbow in the middle (never a slanted line)."""
    return [p, q] if abs(p[1] - q[1]) < 1 else elbow(p, q, "hvh")
