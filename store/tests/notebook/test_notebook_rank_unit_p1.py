from chatstore.notebook_rank import stem, tokens


def test_stem_normal():
    assert stem("apples") == "appl"
    assert stem("baking") == "bak"
    assert stem("baked") == "bak"
    assert stem("cities") == "city"
    assert stem("run") == "run"


def test_stem_edge_cases():
    # "ies" ending: "flies" -> len("flies")-len("ies")=2 < 3, so "ies" rule does NOT fire.
    # "s" rule: len("flies")-1=4 >= 3, so word = "fli" + "" = "fli". No trailing 'e'. Result: "fli".
    assert stem("flies") == "fli"
    # "ing" on short word: len("ing")-3=0 < 3, no strip
    assert stem("ing") == "ing"
    # "ed" on short word: "bed" -> len("bed")-2=1 < 3, no strip
    assert stem("bed") == "bed"
    # trailing 'e' on short word: "are" has len 3, not > 3, so no strip
    assert stem("are") == "are"
    # trailing 'e' on longer word: "nice" len 4 > 3, strip e -> "nic"
    assert stem("nice") == "nic"


def test_stem_bad_input():
    assert stem("") == ""
    assert stem("e") == "e"


def test_tokens_normal():
    # tokens() does NOT filter stop words; it stems every word found by the WORD regex
    assert tokens("The cats are running") == ["the", "cat", "are", "runn"]


def test_tokens_edge_cases():
    assert tokens("") == []
    assert tokens("!!! ??? ...") == []
    # numbers are matched by WORD pattern
    assert tokens("test 123") == ["test", "123"]
