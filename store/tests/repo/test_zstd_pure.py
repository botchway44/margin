"""zstd_pure.py against frames made by the `zstd` tool (levels 1, 3, 9, 19), kept here as base64 so the test needs no tool.

The diagram files alone use only some of the decoder (custom tables); these frames also use the predefined tables and direct
Huffman weights. Input text is made from a seeded generator, so each frame can be compared with what it must decompress to.
"""

from __future__ import annotations

import base64
import random

import pytest
from zstd_pure import ZstdError, decompress

WORDS = "the model reads a note then opens one node and keeps the last steps as written".split()
CODES = [f"w{i}x" for i in range(60)]


def _text(seed: int, count: int, vocab: list[str]) -> bytes:
    r = random.Random(seed)
    return " ".join(r.choice(vocab) for _ in range(count)).encode()


FRAMES = [
    ("words-l1", 1, 400, WORDS,
        "".join([
            "KLUv/QRIXREA9hUuE6AlyQEA0lZ6p2bdc+L//7X/WQMoACkAJwBaxUXPooqrlloa0FTLVHGN0I8+G6r4uILoszGT+wMMAZpKsYbr",
            "oF4c6zBKCWYVl/gI/Vw8riAu09MoJai4PhvTcB1sGaUE+mzQEz1CP/TkigfiChc34M+G5goyVXyUEoirF6sUu+Iz1aOUgOLPxmai",
            "p1JMsUxPFWcV13AdLJ8Nis8N0KM3iukN14HiyZMt4pvofTYu5jqMUoKLLaInOoCwqCGWYlWSNNlZAzACQohhznoRIAjDk9zB0wyb",
            "ARAdLxgrcI7UaoS3LxuOGLiVbDvrKqq6arLb7FL9TiCJ0TIY8rbeNEoIsfEDa30+oaytthONi5foDnB3obcmEcSfji7MT/Lf5F+Y",
            "MEuYVv4hCmoroGfCUl8ZkxFmYdx9srmY8rNWMNH9sUvg5qwNcc34QYxklKU5q3PdksjpcDb3UB0Ck2LnaDvJmkEiqP4Dseam1SKu",
            "q6GVCyGRBxliDrWxOD8zgq0YIFxaaMxhxSfQKBTgVXDMV71WQW0AM2bKOTQD7iBxWrm8pnWXjzoF1U8dfnHxMGxAPpSXNFaMQaK6",
            "Hi3Ja1JBdfl7YJZhP/MkH3TFt4poV2J4XQpeCaMTl7F914W60GLye7EM/RV28BKgUZcJdox8nOQgdTQ6w60S9WXQQGcMIM9SqfhE",
            "gIaqu00R4t8BeY35ri8oYFbrw93upM+PufoJuaOyHAp5qaHwcViqaFQ6lQ==",
        ])),
    ("words-l19", 2, 600, WORDS,
        "".join([
            "KLUv/QRoTRMA4sYPEMAXOgDsFmSlyZblXFW94OCsqfx/l1/vfv3naur0X1+ny6rAOGi6puxQoIsehAoWCZXFCDeVdSmBok1DBm6I",
            "gTOoUdeWKm0GIQhCUZyV3HoRIAhRMYIKhk3SGO8QwVSgz7JZxqXzITc4GM9Mnxjo2QzlHGFlOLs8+68jXugi4/7UNEhKRDbbKe9E",
            "qUExfQ+OOf8z4R/90gfiHJyH1O3XlBVm6ZpZlYLTgWgepcLSCTmwOtjsnZ/2es84RrmP1b6nGiWa/HMlvwtNsZ+kZCS1yln4fPly",
            "hInlRdIFPEezUo/A1VU1TWbacohagiijH4slkFm0IIUE0HLJI0iWgSqITAUfrot3eECM1ihpii1tPQyEEPSaLMmPric5bAnpFPmC",
            "bssg3I4lYc4H1rQzUtayJcBnlV0Ax6rLAmQ8toFz7H+O6XdTj7po4qN4KlRTCVP5Ixh8Piev6VbalNc0BOqCWUkux8btPvM7EllI",
            "90sSH0VCXsb4F59sw8RDqbIQbqFJWOm41MrVy+HKfZobo92lmdecGJ6olIACn8QH8OhkM8YadbAta7DNiWZKj4QDo72Kf1sNJxKY",
            "sjfRNq6gU7YZSH5E3mBYXuIVxkQKjcuE66ZG3w6beoNucx1ebKA50FF/Q+usUJE33g4EHe5Kwg66GUdhTYMkjYI8epwloSHSTFEW",
            "sMqswrksuYDB9PA3DaxDDTOzuKKkE81XNc/saxgrME7sEB5FigGTY3ANBGlH+ioW90lIefg1DRMB3o8L1Pkvdh0MB2BlMtby5eID",
            "4dvhFngLL7/IvlC8Kysa4e3bshFrvZDGuNRGooQh",
        ])),
    ("many-words-l3", 3, 500, CODES,
        "".join([
            "KLUv/QRYzRUAYk8fDODpBRDsLXdKKYXP1TXIGwhykP307So+tqLuMNDbTJfjgCK87b/9BbvPYE8Ee6vfgXkmiIlBd/T2gsMA2rPu",
            "Q9Jj3JHUGkRJah+GYDDjSWpjJEWx4TFJmSTVktT4GCT1nzdJcSTlkdTDemCTFChJiZNUSVKCpFySmpLURwGBP6gR6iXJPpsBcYQE",
            "KYi99QERYFhGQKYOU7vuttzpbdA5J4wU+95yU0jAUnwQOK3/vJrK5l6y7scKExbXoXSgxaHdFQf2iFqLKSpIEeddZfegNHAY+W8K",
            "7GVlXCP7ih6Qz6nfwBY/E/4YLVtr5vWkpMp1qU/k8XCJVlH+IaEyePLob1vYN/cJA63kFLJTUkV74JuCeBSgJlaCQKIFS4G1x6KL",
            "VSgdaGF+m2TKQk9GmGXddeEZixD6NDD52mFiiatK2BO3NyLUzZZJJSrQPEhWBUaxHDWIIgJXKGHVYvB4uHd6Nv4xkkmWpFGFiS/G",
            "PXFRTBFK+aBrpIdnoKv9c2lYbLaGf8stF7exRASEVLFibTqBYc04JcV5sl2TunZUeDpw9wAryuL7wh0CcFoPtIQ47OGJKEHywqXx",
            "22BTjRfzmm9waTJzWB6Cp06ACaEEJfQ9gFlN1K29Ld83ZGTs9qzQpb26Ji7FEHsDlb/my2rw6PUv4618Y7DHoRQtZw0qEOO+G4o2",
            "KBvE+GAqCk5sTqj3do5+IoReSjNTMOZ2YmWwCbwhivKk0RYutd06yrljXxYh2DouQkMQAHuoUonIJWaByx/IpugzDWVpaQp0As3H",
            "r+i8NHC8UW7Aty7PS2Hd0ZQIdKR+zfaCjCIVooV19zIgITK0wONo9qVkcdU7EImiJXkRBlAVq9FSvkJ9eD6dh+gmaqFIxrKKZyTJ",
            "sKXgU6s5MvylYOSbCBlpBYdRWb+ZHHesiJ4lHZtQBW/dwG0=",
        ])),
    ("words-l9", 4, 300, WORDS,
        "".join([
            "KLUv/QRgHQwAYskVE6AlyQEAqdHe6ZNMnPj/f7X/aQIUF08c1OGqVZa4xVFZq852xC2xSnGt4hJWHBS3rFVeJfBeLZBjrUthJN2U",
            "HQm4AZBVFPfEQfiplH9gCJBbgUhWCTsBgJmo0RpW9tg3MEKDmCvzESAgTUkEoSoqNAbLCSJFqM6bHCedskUryIjW4Pvl42NH+f5x",
            "+UABQMRtQiqgmcvGB/G1ga7qesg0emxI3j0bW+fsG7Aqm67MtTHGO414ELEgrS3SC0rehX0uUq1e7D2RSQ2BeEZjQtw9V7s44KzH",
            "oaM6TqVkycIlMXrNsrsSaOskhFVTo3Js8F3op5ihBgdTmiBBp6ZEhQnXsRwPrsm0R0yotRZNnhSVHa5eCo1iGk0S24puKbD3L6+Y",
            "Te3N0+yF5XzxCDuJwL0rSdrUXov5PTkY44jIFMAWHvZiumfTCECR9y49AIZrARQBcdrWfIHQr1jForOFVtDUBkE0R+MtUjPlWDLE",
            "E0RFdGVAJzec+fucna+rFqM0OUoVkl8ZzQ==",
        ])),
    ("short-codes-l19-40", 14, 40, CODES,
        "".join([
            "KLUv/QRo/QIAQkgRC9A9BHCIkCLkAGS1r3EP4T7dzwCNhMAVucdynyTuq9wPuU9xn+Eexb2Qe3Jv5B7DvYX7I/cX7ivcz7gPco/k",
            "nsh9jntzCQAoBMskaBQxN+SNCwIqJYwJuz8U5QyuA6oS",
        ])),
    ("short-codes-l19-150", 4, 150, CODES,
        "".join([
            "KLUv/QRoBQcAwkgTDOBtBQAre2dKCYcDARlSLkvtXr0xu0P/yFikwu6xXVdP5GxiLfP1NDG/al+xOfm/L6R9/ZtWelUZm28vQhoh",
            "j5CHkDFihCSEvCLkiwFZqKGkvX8cYEhANbQHEGAUCNca4gmhoCLaQZozGS0GyqIdxdajYFEIrBI1MIHPj5iM/IZgNq3Yhu3E+6Xh",
            "fIqBeI7i4RBMSADmScxlBnRz4334LXBbQjACvkDGcT3y70EhRSf0blbEZgcj3L8uT8Dvi6NS8muESrIYVwAuaV6wQMmyhndDxfpp",
            "hLzq1YYBh9VBUEwf",
        ])),
]


