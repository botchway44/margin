"""A small zstd decompressor in plain Python (RFC 8878), so a test can read the .fig files with the standard library only.

Python 3.12 has no zstd module (3.14 does). Used by figtext.py. Not fast; fine for the 100 to 500 KB the diagram files hold.
The tables, bit reader, FSE and Huffman parts are in zstd_tables.py; this file reads frames, blocks and sequences.
Not supported (raises ZstdError): dictionaries. The content checksum is skipped, not checked.
"""

from __future__ import annotations

import struct

from zstd_tables import (
    LL_BASE, LL_BITS, LL_DEFAULT, ML_BASE, ML_BITS, ML_DEFAULT, OF_DEFAULT, Rev, ZstdError, fse_table, huff_stream, huffman, read_fse_header,
)

__all__ = ["ZstdError", "decompress"]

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
        table, mb, used = huffman(block)
        st.huff = (table, mb)
        block = block[used:]
    elif st.huff is None:
        raise ZstdError("treeless literals without a tree")
    assert st.huff is not None
    table, mb = st.huff
    if fmt == 0:
        return huff_stream(block, regen, table, mb), end
    s1, s2, s3 = struct.unpack("<HHH", block[:6])
    parts = [block[6 : 6 + s1], block[6 + s1 : 6 + s1 + s2], block[6 + s1 + s2 : 6 + s1 + s2 + s3], block[6 + s1 + s2 + s3 :]]
    each = (regen + 3) // 4
    sizes = [each, each, each, regen - 3 * each]
    return b"".join(huff_stream(p, n, table, mb) for p, n in zip(parts, sizes, strict=True)), end


def _seq_table(mode: int, buf: bytes, i: int, default: tuple[int, list[int]], max_log: int, max_sym: int, prev: list[tuple[int, int, int]] | None) -> tuple[list[tuple[int, int, int]], int]:
    if mode == 0:
        return fse_table(default[1], default[0]), i
    if mode == 1:
        return [(buf[i], 0, 0)], i + 1
    if mode == 2:
        log, norm, used = read_fse_header(buf[i : i + 128], max_log, max_sym)
        return fse_table(norm, log), i + used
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
    rd = Rev(buf[i:])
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
