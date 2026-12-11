"""Tables, bit reader, FSE and Huffman decoding for zstd_pure.py (RFC 8878). Standard library only.

Python 3.12 has no zstd module (3.14 does). Used by figtext.py. Not fast; fine for the 100 to 500 KB the diagram files hold.
Not supported (raises ZstdError): dictionaries. The content checksum is skipped, not checked.
"""

from __future__ import annotations

LL_BASE = [*range(16), 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]
LL_BITS = [0] * 16 + [1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
ML_BASE = [*range(3, 35), 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539]
ML_BITS = [0] * 32 + [1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
LL_DEFAULT = (6, [4, 3, *[2] * 11, 1, 1, 1, *[2] * 9, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1])
ML_DEFAULT = (6, [1, 4, 3, *[2] * 6, *[1] * 37, *[-1] * 7])
OF_DEFAULT = (5, [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1])


class ZstdError(ValueError):
    pass


class Rev:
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


def fse_table(norm: list[int], log: int) -> list[tuple[int, int, int]]:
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


def read_fse_header(data: bytes, max_log: int, max_sym: int) -> tuple[int, list[int], int]:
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


def huffman(data: bytes) -> tuple[list[tuple[int, int]], int, int]:
    """Read a Huffman tree description; returns (table indexed by max_bits peek -> (symbol, nbits), max_bits, bytes used)."""
    head = data[0]
    if head < 128:
        comp = data[1 : 1 + head]
        log, norm, used = read_fse_header(comp, 6, 255)
        fse = fse_table(norm, log)
        rd = Rev(comp[used:])
        s1 = rd.read(log)
        s2 = rd.read(log)
        weights: list[int] = []
        while True:
            sym, bits, base = fse[s1]
            weights.append(sym)
            s1 = base + rd.read(bits)
            if rd.pos < 0:
                weights.append(fse[s2][0])
                break
            sym, bits, base = fse[s2]
            weights.append(sym)
            s2 = base + rd.read(bits)
            if rd.pos < 0:
                weights.append(fse[s1][0])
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


def huff_stream(stream: bytes, count: int, table: list[tuple[int, int]], max_bits: int) -> bytes:
    rd = Rev(stream)
    out = bytearray()
    for _ in range(count):
        peek = rd.read(max_bits)
        sym, nb = table[peek]
        rd.pos += max_bits - nb  # give back the bits that were not used
        out.append(sym)
    return bytes(out)
