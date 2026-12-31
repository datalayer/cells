# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""The rooms of ``datalayer cells server``: workbooks edited by several pages at once.

Each workbook has one room of loro-sync (``loro_sync.rooms.RoomServer``), of
kind ``spreadsheet``, which the pages showing it join over one websocket:

- ``GET /api/cells/v1/sync/spreadsheet/{room}`` is the room's *door*: it
  answers ``{"endpoint", "kind", "token", "access"}``, the same shape as
  Datalayer's cloud door, so the interface joins a local room and a cloud
  one the same way;
- ``/api/cells/v1/sync/ws/spreadsheet/{room}?token=`` is the room.

A room's id is its workbook's id with ``/`` written ``~`` (``budgets~q3``).

What a local room is, and is not:

- The server does not fill a room: the first page to join seeds it with the
  workbook it read from the file; the pages that join later take the room's
  content. The interface keeps saving the ``.cells`` file through the API, as
  before: the file is what every other ``datalayer cells`` command reads.
- A room is kept between two lives of the server, in
  ``<state dir>/.sync/spreadsheet/<room>.loro`` (the cells directory unless a state directory is named), so an edit that reached the
  room and not the file (a page closed in the moment before its save) is not
  lost. A workbook file changed by anything but the interface's save (the
  CLI, an editor, an agent) while its room is not in memory wins over that
  kept room: the room starts again from the file, and a page still holding
  the earlier room is refused when it comes back (it reloads).
- There are no accounts here. Whoever can reach the server's port can open
  and edit every workbook; the token only says which life of the room a page
  joined. The name and colour pages show for each other are the ones this
  server was started with (the operating system's user, or
  ``$DATALAYER_CELLS_USER``), or the one a page claims; nothing checks them.
"""

from __future__ import annotations

import getpass
import hashlib
import json
import logging
import os
import re
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket

from .storage import InvalidWorkbookId, WorkbookNotFound, WorkbookStore

logger = logging.getLogger(__name__)

#: Where the door and the rooms are served.
SYNC_PREFIX = "/api/cells/v1/sync"

#: The one kind of room served here.
KIND = "spreadsheet"

#: The rooms' directory, inside the workbooks'.
SYNC_DIRECTORY = ".sync"

#: The colours a local user gets one of, by name: readable on light and dark grids.
USER_COLORS = (
    "#0969da",
    "#1a7f37",
    "#9a6700",
    "#bc4c00",
    "#cf222e",
    "#bf3989",
    "#8250df",
    "#1b7c83",
)


def room_id(identifier: str) -> str:
    """A workbook's id as its room's: one path segment (``budgets/q3`` → ``budgets~q3``)."""
    return identifier.strip("/").replace("/", "~")


def workbook_of(room: str) -> str:
    """A room's id as its workbook's."""
    return room.replace("~", "/")


def local_user(name: str | None = None) -> dict[str, str]:
    """Who the pages of this server are for each other: a configured name, else the operating system's user.

    The colour is the name's, the same at every start.
    """
    chosen = (name or os.environ.get("DATALAYER_CELLS_USER") or "").strip()
    if not chosen:
        try:
            chosen = getpass.getuser()
        except (KeyError, OSError):  # no user database entry (a container): still a name
            chosen = "local"
    digest = hashlib.sha256(chosen.encode("utf-8")).digest()
    slug = re.sub(r"[^a-z0-9]+", "-", chosen.lower()).strip("-") or "local"
    return {"id": f"local:{slug}", "name": chosen, "color": USER_COLORS[digest[0] % len(USER_COLORS)]}


def _room_store(root: Path, workbooks: WorkbookStore):
    from loro_sync.rooms import LocalDirectoryStore

    class WorkbookRoomStore(LocalDirectoryStore):
        """The rooms' files, and for each room which life it is in (``<room>.state.json``).

        ``epoch`` counts the times the room started again from its file;
        ``saved`` is the file's modification time as the interface's last save
        left it, so a file changed by anything else is told apart.
        """

        def _state_path(self, room: str) -> Path:
            return self._path(KIND, room, ".state.json")

        def state(self, room: str) -> dict[str, Any]:
            try:
                data = json.loads(self._state_path(room).read_text(encoding="utf-8"))
            except (FileNotFoundError, ValueError):
                return {"epoch": 0, "saved": None}
            return {"epoch": int(data.get("epoch", 0)), "saved": data.get("saved")}

        def _write_state(self, room: str, state: dict[str, Any]) -> None:
            self._write(self._state_path(room), json.dumps(state).encode("utf-8"))

        def token(self, room: str) -> str:
            """What a page joins this life of the room with."""
            return f"local-{self.state(room)['epoch']}"

        def saved(self, identifier: str, path: Path) -> None:
            """The interface saved the workbook: its file is as the room has it."""
            room = room_id(identifier)
            self._write_state(room, {**self.state(room), "saved": path.stat().st_mtime_ns})

        def restart(self, room: str) -> None:
            """Forget what is kept of a room: its next life starts from the file, under a new token.

            A room nothing was kept of (a workbook just made) has no earlier life to tell apart.
            """
            snapshot = self._path(KIND, room, ".loro")
            if not snapshot.exists() and not self._state_path(room).exists():
                return
            snapshot.unlink(missing_ok=True)
            self._write_state(room, {"epoch": self.state(room)["epoch"] + 1, "saved": None})

        def refresh(self, room: str) -> None:
            """Start the room again when its file changed behind it, by anything but the interface's save."""
            snapshot = self._path(KIND, room, ".loro")
            try:
                kept = snapshot.stat().st_mtime_ns
                changed = workbooks.path(workbook_of(room)).stat().st_mtime_ns
            except (FileNotFoundError, WorkbookNotFound, InvalidWorkbookId):
                return
            if changed != self.state(room)["saved"] and changed > kept:
                logger.info("The workbook of room %s changed on disk: the room starts again from it", room)
                self.restart(room)

        async def load_snapshot(self, kind: str, room: str):
            import asyncio

            if kind == KIND:
                await asyncio.to_thread(self.refresh, room)
            return await super().load_snapshot(kind, room)

    return WorkbookRoomStore(root)


