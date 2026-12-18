"""A helper moved out of test_notebook.py (the small-lane tests use it)."""


def _turns(*pairs: tuple[str, str]) -> list[dict]:
    out = []
    for i, (ask, answer) in enumerate(pairs):
        out.append(
            {
                "id": f"u{i}",
                "role": "user",
                "content": ask,
                "timestamp": 1_700_000_000_000 + i * 2000,
            }
        )
        out.append(
            {
                "id": f"a{i}",
                "role": "assistant",
                "content": answer,
                "timestamp": 1_700_000_001_000 + i * 2000,
            }
        )
    return out
