import pytest
from chatstore.pager import BadCursor, clamp_limit


class TestBadCursor:
    def test_is_value_error(self):
        err = BadCursor("bad")
        assert isinstance(err, ValueError)
        assert str(err) == "bad"

    def test_raise_and_catch(self):
        with pytest.raises(BadCursor, match="not valid"):
            raise BadCursor("not valid")


class TestClampLimit:
    def test_normal_values(self):
        assert clamp_limit(10) == 10
        assert clamp_limit("25") == 25
        assert clamp_limit(None) == 50
        assert clamp_limit("") == 50

    def test_edge_cases(self):
        assert clamp_limit(1) == 1
        assert clamp_limit(999) == 200
        assert clamp_limit(300, default=10, maximum=100) == 100

    def test_bad_input(self):
        with pytest.raises(ValueError, match="whole number"):
            clamp_limit("abc")
        with pytest.raises(ValueError, match="at least 1"):
            clamp_limit(0)
        with pytest.raises(ValueError, match="at least 1"):
            clamp_limit(-5)
