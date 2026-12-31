# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""``datalayer cells server``: the workbooks API, their rooms and the Cells interface, one origin.

The interface is the Vite app in ``app/``, built by ``make build-app`` into
``app/dist`` (or carried by a wheel under ``share/datalayer/reactor/apps/cells``).
The host is a Reactor host, as ``datalayer_decks``' is, registering nothing
but the workbooks API.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Mapping

from fastapi import FastAPI
from reactor import PluginPlatform, create_reactor_host, find_ui, mount_reactor_ui
from reactor.sandbox import LocalCodeSandbox, include_code_sandbox_routes

from .api import build_cells_router
from .mcp import include_mcp_server
from .storage import WorkbookStore
from .sync import include_sync_routes

#: This application's UI directory, under ``share/datalayer/reactor/apps``.
APP_NAME = "cells"


def ui_directory() -> Path | None:
    """The built interface: from the wheel, else the checkout's ``app/dist``."""
    from_wheel = find_ui(__file__, APP_NAME)
    if from_wheel is not None:
        return from_wheel
    checkout = Path(__file__).resolve().parents[1] / "app" / "dist"
    return checkout if (checkout / "index.html").is_file() else None


def create_app(
    *,
    with_ui: bool = True,
    cells_dir: str | os.PathLike[str] | None = None,
    opened: Mapping[str, Path] | None = None,
    state_dir: str | os.PathLike[str] | None = None,
    ai_inference_url: str | None = None,
    sandbox: LocalCodeSandbox | None = None,
    files_root: str | os.PathLike[str] | None = None,
    user: str | None = None,
) -> FastAPI:
    """The API under ``/cells``, ``/config`` for the interface, the UI at ``/``.

    A product host, as the decks' is: an application-private extension group,
    so unrelated plugins installed in the same environment do not start here.

    ``ai_inference_url`` is where the interface's agent reaches its model
    (``$DATALAYER_AI_INFERENCE_URL`` when unset; Datalayer's own beyond that),
    answered at ``GET /config``.

    ``state_dir`` is where the rooms of open workbooks are kept
    (``$DATALAYER_CELLS_STATE_DIR`` when unset, else the cells directory):
    elsewhere, the folder of workbooks holds workbook files only.

    ``files_root`` is the folder the agent's MCP server works in
    (:mod:`datalayer_cells.mcp`, at ``/mcp``): ``server`` gives the folder it
    runs in, as it gives the code sandbox. Without it, no MCP server.

    The workbooks' rooms (:mod:`datalayer_cells.sync`) are served under
    ``/api/cells/v1/sync``: several pages edit one workbook at once. ``user``
    is the name they show for each other (``$DATALAYER_CELLS_USER``, else the
    operating system's user).
    """
    platform = PluginPlatform(extension_group="datalayer.cells.extensions")
    app = create_reactor_host(platform, title="Datalayer Cells", discover=False)
    store = WorkbookStore(cells_dir, opened, state_dir)
    app.state.cells_store = store
    config: dict[str, Any] = {
        "opened": sorted(store.opened),
        "ai_inference_url": ai_inference_url or os.environ.get("DATALAYER_AI_INFERENCE_URL") or None,
        # The agent's code sandbox, started by `server` before it listens.
        "sandbox": sandbox.describe() if sandbox is not None else None,
        # The agent's MCP server, at `/mcp`: the file tools of `files_root`.
        "mcp_server": include_mcp_server(app, Path(files_root)) if files_root is not None else None,
        # The workbooks' rooms: their door, and who this server's pages are for each other.
        "sync": include_sync_routes(app, store, user=user),
    }

    @app.get("/config", tags=["cells"])
    def host_config() -> dict[str, Any]:
        """What this host was started with, for the interface."""
        return config

    if sandbox is not None:
        include_code_sandbox_routes(app, sandbox)

    ui = ui_directory() if with_ui else None
    app.include_router(build_cells_router(store, ui / "index.html" if ui else None))
    # Last: this adds a catch-all, and every route above must win.
    if ui is not None:
        mount_reactor_ui(app, ui)
    return app