@pytest.mark.parametrize(("name", "seed", "count", "vocab", "packed"), FRAMES)
def test_frames_from_the_zstd_tool_decompress_to_their_text(name: str, seed: int, count: int, vocab: list[str], packed: str) -> None:
    assert decompress(base64.b64decode(packed)) == _text(seed, count, vocab), name


def test_something_that_is_not_a_zstd_frame_is_refused() -> None:
    with pytest.raises(ZstdError):
        decompress(b"not a zstd frame at all")


def _direct_weight_frame(text: bytes) -> bytes:
    """A frame the zstd tool does not produce (it decodes it, for 150 bytes of a, b, c): one block whose Huffman tree is written as direct 4-bit weights.

    Symbols a, b, c get weights 2, 1, (1 left over): codes a=1, b=00, c=01. Weights are listed for symbols 0 to 98; c (99) is implied.
    """
    codes = {ord("a"): "1", ord("b"): "00", ord("c"): "01"}
    weights = [0] * 99
    weights[ord("a")], weights[ord("b")] = 2, 1
    tree = bytes([127 + 99]) + bytes(weights[i] << 4 | weights[i + 1] for i in range(0, 98, 2)) + bytes([weights[98] << 4])
    stream = int("1" + "".join(codes[ch] for ch in text), 2)
    body = tree + stream.to_bytes((stream.bit_length() + 7) // 8, "little")
    literals = (2 | len(text) << 4 | len(body) << 14).to_bytes(3, "little") + body
    block = literals + b"\x00"  # no sequences
    header = (1 | 2 << 1 | len(block) << 3).to_bytes(3, "little")
    return b"\x28\xb5\x2f\xfd" + bytes([0x20, len(text)]) + header + block


def test_huffman_tree_written_as_direct_weights() -> None:
    text = bytes(random.Random(5).choice(b"aabbc") for _ in range(150))  # long enough that the block is smaller than the text, as the zstd tool requires
    assert decompress(_direct_weight_frame(text)) == text
