"""Paging helpers for walking a long chat branch (board C-106).

Pure, standard-library-only utilities for fetching pages of message ids
from a single branch path, oldest first.
"""

_MAX_LIMIT: int = 500


def page_before(
    ids: list[str], before: str | None, limit: int
) -> tuple[list[str], bool, str | None]:
    """Return one page of message ids from a branch path.

    ``ids`` holds the message ids of ONE branch path, oldest first.

    The page is the newest ``limit`` ids that come strictly before the id
    ``before`` (when ``before`` is ``None``: the newest ``limit`` ids
    overall), kept oldest first.

    Returns:
        A tuple ``(page, more, next_before)`` where:

        - ``page``: the page of ids, oldest first.
        - ``more``: ``True`` when older ids exist beyond the page.
        - ``next_before``: the first (oldest) id of the page, to pass as
          ``before`` on the next call, or ``None`` when the page is empty.

    Raises:
        ValueError: if ``limit`` is not in 1..500.
        KeyError: if ``before`` is not ``None`` and not present in ``ids``.
    """
    if not 1 <= limit <= _MAX_LIMIT:
        raise ValueError("bad limit")
    if before is not None and before not in ids:
        raise KeyError(before)
    cutoff: int = len(ids) if before is None else ids.index(before)
    start: int = max(0, cutoff - limit)
    page: list[str] = ids[start:cutoff]
    more: bool = start > 0
    next_before: str | None = page[0] if page else None
    return (page, more, next_before)
