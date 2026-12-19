"""The Needs-you list: is_open truth table, check_handle sentences, and trim keeping open urgent items."""

from chatstore.needs_you import KEEP_OPEN_MAX, MAX_LATER_SECONDS, check_handle, is_open, trim

NOW = 1000.0


def make(title: str = "t", urgent: object = True, **extra: object) -> dict:
    return {"title": title, "urgent": urgent, **extra}


def test_open_urgent_unhandled() -> None:
    assert is_open(make(), NOW) is True


def test_not_urgent_closed() -> None:
    assert is_open(make(urgent=False), NOW) is False


def test_urgent_one_not_true_closed() -> None:
    assert is_open(make(urgent=1), NOW) is False


def test_handled_done_closed() -> None:
    assert is_open(make(handled="done"), NOW) is False


def test_handled_opened_closed() -> None:
    assert is_open(make(handled="opened"), NOW) is False


def test_later_until_future_closed() -> None:
    assert is_open(make(laterUntil=NOW + 3600), NOW) is False


def test_later_until_past_open() -> None:
    assert is_open(make(laterUntil=NOW - 1), NOW) is True


def test_later_until_equal_to_now_open() -> None:
    assert is_open(make(laterUntil=NOW), NOW) is True


def test_later_until_bool_or_text_ignored() -> None:
    assert is_open(make(laterUntil=True), NOW) is True
    assert is_open(make(laterUntil="x"), NOW) is True


def test_skip_prefix_titles_closed() -> None:
    assert is_open(make(title="Needs your input: Reply"), NOW) is False
    assert is_open(make(title="Ready for your review: Draft"), NOW) is False


def test_check_handle_valid_done() -> None:
    assert check_handle("done", None, NOW) is None


def test_check_handle_bad_how() -> None:
    assert check_handle("snooze", None, NOW) == "That is not something you can do to an update."


def test_check_handle_later_without_until() -> None:
    assert check_handle("later", None, NOW) == "Later needs a time in the next 7 days."


def test_check_handle_later_past_or_far_until() -> None:
    assert check_handle("later", NOW - 1, NOW) == "Later needs a time in the next 7 days."
    assert check_handle("later", NOW + MAX_LATER_SECONDS + 1, NOW) == "Later needs a time in the next 7 days."


def test_check_handle_later_ok_and_done_with_until() -> None:
    assert check_handle("later", NOW + 3600, NOW) is None
    assert check_handle("done", NOW + 3600, NOW) == "Only Later takes a time."


def test_trim_keeps_open_urgent_and_order() -> None:
    items = [make(title=f"t{i}") for i in range(200)] + [make(title=f"open{i}") for i in range(5)]
    kept = trim(items, 200, NOW)
    assert len(kept) == 200
    assert all(is_open(item, NOW) for item in kept[:5])
    assert kept == items[:200]


def test_check_handle_later_not_a_number_or_infinite() -> None:
    assert check_handle("later", float("nan"), NOW) == "Later needs a time in the next 7 days."
    assert check_handle("later", float("inf"), NOW) == "Later needs a time in the next 7 days."


def test_trim_protects_urgent_item_waiting_on_later() -> None:
    items = [make(title=f"t{i}", urgent=False) for i in range(200)] + [make(title="later", laterUntil=NOW + 3600)]
    kept = trim(items, 200, NOW)
    assert items[-1] in kept and len(kept) == 200


def test_trim_over_keep_open_max() -> None:
    items = [make(title=f"open{i}") for i in range(60)]
    kept = trim(items, 10, NOW)
    assert len(kept) == KEEP_OPEN_MAX
    assert kept == items[:KEEP_OPEN_MAX]


def test_trim_drops_non_open_oldest_first() -> None:
    items = [make(title=f"t{i}", urgent=False) for i in range(10)] + [make(title="open")]
    kept = trim(items, 5, NOW)
    assert kept == items[:4] + [items[-1]]  # original order; the open one is kept, the oldest others go
