"""Finding a container engine: the usual folders (not only PATH), the engine the person already runs, and what
happens when there is none. Fake `docker` scripts stand in for the real engines."""
from pathlib import Path

from chatstore.runtime_find import FINDER_PATH, Engine, find_engines, known_clients, pick
from runtime_fakes import fake_docker


def test_a_docker_that_is_only_in_a_usual_folder_is_found_with_the_minimal_finder_path(tmp_path: Path):
    home = tmp_path / "home"
    fake_docker(home / ".orbstack" / "bin")
    found = find_engines(home, path=FINDER_PATH, known=known_clients(home, system=False))
    assert [e.name for e in found] == ["OrbStack"]
    assert found[0].running and found[0].docker.endswith(".orbstack/bin/docker")


def test_nothing_found_when_there_is_no_docker_anywhere(tmp_path: Path):
    assert find_engines(tmp_path / "home", path=FINDER_PATH, known=known_clients(tmp_path / "home", system=False)) == []


def test_the_docker_on_path_comes_first_and_is_not_listed_twice(tmp_path: Path):
    home = tmp_path / "home"
    fake_docker(home / ".orbstack" / "bin")
    bindir = tmp_path / "bin"
    fake_docker(bindir)
    (bindir / "docker").unlink()
    (bindir / "docker").symlink_to(home / ".orbstack" / "bin" / "docker")  # the same program under two names
    found = find_engines(home, path=str(bindir), known=known_clients(home, system=False))
    assert len(found) == 1


def test_an_installed_but_stopped_engine_is_found_and_marked_not_running(tmp_path: Path):
    home = tmp_path / "home"
    fake_docker(home / ".rd" / "bin", up=False)
    (found,) = find_engines(home, path=FINDER_PATH, known=known_clients(home, system=False))
    assert found.name == "Rancher Desktop" and found.running is False


def test_an_engine_that_only_answers_on_its_own_socket_is_reached_through_it(tmp_path: Path):
    """Colima: the client's default context is not set to it, but its socket is in the usual place."""
    home = tmp_path / "home"
    sock = home / ".colima" / "default" / "docker.sock"
    sock.parent.mkdir(parents=True)
    sock.touch()
    bindir = tmp_path / "bin"
    fake_docker(bindir, only_host=f"unix://{sock}")
    (found,) = find_engines(home, path=str(bindir), known=known_clients(home, system=False))
    assert found.running and found.host == f"unix://{sock}" and found.name == "Colima"
    assert found.env()["DOCKER_HOST"] == f"unix://{sock}"


def test_pick_prefers_a_running_engine_over_a_stopped_one_and_keeps_path_order(tmp_path: Path):
    a = Engine("Docker", "/x/docker", None, running=False)
    b = Engine("OrbStack", "/y/docker", None, running=True)
    c = Engine("Docker Desktop", "/z/docker", None, running=True)
    assert pick([a, b, c]) is b
    assert pick([a]) is None  # a stopped engine cannot be used
    assert pick([]) is None


def test_a_docker_on_path_that_is_a_link_into_an_app_is_named_after_the_app(tmp_path: Path):
    app = tmp_path / "OrbStack.app" / "xbin"
    fake_docker(app)
    bindir = tmp_path / "bin"
    bindir.mkdir()
    (bindir / "docker").symlink_to(app / "docker")
    (found,) = find_engines(tmp_path / "home", path=str(bindir), known=[], sockets=[])
    assert found.name == "OrbStack"
