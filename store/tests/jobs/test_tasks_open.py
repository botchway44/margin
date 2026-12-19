"""GET /api/tasks?open=1 (tasks_routes.py): Home reads only the tasks still open.

A task is never pruned when it is done, and only OPEN tasks count toward MAX_TASKS, so the whole list has no ceiling.
Home asked for all of it every 10 seconds; the open ones are capped, so that is what it asks for now.
"""

from chatstore import tasks_routes
from chatstore.tasks import TaskBook


def book_with_done(tmp_path, done: int = 3) -> TaskBook:
    book = TaskBook(tmp_path / "tasks.json")
    for number in range(done):
        task = book.create(f"old {number}")
        book.update(task["id"], "person", status="done")
    book.create("still todo")
    review = book.create("check me")
    book.update(review["id"], "assistant", status="review", note="look at this")
    return book


def test_no_query_answers_the_whole_list_as_before(tmp_path):
    book = book_with_done(tmp_path)

    status, body = tasks_routes.get(book, "")

    assert status == 200 and len(body["tasks"]) == 5


def test_open_leaves_out_the_done_tasks(tmp_path):
    book = book_with_done(tmp_path)

    status, body = tasks_routes.get(book, "open=1")

    assert status == 200
    assert sorted(t["title"] for t in body["tasks"]) == ["check me", "still todo"]
    assert all(t["status"] != "done" for t in body["tasks"])


def test_open_has_a_ceiling_however_many_are_done(tmp_path):
    book = book_with_done(tmp_path, done=150)

    assert len(tasks_routes.get(book, "")[1]["tasks"]) == 152
    assert len(tasks_routes.get(book, "open=1")[1]["tasks"]) == 2


def test_tasks_not_enabled_is_a_404():
    assert tasks_routes.get(None, "open=1")[0] == 404
