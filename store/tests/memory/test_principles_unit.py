from chatstore.principles import BODY, CHAT_PRINCIPLES, JOB_PRINCIPLES


def test_body_is_nonempty_string():
    assert isinstance(BODY, str)
    assert len(BODY) > 0


def test_body_mentions_whole_not_only_part():
    assert "whole" in BODY
    assert "not only the part" in BODY


def test_body_mentions_notice_related_items():
    assert "related items" in BODY
    assert "what else the request touches" in BODY


def test_body_mentions_do_part_first():
    assert "Do the part you were asked first" in BODY


def test_chat_principles_starts_with_body():
    assert CHAT_PRINCIPLES.startswith(BODY)


def test_job_principles_starts_with_body():
    assert JOB_PRINCIPLES.startswith(BODY)


def test_chat_principles_mentions_ask_before_deletes():
    assert "ask before anything that deletes" in CHAT_PRINCIPLES


def test_chat_principles_mentions_sends_spends():
    assert "sends" in CHAT_PRINCIPLES
    assert "spends" in CHAT_PRINCIPLES


def test_job_principles_mentions_hand_over():
    assert "hand_over" in JOB_PRINCIPLES


def test_job_principles_mentions_review():
    assert 'needs="review"' in JOB_PRINCIPLES


def test_chat_and_job_differ_after_body():
    chat_tail = CHAT_PRINCIPLES[len(BODY):]
    job_tail = JOB_PRINCIPLES[len(BODY):]
    assert chat_tail != job_tail


def test_chat_principles_is_longer_than_body():
    assert len(CHAT_PRINCIPLES) > len(BODY)


def test_job_principles_is_longer_than_body():
    assert len(JOB_PRINCIPLES) > len(BODY)


def test_body_ends_with_space():
    assert BODY.endswith(" ")
