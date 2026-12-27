# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""The two transports of the live workbook (§3.13, C11-09), both carrying the same Loro updates.

- ``RoomPeer``: a spreadsheet room of loro-sync joined as a second peer beside
  the page, over ``loro_sync.client.RoomClient`` (binary frames, catch-up by
  version vector, presence). For a server kernel that can reach the room. The
  client runs on a thread, so the kernel's own thread reads and writes the
  document as it likes.
- ``CommTransport``: the ``datalayer.cells`` Jupyter comm the page opens on the
  kernel it runs code on: the page sends the snapshot, then every update; the
  kernel sends its own back. With loro-py (``LoroStore``) the messages carry Loro
  bytes, base64; without it (the browser's Pyodide) the page sends ``CellsWorkbook``
  JSON and takes the kernel's writes back (``JsonStore``).
"""

from __future__ import annotations

import base64
import threading
from urllib.parse import urljoin, urlsplit, urlunsplit
from typing import Any, Callable

from .live import JsonStore, LiveWorkbook, LoroStore, Store
from .workbook import parse_zone

try:  # pragma: no cover - depends on the environment
    import loro as _loro
except ImportError:  # pragma: no cover
    _loro = None

#: The comm target the page opens on the kernel.
COMM_TARGET = "datalayer.cells"


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _unb64(text: str) -> bytes:
    return base64.b64decode(text)


def room_endpoint(endpoint: str, door: str) -> str:
    """The rooms' websocket base a door answered, as an address.

    A door says either an absolute ``ws(s)://`` address or a path on its own
    origin (``/api/spacer/v1/sync/ws``): the path is resolved against the
    door's address, ``http`` becoming ``ws`` and ``https`` ``wss``.
    """
    parts = urlsplit(urljoin(door, endpoint))
    scheme = {"http": "ws", "https": "wss"}.get(parts.scheme, parts.scheme)
    if scheme not in ("ws", "wss"):
        raise ValueError(f"The door's endpoint is not a websocket address: {endpoint}")
    return urlunsplit((scheme, parts.netloc, parts.path.rstrip("/"), "", ""))


class RoomNotSeeded(RuntimeError):
    """The room holds no workbook yet: the page that opens the workbook seeds it."""


class RoomPeer:
    """A peer of a spreadsheet room, for code that is not asyncio (a kernel, a script).

    The room is loro-sync's (``loro_sync.client.RoomClient``: one websocket of
    binary frames, catch-up by version vector, reconnection, presence); this
    class only runs it on a thread with its own event loop, so the caller's
    thread reads and writes the document as it likes.

    Args:
        url: the rooms' base URL; the room is at ``<url>/spreadsheet/<room_id>``.
        room_id: the room's id.
        token: sent as ``?token=``.
        user: who this peer is in the presence: ``{"id", "name", "color", "avatarUrl"?}``.
        store: a ``LoroStore`` to sync instead of an empty one; one that holds a
            workbook seeds a room nobody seeded yet.
        timeout: seconds to wait for the first sync.

    Raises ``RoomNotSeeded`` when the room holds no workbook and ``store``
    brings none, and what ``RoomClient.connect`` raises (``RoomRefused``,
    ``KindMismatchError``, ``TimeoutError``).
    """

    KIND = "spreadsheet"

    def __init__(
        self,
        url: str,
        room_id: str,
        token: str | None = None,
        *,
        user: dict[str, Any] | None = None,
        store: LoroStore | None = None,
        timeout: float = 10.0,
    ):
        if _loro is None:
            raise ImportError("Joining a room needs loro-py: pip install loro-sync")
        try:
            from loro_sync.client import RoomClient
        except ImportError as error:
            raise ImportError("Joining a room needs loro-sync: pip install loro-sync") from error
        import asyncio

        self.store = store or LoroStore()
        self.client = RoomClient(url, self.KIND, room_id, token=token, doc=self.store.doc, user=user)
        # A view-only room refuses this peer's writes: the store says so rather than write them here alone.
        self.store.read_only = lambda: self.client.read_only
        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._loop.run_forever, name="datalayer-cells-room", daemon=True)
        self._thread.start()
        try:
            asyncio.run_coroutine_threadsafe(self.client.connect(timeout), self._loop).result(timeout + 5)
            self._seed()
        except BaseException:
            self.close()
            raise

    def _seed(self) -> None:
        """Say the room is a spreadsheet when this peer brought its workbook; refuse an empty room."""
        if self.client.seeded:
            return
        if not self.store.has_sheets():
            raise RoomNotSeeded(
                f"The room {self.client.room_id} holds no workbook yet: open it in the page, which seeds it, then join."
            )
        if not self.client.read_only:
            self.client.write_meta()
            self.client.commit("sync-meta")

    # -- the API

    @property
    def read_only(self) -> bool:
        """Whether the room only lets this peer view."""
        return self.client.read_only

    def peers(self) -> dict[str, dict[str, Any]]:
        """The presence of the other peers, by peer id: ``{"user", "kind", "selection", "focused", "at"}``."""
        return self.client.peers()

    def select(self, ref: str, sheet: str | None = None) -> None:
        """Show this peer on a cell or a range (``B2``, ``A1:C4``): the pages draw it in the user's colour."""
        top, left, bottom, right = parse_zone(ref)
        target = sheet or self.store.sheet_ids()[0]
        rows = self.store._order(target, "rows")
        cols = self.store._order(target, "cols")
        self.client.set_presence(
            {
                "sheet": target,
                "zones": [[rows.id_at(top), cols.id_at(left), rows.id_at(bottom), cols.id_at(right)]],
                "active": [rows.id_at(top), cols.id_at(left)],
            }
        )

    def flush(self, timeout: float = 5.0) -> None:
        """Block until what was written here was handed to the socket."""
        import asyncio

        asyncio.run_coroutine_threadsafe(self.client.flush(timeout), self._loop).result(timeout + 1)

    def close(self) -> None:
        """Leave the room: the presence withdrawn, what was written sent, the socket closed."""
        import asyncio

        if self._loop.is_closed():
            return
        try:
            asyncio.run_coroutine_threadsafe(self.client.close(), self._loop).result(5)
        finally:
            self._loop.call_soon_threadsafe(self._loop.stop)
            self._thread.join(timeout=5)
            self._loop.close()


