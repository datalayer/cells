# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""The workbooks API: list, read, write and delete workbooks as CellsWorkbook JSON.

Mounted under ``/cells`` by ``datalayer cells server``, as ``datalayer_decks``
mounts its decks under ``/decks``; the interface reads and saves through it.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from .format import FormatError
from .storage import InvalidWorkbookId, WorkbookNotFound, WorkbookStore, workbook_id


class WorkbookPayload(BaseModel):
    """What a client sends to create or replace a workbook."""

    collection: str = Field(default="", description="The collection, or empty for a standalone workbook.")
    slug: str = Field(min_length=1, description="The address segment: lowercase, digits, - _ .")
    workbook: dict[str, Any] = Field(description="The CellsWorkbook JSON.")


# The page and the JSON share an address, told apart by ``Accept``: a browser
# that cached the page it navigated to answered the app's own fetch with it.
_ONE_ADDRESS_TWO_ANSWERS = {"Vary": "Accept", "Cache-Control": "no-cache"}


def _wants_html(request: Request) -> bool:
    """A browser navigating (``text/html`` first), as opposed to a client fetching JSON."""
    accept = request.headers.get("accept", "")
    return accept.split(",", 1)[0].strip().lower().startswith("text/html")


def build_cells_router(store: WorkbookStore, ui_index: Path | None = None) -> APIRouter:
    """The API, and (given the interface's ``index.html``) the workbooks' addresses.

    ``/cells/<id>`` is a workbook's address and its JSON: a navigation, or the
    ``/print`` view, gets the interface, which reads the address and shows it.
    """
    router = APIRouter(prefix="/cells", tags=["cells"])

    def refused(error: Exception) -> HTTPException:
        if isinstance(error, InvalidWorkbookId):
            return HTTPException(status_code=400, detail=f"Not a workbook id: {error}")
        if isinstance(error, FormatError):
            return HTTPException(status_code=422, detail=f"Not a workbook: {error}")
        return HTTPException(status_code=404, detail=f"No workbook {error}")

    @router.get("")
    def list_workbooks() -> list[dict[str, Any]]:
        return [record.to_dict() for record in store.list()]

    @router.get("/{identifier:path}", response_model=None)
    def get_workbook(identifier: str, request: Request, response: Response) -> dict[str, Any] | Response:
        response.headers["Vary"] = "Accept"
        if ui_index is not None and (identifier.endswith("/print") or _wants_html(request)):
            # One address, two answers: a cache must not hand the page to a fetch for the JSON.
            return FileResponse(ui_index, headers=_ONE_ADDRESS_TWO_ANSWERS)
        try:
            return store.get(identifier).to_dict()
        except (InvalidWorkbookId, WorkbookNotFound) as error:
            raise refused(error) from error

    @router.post("", status_code=201)
    def create_workbook(payload: WorkbookPayload, request: Request) -> dict[str, Any]:
        """Write a workbook at its address; with ``If-None-Match: *``, refused when there is one already."""
        try:
            if request.headers.get("if-none-match") == "*":
                taken = workbook_id(payload.collection, payload.slug)
                try:
                    store.path(taken)
                except WorkbookNotFound:
                    pass
                else:
                    raise HTTPException(status_code=409, detail=f"There is a workbook {taken} already.")
            return store.put(payload.collection, payload.slug, payload.workbook).to_dict()
        except (InvalidWorkbookId, FormatError) as error:
            raise refused(error) from error

    @router.put("/{identifier:path}")
    def replace_workbook(identifier: str, payload: WorkbookPayload) -> dict[str, Any]:
        """Replace a workbook at its address (the interface's save)."""
        try:
            stored = store.get(identifier)
            return store.put(stored.collection, stored.slug, payload.workbook).to_dict()
        except (InvalidWorkbookId, WorkbookNotFound, FormatError) as error:
            raise refused(error) from error

    @router.delete("/{identifier:path}", status_code=204)
    def delete_workbook(identifier: str) -> Response:
        try:
            store.delete(identifier)
        except (InvalidWorkbookId, WorkbookNotFound) as error:
            raise refused(error) from error
        return Response(status_code=204)

    return router
