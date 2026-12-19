from chatstore.textunits import utf16_len


def test_empty_string():
    assert utf16_len("") == 0


def test_ascii_string():
    assert utf16_len("hello") == 5


def test_single_bmp_character():
    assert utf16_len("é") == 1


def test_single_astral_emoji():
    # 😀 is U+1F600, outside BMP, takes 2 UTF-16 code units
    assert utf16_len("😀") == 2


def test_mixed_ascii_and_emoji():
    # "hi😀" = 2 ASCII + 1 astral = 2 + 2 = 4
    assert utf16_len("hi😀") == 4


def test_multiple_astral_characters():
    # Three emoji, each 2 UTF-16 units
    assert utf16_len("😀😁😂") == 6


def test_bmp_supplementary_plane_boundary():
    # U+FFFF is BMP (1 unit), U+10000 is first supplementary (2 units)
    assert utf16_len("\uffff") == 1
    assert utf16_len("\U00010000") == 2


def test_newline_and_special_ascii():
    assert utf16_len("\n\t\r") == 3


def test_cjk_characters():
    # CJK Unified Ideographs are BMP, 1 UTF-16 unit each
    assert utf16_len("你好世界") == 4


def test_surrogate_pair_in_string():
    # A string containing a character that requires a surrogate pair
    # U+1D11E MUSICAL SYMBOL G CLEF
    assert utf16_len("\U0001d11e") == 2


def test_long_ascii_string():
    text = "a" * 1000
    assert utf16_len(text) == 1000


def test_only_emoji():
    # Five different emoji, each 2 units
    assert utf16_len("🎉🎊🎈🎁🎀") == 10


def test_mixed_bmp_and_astral():
    # "Aé😀" = 1 + 1 + 2 = 4
    assert utf16_len("Aé😀") == 4