def include_sync_routes(app: FastAPI, workbooks: WorkbookStore, *, user: str | None = None) -> dict[str, Any]:
    """Serve the workbooks' rooms and their door on ``app``; returns what ``/config`` says of them."""
    from loro_sync.protocol import ACCESS_UPDATE, ACCESS_VIEW
    from loro_sync.rooms import AdmissionRequest, RoomServer, starlette_endpoint

    store = _room_store(workbooks.state_directory / SYNC_DIRECTORY, workbooks)

    def access_of(room: str) -> str | None:
        """What may be done to a room's workbook, or ``None`` when there is none."""
        try:
            path = workbooks.path(workbook_of(room))
        except (WorkbookNotFound, InvalidWorkbookId):
            return None
        return ACCESS_UPDATE if os.access(path, os.W_OK) else ACCESS_VIEW

    async def admit(request: AdmissionRequest) -> str | None:
        if request.kind != KIND or request.token != store.token(request.room_id):
            return None
        return access_of(request.room_id)

    server = RoomServer(store, admit=admit, require_token=True)
    app.state.cells_sync = server

    def live(room: str) -> bool:
        return server.get_room(KIND, room) is not None

    def drop(room: str) -> None:
        """Close a room for good, from a request's worker thread: its workbook was replaced or deleted."""
        was_live = live(room)
        if was_live:
            from functools import partial

            import anyio

            anyio.from_thread.run(partial(server.evict, KIND, room, save=False, reason="workbook replaced"))
        store.restart(room)
        if was_live and store.state(room)["epoch"] == 0:
            # Never saved, but pages were in it: they must not come back into the next one.
            store._write_state(room, {"epoch": 1, "saved": None})

    def written(identifier: str, path: Path, created: bool) -> None:
        # A workbook made where another was: not the room of the one before.
        if created:
            drop(room_id(identifier))
        else:
            store.saved(identifier, path)

    workbooks.on_written.append(written)
    workbooks.on_removed.append(lambda identifier: drop(room_id(identifier)))

    @app.get(f"{SYNC_PREFIX}/{{kind}}/{{room}}", tags=["cells"])
    def door(kind: str, room: str) -> dict[str, str]:
        """Where a workbook's room is, and what joins it: asked once when a page opens the workbook."""
        if kind != KIND:
            raise HTTPException(status_code=404, detail=f"No rooms of kind {kind} here: only {KIND}.")
        access = access_of(room)
        if access is None:
            raise HTTPException(status_code=404, detail=f"No workbook {workbook_of(room)}")
        if not live(room):
            store.refresh(room)
        # The rooms' base, up to and excluding `/{kind}/{id}`, as a path on this origin:
        # the client resolves it against the door's address (http is ws, https is wss).
        return {"endpoint": f"{SYNC_PREFIX}/ws", "kind": KIND, "token": store.token(room), "access": access}

    @app.websocket(f"{SYNC_PREFIX}/ws/{{kind}}/{{room}}")
    async def room_socket(websocket: WebSocket, kind: str, room: str) -> None:
        await starlette_endpoint(server, websocket, kind, room, websocket.query_params.get("token") or None)

    async def save_rooms() -> None:
        await server.shutdown()

    app.router.on_shutdown.append(save_rooms)
    return {"door": SYNC_PREFIX, "kind": KIND, "user": local_user(user)}


__all__ = [
    "KIND",
    "SYNC_PREFIX",
    "include_sync_routes",
    "local_user",
    "room_id",
    "workbook_of",
]
