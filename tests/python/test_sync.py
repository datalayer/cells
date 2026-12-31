# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""The rooms of ``datalayer cells server`` (``datalayer_cells.sync``).

The host is served for real (uvicorn on a thread, a free port) and joined by
``RoomPeer``, the Python peer, as a page joins it: through the door, then the
room's websocket. A server is stopped and started again over the same
directory to see what a room keeps between two lives.
"""

from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

import pytest

loro = pytest.importorskip("loro")
pytest.importorskip("loro_sync")
httpx = pytest.importorskip("httpx")

from loro_sync.client import RoomRefused  # noqa: E402

from datalayer_cells import Workbook  # noqa: E402
from datalayer_cells.live import LiveWorkbook, LoroStore  # noqa: E402
from datalayer_cells.sync import KIND, SYNC_PREFIX, USER_COLORS, local_user, room_id, workbook_of  # noqa: E402
from datalayer_cells.transport import RoomNotSeeded, RoomPeer, room_endpoint  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "tests" / "collab" / "live.loro"


def fixture_store(peer: int) -> LoroStore:
    doc = loro.LoroDoc()
    doc.peer_id = peer
    doc.import_(FIXTURE.read_bytes())
    return LoroStore(doc)


class Served:
    """``create_app`` on a thread: started, stopped (its rooms saved), started again."""

    def __init__(self, directory: Path, user: str | None = "Ada Lovelace", state: Path | None = None):
        self.directory = directory
        self.state = state
        self.user = user
        self.start()

    def start(self) -> None:
        import uvicorn

        from datalayer_cells.host import create_app

        self.app = create_app(with_ui=False, cells_dir=self.directory, state_dir=self.state, user=self.user)
        self.server = uvicorn.Server(uvicorn.Config(self.app, host="127.0.0.1", port=0, log_level="warning"))
        self.thread = threading.Thread(target=self.server.run, daemon=True)
        self.thread.start()
        deadline = time.monotonic() + 15
        while not self.server.started:
            assert time.monotonic() < deadline, "the server did not start"
            time.sleep(0.02)
        port = self.server.servers[0].sockets[0].getsockname()[1]
        self.url = f"http://127.0.0.1:{port}"
        self.http = httpx.Client(base_url=self.url)

    def stop(self) -> None:
        self.http.close()
        self.server.should_exit = True
        self.thread.join(15)

    def restart(self) -> None:
        self.stop()
        self.start()

    def make(self, slug: str, collection: str = "") -> None:
        body = {"collection": collection, "slug": slug, "workbook": Workbook.from_rows([["Month", "Units"]]).to_json()}
        assert self.http.post("/cells", json=body).status_code == 201

    def door(self, room: str) -> dict[str, str]:
        answer = self.http.get(f"{SYNC_PREFIX}/{KIND}/{room}")
        assert answer.status_code == 200, answer.text
        door = answer.json()
        # The base of the rooms, a path on the door's origin, as every door answers it.
        assert door["endpoint"] == f"{SYNC_PREFIX}/ws"
        return {**door, "endpoint": room_endpoint(door["endpoint"], str(answer.url))}

    def join(self, room: str, **options) -> RoomPeer:
        door = self.door(room)
        return RoomPeer(door["endpoint"], room, door["token"], **options)


@pytest.fixture
def served(tmp_path: Path):
    host = Served(tmp_path)
    try:
        yield host
    finally:
        host.stop()


def until(read, want, seconds: float = 10.0):
    deadline = time.monotonic() + seconds
    while read() != want and time.monotonic() < deadline:
        time.sleep(0.05)
    assert read() == want


def snapshot(directory: Path, room: str) -> Path:
    return directory / ".sync" / KIND / f"{room}.loro"


def test_a_room_id_is_its_workbooks_id_in_one_segment():
    assert room_id("budgets/q3") == "budgets~q3" and workbook_of("budgets~q3") == "budgets/q3"
    assert room_id("book") == "book" == workbook_of("book")


def test_the_local_user_is_the_configured_name_with_a_colour_of_its_own(monkeypatch):
    ada = local_user("Ada Lovelace")
    assert ada == {"id": "local:ada-lovelace", "name": "Ada Lovelace", "color": ada["color"]}
    assert ada["color"] in USER_COLORS and local_user("Ada Lovelace") == ada
    monkeypatch.setenv("DATALAYER_CELLS_USER", "Grace")
    assert local_user()["name"] == "Grace"
    monkeypatch.delenv("DATALAYER_CELLS_USER")
    import getpass

    assert local_user()["name"] == getpass.getuser()


def test_config_describes_the_rooms_and_the_door_answers_as_the_clouds_does(served: Served):
    served.make("book")
    config = served.http.get("/config").json()
    assert config["sync"] == {"door": SYNC_PREFIX, "kind": KIND, "user": local_user("Ada Lovelace")}
    door = served.door("book")
    assert door == {
        "endpoint": served.url.replace("http", "ws") + f"{SYNC_PREFIX}/ws",
        "kind": "spreadsheet",
        "token": "local-0",
        "access": "update",
    }
    missing = served.http.get(f"{SYNC_PREFIX}/{KIND}/nope")
    assert missing.status_code == 404 and "No workbook nope" in missing.json()["detail"]
    other = served.http.get(f"{SYNC_PREFIX}/deck/book")
    assert other.status_code == 404 and "only spreadsheet" in other.json()["detail"]
    # The door serves nothing of the workbooks' own address space.
    assert served.http.get("/cells/book").json()["id"] == "book"


def test_two_peers_edit_one_workbook_and_the_room_is_kept_between_two_lives(served: Served, tmp_path: Path):
    served.make("q3", "budgets")
    room = room_id("budgets/q3")
    # The server seeds nothing: a peer that brings no workbook is refused an empty room.
    with pytest.raises(RoomNotSeeded):
        served.join(room)
    a = served.join(room, store=fixture_store(41), user={"id": "u-a", "name": "A", "color": "#0969da"})
    b = served.join(room)
    wa, wb = LiveWorkbook(a.store), LiveWorkbook(b.store)
    until(lambda: wb.values("A1:B1"), [["Month", "Units"]])
    wa["C3"] = 42
    until(lambda: wb["C3"], 42)
    wb["C4"] = "back"
    until(lambda: wa["C4"], "back")
    a.select("C3")
    until(lambda: [p["user"]["name"] for p in b.peers().values()], ["A"])
    a.close()
    b.close()

    served.restart()
    assert snapshot(tmp_path, room).is_file()
    # The same life of the room: the same token, and what was written is there.
    assert served.door(room)["token"] == "local-0"
    c = served.join(room)
    assert LiveWorkbook(c.store)["C3"] == 42 and LiveWorkbook(c.store)["C4"] == "back"
    c.close()


def test_a_state_directory_leaves_the_folder_with_its_workbook_files_only(tmp_path: Path, monkeypatch):
    from datalayer_cells.storage import WorkbookStore

    folder, state = tmp_path / "cells", tmp_path / "state"
    host = Served(folder, state=state)
    try:
        host.make("q3", "budgets")
        room = room_id("budgets/q3")
        a = host.join(room, store=fixture_store(51))
        LiveWorkbook(a.store)["C3"] = 42
        a.close()
    finally:
        host.stop()
    # The folder holds the workbook, and nothing its rooms keep.
    assert sorted(each.relative_to(folder).as_posix() for each in folder.rglob("*")) == ["budgets", "budgets/q3.cells"]
    assert snapshot(state, room).is_file()
    # The environment names it to every command.
    assert WorkbookStore(folder).state_directory == folder
    monkeypatch.setenv("DATALAYER_CELLS_STATE_DIR", str(state))
    assert WorkbookStore(folder).state_directory == state


def test_a_wrong_token_and_no_token_are_refused(served: Served):
    served.make("book")
    endpoint = served.door("book")["endpoint"]
    with pytest.raises(RoomRefused) as refused:
        RoomPeer(endpoint, "book", "local-7", store=fixture_store(42))
    assert refused.value.code == 4003
    with pytest.raises(RoomRefused) as no_token:
        RoomPeer(endpoint, "book", store=fixture_store(43))
    assert no_token.value.code == 4001


def test_a_file_changed_behind_its_room_starts_the_room_again(served: Served, tmp_path: Path):
    served.make("book")
    first = served.door("book")
    a = RoomPeer(first["endpoint"], "book", first["token"], store=fixture_store(44))
    LiveWorkbook(a.store)["C3"] = 1
    a.close()
    served.stop()
    assert snapshot(tmp_path, "book").is_file()
    # The CLI, an editor, an agent: anything but the interface's save.
    path = tmp_path / "book.cells"
    path.write_text(json.dumps(Workbook.from_rows([["changed"]]).to_json()), encoding="utf-8")
    later = time.time() + 5
    os.utime(path, (later, later))
    served.start()

    second = served.door("book")
    assert second["token"] == "local-1"
    assert not snapshot(tmp_path, "book").exists()
    # A page that held the earlier room does not merge it into the new one.
    with pytest.raises(RoomRefused):
        RoomPeer(second["endpoint"], "book", first["token"], store=fixture_store(45))
    # The new room is empty until a page seeds it from the file.
    with pytest.raises(RoomNotSeeded):
        RoomPeer(second["endpoint"], "book", second["token"])


def test_the_interfaces_save_keeps_the_room(served: Served, tmp_path: Path):
    served.make("book")
    a = served.join("book", store=fixture_store(46))
    LiveWorkbook(a.store)["C3"] = 7
    a.close()
    served.stop()
    served.start()
    # The page saves the workbook after the room was last kept: the file is newer, and it is the room's.
    body = {"slug": "book", "workbook": Workbook.from_rows([["Month", "Units"]]).to_json()}
    assert served.http.put("/cells/book", json=body).status_code == 200
    path = tmp_path / "book.cells"
    assert path.stat().st_mtime_ns >= snapshot(tmp_path, "book").stat().st_mtime_ns
    served.restart()
    assert served.door("book")["token"] == "local-0"
    b = served.join("book")
    assert LiveWorkbook(b.store)["C3"] == 7
    b.close()


def test_a_file_that_cannot_be_written_is_a_view_only_room(served: Served, tmp_path: Path):
    if os.geteuid() == 0:
        pytest.skip("root writes any file")
    served.make("book")
    a = served.join("book", store=fixture_store(47))
    path = tmp_path / "book.cells"
    path.chmod(0o444)
    try:
        assert served.door("book")["access"] == "view"
        b = served.join("book")
        assert b.read_only
        with pytest.raises(PermissionError):
            LiveWorkbook(b.store)["A9"] = 1
        b.close()
    finally:
        path.chmod(0o644)
        a.close()


def test_a_deleted_workbook_has_no_room_left(served: Served, tmp_path: Path):
    served.make("book")
    first = served.door("book")
    a = RoomPeer(first["endpoint"], "book", first["token"], store=fixture_store(48))
    assert served.http.delete("/cells/book").status_code == 204
    assert served.http.get(f"{SYNC_PREFIX}/{KIND}/book").status_code == 404
    assert not snapshot(tmp_path, "book").exists()
    a.close()
    # A workbook made where it was is another room: the earlier pages do not come back into it.
    served.make("book")
    second = served.door("book")
    assert second["token"] != first["token"]
    with pytest.raises(RoomRefused):
        RoomPeer(second["endpoint"], "book", first["token"], store=fixture_store(49))


def test_a_doors_endpoint_is_an_address_or_a_path_on_the_doors_origin():
    door = "https://example.org/api/spacer/v1/sync/spreadsheet/abc"
    assert room_endpoint("/api/spacer/v1/sync/ws", door) == "wss://example.org/api/spacer/v1/sync/ws"
    assert room_endpoint("/sync/ws", "http://127.0.0.1:8798/sync/spreadsheet/abc") == "ws://127.0.0.1:8798/sync/ws"
    assert room_endpoint("wss://rooms.example.org/sync/ws/", door) == "wss://rooms.example.org/sync/ws"
    with pytest.raises(ValueError):
        room_endpoint("ftp://example.org/ws", door)