class CommTransport:
    """The kernel's side of the ``datalayer.cells`` comm: a store fed by the page, its writes sent back."""

    def __init__(self, comm: Any, open_data: dict[str, Any] | None = None):
        self.comm = comm
        self.store: Store
        mode = (open_data or {}).get("mode", "loro" if _loro is not None else "json")
        if mode == "loro" and _loro is not None:
            store = LoroStore()
            self.store = store
            self._sub = store.on_local_update(lambda update: self._send({"type": "update", "data": _b64(update)}))
        else:
            json_store = JsonStore()
            json_store.send = self._send
            self.store = json_store
        self.workbook = LiveWorkbook(self.store)
        comm.on_msg(self._on_msg)
        self._send({"type": "ready", "mode": "loro" if isinstance(self.store, LoroStore) else "json"})

    def _send(self, data: dict[str, Any]) -> None:
        self.comm.send(data)

    def _on_msg(self, msg: dict[str, Any]) -> None:
        data = msg.get("content", {}).get("data", {})
        kind = data.get("type")
        if isinstance(self.store, LoroStore):
            if kind in ("snapshot", "update") and isinstance(data.get("data"), str):
                self.store.apply(_unb64(data["data"]))
        elif kind in ("snapshot", "workbook") and isinstance(data.get("workbook"), dict):
            self.store.replace(data["workbook"])
        if kind == "undo-writes":
            self.workbook.undo_writes(data.get("origin"))


class FakeComm:
    """A comm for tests: what the kernel sends lands in ``sent``; ``deliver`` plays the page's messages."""

    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []
        self._handler: Callable[[dict[str, Any]], None] | None = None

    def on_msg(self, handler: Callable[[dict[str, Any]], None]) -> None:
        self._handler = handler

    def send(self, data: dict[str, Any]) -> None:
        self.sent.append(data)

    def deliver(self, data: dict[str, Any]) -> None:
        if self._handler is not None:
            self._handler({"content": {"data": data}})


_current: dict[str, Any] = {"transport": None}


def _on_comm_open(comm: Any, open_msg: dict[str, Any]) -> None:
    data = open_msg.get("content", {}).get("data", {})
    _current["transport"] = CommTransport(comm, data if isinstance(data, dict) else {})


def register_comm_target(comm_manager: Any | None = None) -> bool:
    """Register the ``datalayer.cells`` comm target on the kernel (the package's import does it); ``False`` outside a kernel."""
    if comm_manager is None:
        try:
            from IPython import get_ipython

            ip = get_ipython()
            comm_manager = getattr(getattr(ip, "kernel", None), "comm_manager", None)
        except ImportError:
            comm_manager = None
    if comm_manager is None:
        return False
    comm_manager.register_target(COMM_TARGET, _on_comm_open)
    return True


def current() -> CommTransport | None:
    """The comm the page opened, once it did."""
    return _current["transport"]


__all__ = ["COMM_TARGET", "CommTransport", "FakeComm", "RoomNotSeeded", "RoomPeer", "current", "register_comm_target", "room_endpoint"]
