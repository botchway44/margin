"""A small zstd decompressor in plain Python (RFC 8878), so a test can read the .fig files with the standard library only.

Python 3.12 has no zstd module (3.14 does). Used by figtext.py. Not fast; fine for the 100 to 500 KB the diagram files hold.
Not supported (raises ZstdError): dictionaries. The content checksum is skipped, not checked.
"""

from __future__ import annotations

import struct

LL_BASE = [*range(16), 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]
LL_BITS = [0] * 16 + [1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
ML_BASE = [*range(3, 35), 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539]
ML_BITS = [0] * 32 + [1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
LL_DEFAULT = (6, [4, 3, *[2] * 11, 1, 1, 1, *[2] * 9, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1])
ML_DEFAULT = (6, [1, 4, 3, *[2] * 6, *[1] * 37, *[-1] * 7])
OF_DEFAULT = (5, [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1])


class ZstdError(ValueError):
    pass


class _Rev:
    """Reads bits from the end of a buffer towards its start (the last byte holds a 1 marker above the data)."""

    def __init__(self, data: bytes) -> None:
        if not data or data[-1] == 0:
            raise ZstdError("bad bitstream end")
        self.data = data
        self.pos = (len(data) - 1) * 8 + data[-1].bit_length() - 1  # bits left

    def read(self, n: int) -> int:
        if n == 0:
            return 0
        lo = self.pos - n
        self.pos = lo
        if lo >= 0:
            first = lo >> 3
            chunk = int.from_bytes(self.data[first : ((lo + n - 1) >> 3) + 1], "little")
            return (chunk >> (lo & 7)) & ((1 << n) - 1)
        have = lo + n  # bits that really exist; the rest read as zeros
        if have <= 0:
            return 0
        chunk = int.from_bytes(self.data[: ((have - 1) >> 3) + 1], "little") & ((1 << have) - 1)
        return chunk << -lo


def _fse_table(norm: list[int], log: int) -> list[tuple[int, int, int]]:
    """Decoding table: state -> (symbol, bits to read, baseline)."""
    size = 1 << log
    symbols = [0] * size
    high = size - 1
    for s, c in enumerate(norm):
        if c == -1:
            symbols[high] = s
            high -= 1
    step = (size >> 1) + (size >> 3) + 3
    pos = 0
    for s, c in enumerate(norm):
        for _ in range(max(c, 0)):
            symbols[pos] = s
            pos = (pos + step) & (size - 1)
            while pos > high:
                pos = (pos + step) & (size - 1)
    nxt = [1 if c == -1 else c for c in norm]
    table = []
    for i in range(size):
        s = symbols[i]
        n = nxt[s]
        nxt[s] += 1
        bits = log - (n.bit_length() - 1)
        table.append((s, bits, (n << bits) - size))
    return table


def _read_fse_header(data: bytes, max_log: int, max_sym: int) -> tuple[int, list[int], int]:
    """Read normalized counts; returns (accuracy log, counts, bytes used)."""
    big = int.from_bytes(data[:256], "little")
    bit = 0

    def take(n: int) -> int:
        nonlocal bit
        v = (big >> bit) & ((1 << n) - 1)
        bit += n
        return v

    log = take(4) + 5
    if log > max_log:
        raise ZstdError("fse accuracy too large")
    remaining = (1 << log) + 1
    threshold = 1 << log
    nbits = log + 1
    norm: list[int] = []
    prev0 = False
    while remaining > 1 and len(norm) <= max_sym:
        if prev0:
            run = 0
            while True:
                r = take(2)
                run += r
                if r != 3:
                    break
            norm.extend([0] * run)
            prev0 = False
            if len(norm) > max_sym:
                break
        mx = 2 * threshold - 1 - remaining
        low = (big >> bit) & (threshold - 1)
        if low < mx:
            count = low
            bit += nbits - 1
        else:
            count = (big >> bit) & (2 * threshold - 1)
            if count >= threshold:
                count -= mx
            bit += nbits
        count -= 1
        remaining -= abs(count)
        norm.append(count)
        prev0 = count == 0
        while remaining < threshold:
            nbits -= 1
            threshold >>= 1
    return log, norm, (bit + 7) >> 3


def _huffman(data: bytes) -> tuple[list[tuple[int, int]], int, int]:
    """Read a Huffman tree description; returns (table indexed by max_bits peek -> (symbol, nbits), max_bits, bytes used)."""
    head = data[0]
    if head < 128:
        comp = data[1 : 1 + head]
        log, norm, used = _read_fse_header(comp, 6, 255)
        table = _fse_table(norm, log)
        rd = _Rev(comp[used:])
        s1 = rd.read(log)
        s2 = rd.read(log)
        weights: list[int] = []
        while True:
            sym, bits, base = table[s1]
            weights.append(sym)
            s1 = base + rd.read(bits)
            if rd.pos < 0:
                weights.append(table[s2][0])
                break
            sym, bits, base = table[s2]
            weights.append(sym)
            s2 = base + rd.read(bits)
            if rd.pos < 0:
                weights.append(table[s1][0])
                break
            if len(weights) > 255:
                raise ZstdError("too many weights")
        consumed = 1 + head
    else:
        n = head - 127
        raw = data[1 : 1 + (n + 1) // 2]
        weights = []
        for b in raw:
            weights += [b >> 4, b & 15]
        weights = weights[:n]
        consumed = 1 + (n + 1) // 2
    total = sum(1 << (w - 1) for w in weights if w)
    if total == 0:
        raise ZstdError("empty huffman tree")
    max_bits = total.bit_length()
    left = (1 << max_bits) - total
    if left & (left - 1):
        raise ZstdError("bad huffman weights")
    weights.append(left.bit_length())
    table: list[tuple[int, int]] = []
    for w in range(1, max_bits + 1):
        for sym, sw in enumerate(weights):
            if sw == w:
                table += [(sym, max_bits + 1 - w)] * (1 << (w - 1))
    if len(table) != 1 << max_bits:
        raise ZstdError("bad huffman table")
    return table, max_bits, consumed


def _huff_stream(stream: bytes, count: int, table: list[tuple[int, int]], max_bits: int) -> bytes:
    rd = _Rev(stream)
    out = bytearray()
    for _ in range(count):
        peek = rd.read(max_bits)
        sym, nb = table[peek]
        rd.pos += max_bits - nb  # give back the bits that were not used
        out.append(sym)
    return bytes(out)


class _State:
    def __init__(self) -> None:
        self.huff: tuple[list[tuple[int, int]], int] | None = None
        self.tables: dict[str, list[tuple[int, int, int]] | None] = {"ll": None, "of": None, "ml": None}
        self.reps = [1, 4, 8]


def _literals(buf: bytes, i: int, st: _State) -> tuple[bytes, int]:
    b0 = buf[i]
    kind = b0 & 3
    fmt = (b0 >> 2) & 3
    if kind < 2:
        if fmt in (0, 2):
            size, hdr = b0 >> 3, 1
        elif fmt == 1:
            size, hdr = (b0 >> 4) | (buf[i + 1] << 4), 2
        else:
            size, hdr = (b0 >> 4) | (buf[i + 1] << 4) | (buf[i + 2] << 12), 3
        i += hdr
        if kind == 0:
            return buf[i : i + size], i + size
        return buf[i : i + 1] * size, i + 1
    hdr = {0: 3, 1: 3, 2: 4, 3: 5}[fmt]
    v = int.from_bytes(buf[i : i + hdr], "little")
    bits = {0: 10, 1: 10, 2: 14, 3: 18}[fmt]
    regen = (v >> 4) & ((1 << bits) - 1)
    comp = (v >> (4 + bits)) & ((1 << bits) - 1)
    i += hdr
    block = buf[i : i + comp]
    end = i + comp
    if kind == 2:
        table, mb, used = _huffman(block)
        st.huff = (table, mb)
        block = block[used:]
    elif st.huff is None:
        raise ZstdError("treeless literals without a tree")
    table, mb = st.huff  # type: ignore[misc]
    if fmt == 0:
        return _huff_stream(block, regen, table, mb), end
    s1, s2, s3 = struct.unpack("<HHH", block[:6])
    parts = [block[6 : 6 + s1], block[6 + s1 : 6 + s1 + s2], block[6 + s1 + s2 : 6 + s1 + s2 + s3], block[6 + s1 + s2 + s3 :]]
    each = (regen + 3) // 4
    sizes = [each, each, each, regen - 3 * each]
    return b"".join(_huff_stream(p, n, table, mb) for p, n in zip(parts, sizes, strict=True)), end


def _seq_table(mode: int, buf: bytes, i: int, default: tuple[int, list[int]], max_log: int, max_sym: int, prev: list[tuple[int, int, int]] | None) -> tuple[list[tuple[int, int, int]], int]:
    if mode == 0:
        return _fse_table(default[1], default[0]), i
    if mode == 1:
        return [(buf[i], 0, 0)], i + 1
    if mode == 2:
        log, norm, used = _read_fse_header(buf[i : i + 128], max_log, max_sym)
        return _fse_table(norm, log), i + used
    if prev is None:
        raise ZstdError("repeat table without a previous one")
    return prev, i


def _block(buf: bytes, st: _State, out: bytearray) -> None:
    lits, i = _literals(buf, 0, st)
    b = buf[i]
    if b == 0:
        out += lits
        return
    if b < 128:
        n, i = b, i + 1
    elif b < 255:
        n, i = ((b - 128) << 8) + buf[i + 1], i + 2
    else:
        n, i = buf[i + 1] + (buf[i + 2] << 8) + 0x7F00, i + 3
    modes = buf[i]
    i += 1
    st.tables["ll"], i = _seq_table(modes >> 6, buf, i, LL_DEFAULT, 9, 35, st.tables["ll"])
    st.tables["of"], i = _seq_table((modes >> 4) & 3, buf, i, OF_DEFAULT, 8, 31, st.tables["of"])
    st.tables["ml"], i = _seq_table((modes >> 2) & 3, buf, i, ML_DEFAULT, 9, 52, st.tables["ml"])
    ll_t, of_t, ml_t = st.tables["ll"], st.tables["of"], st.tables["ml"]
    assert ll_t and of_t and ml_t
    rd = _Rev(buf[i:])
    ll_s = rd.read(len(ll_t).bit_length() - 1)
    of_s = rd.read(len(of_t).bit_length() - 1)
    ml_s = rd.read(len(ml_t).bit_length() - 1)
    lp = 0
    reps = st.reps
    for k in range(n):
        ofc = of_t[of_s][0]
        mlc = ml_t[ml_s][0]
        llc = ll_t[ll_s][0]
        off_val = (1 << ofc) + rd.read(ofc)
        ml = ML_BASE[mlc] + rd.read(ML_BITS[mlc])
        ll = LL_BASE[llc] + rd.read(LL_BITS[llc])
        if off_val > 3:
            off = off_val - 3
            reps[:] = [off, reps[0], reps[1]]
        else:
            idx = off_val - 1 + (1 if ll == 0 else 0)
            if idx == 0:
                off = reps[0]
            elif idx == 1:
                off = reps[1]
                reps[:] = [reps[1], reps[0], reps[2]]
            elif idx == 2:
                off = reps[2]
                reps[:] = [reps[2], reps[0], reps[1]]
            else:
                off = reps[0] - 1
                reps[:] = [off, reps[0], reps[1]]
        out += lits[lp : lp + ll]
        lp += ll
        if off <= 0 or off > len(out):
            raise ZstdError("bad match offset")
        start = len(out) - off
        if off >= ml:
            out += out[start : start + ml]
        else:
            for j in range(ml):
                out.append(out[start + j])
        if k + 1 < n:
            _, bits, base = ll_t[ll_s]
            ll_s = base + rd.read(bits)
            _, bits, base = ml_t[ml_s]
            ml_s = base + rd.read(bits)
            _, bits, base = of_t[of_s]
            of_s = base + rd.read(bits)
    out += lits[lp:]


def decompress(data: bytes) -> bytes:
    """Decompress one or more zstd frames (skippable frames are ignored)."""
    out = bytearray()
    i = 0
    while i < len(data):
        magic = struct.unpack_from("<I", data, i)[0]
        if 0x184D2A50 <= magic <= 0x184D2A5F:
            i += 8 + struct.unpack_from("<I", data, i + 4)[0]
            continue
        if magic != 0xFD2FB528:
            raise ZstdError("not a zstd frame")
        fhd = data[i + 4]
        i += 5
        single = (fhd >> 5) & 1
        if not single:
            i += 1
        if fhd & 3:
            raise ZstdError("dictionaries are not supported")
        i += {0: 1 if single else 0, 1: 2, 2: 4, 3: 8}[fhd >> 6]
        st = _State()
        while True:
            h = int.from_bytes(data[i : i + 3], "little")
            i += 3
            last, kind, size = h & 1, (h >> 1) & 3, h >> 3
            if kind == 0:
                out += data[i : i + size]
                i += size
            elif kind == 1:
                out += data[i : i + 1] * size
                i += 1
            elif kind == 2:
                _block(data[i : i + size], st, out)
                i += size
            else:
                raise ZstdError("reserved block type")
            if last:
                break
        if fhd & 4:
            i += 4
    return bytes(out)
