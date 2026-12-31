# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""The `spreadsheets` toolset: read and write a workbook's cells, rows,
columns and sheets."""

from __future__ import annotations

from typing import Annotated, Any, Dict, List, Optional, Sequence

from loro_sync.kinds.spreadsheet import SpreadsheetModel, column_index, column_letters, parse_range, range_ref
from loro_sync.mcp import KindExtension, RoomSession, discover_rooms
from loro_sync.protocol import KIND_SPREADSHEET
from pydantic import Field
from reactor_mcp_server import ToolSpec

from .__version__ import __version__

RoomId = Annotated[str, Field(description="The spreadsheet's id: the room to work in.")]
Sheet = Annotated[
    Optional[str],
    Field(description="The sheet, by name or by id. Omit for the first sheet."),
]

# The most cells one read returns.
MAX_CELLS = 5000


def _model(session: RoomSession) -> Any:
    return session.model


def _column(column: str) -> int:
    if not column.isalpha() or not column.isascii() or len(column) > 3:
        raise ValueError(f"{column!r} is not a column such as C")
    return column_index(column)


class SpreadsheetsExtension(KindExtension):
    kind = KIND_SPREADSHEET
    toolset = "spreadsheets"
    plugin = "datalayer-cells"
    version = __version__
    model = SpreadsheetModel
    where = "the cells they selected"
    seeds = True
    description = "Read and edit a collaborative spreadsheet with the people who have it open."
    instructions = (
        "Cells are named as in a spreadsheet (B3, A1:C10), rows by their number from 1, columns by their "
        "letters. A value starting with `=` is a formula: spreadsheet_read_range reads it with its result, "
        "or with the error it fails with (`#DIV/0!`, `#REF!`, `#NAME?`, `#CYCLE!`). Every edit is seen at "
        "once by everybody who has the spreadsheet open."
    )

    def tools(self) -> Sequence[ToolSpec]:
        async def list_sheets(room_id: RoomId) -> Dict[str, Any]:
            """List the sheets of a spreadsheet, in tab order.

            Returns `sheets`: each one's `id`, `name` and `used_range` (the
            smallest range holding its content; null for an empty sheet).
            """
            async with self.read(room_id) as session:
                model = _model(session)
                return {
                    "sheets": [
                        {**sheet, "used_range": model.used_range(sheet["id"])} for sheet in model.sheets()
                    ]
                }

        async def read_range(
            room_id: RoomId,
            sheet: Sheet = None,
            range: Annotated[
                Optional[str],
                Field(description="The range to read, such as A1:D20, or one cell. Omit for the sheet's used range."),
            ] = None,
            formulas: Annotated[
                bool,
                Field(description="True: a formula cell reads as an object, its `formula` (`=SUM(A1:A3)`) and its `value`, or its `error` when it fails. False: values only, a formula cell as its result."),
            ] = True,
            max_rows: Annotated[int, Field(description="The most rows to return.", ge=1)] = 200,
        ) -> Dict[str, Any]:
            """Read the cells of a range, row by row.

            Returns the `sheet` name, the `range` returned, its `rows` (a
            list of rows, each a list of cell values; null for an empty
            cell), and `next_range` when the range asked for goes on. A
            formula cell is `{"formula", "value"}`, or `{"formula", "error"}`
            when it fails; a value that is an error is `{"error"}`.
            """
            async with self.read(room_id) as session:
                model = _model(session)
                sheet_id = model.sheet_id(sheet)
                asked = range or model.engine.used_range(sheet_id)
                if asked is None:
                    return {"sheet": model.sheet_name(sheet_id), "range": None, "rows": []}
                top, left, bottom, right = parse_range(asked)
                model._check_inside(bottom, right)
                width = right - left + 1
                rows = max(1, min(max_rows, MAX_CELLS // width))
                last = min(bottom, top + rows - 1)
                out: Dict[str, Any] = {
                    "sheet": model.sheet_name(sheet_id),
                    "range": range_ref(top, left, last, right),
                    "rows": model.engine.values(sheet_id, top, left, last, right, formulas=formulas),
                }
                if last < bottom:
                    out["next_range"] = range_ref(last + 1, left, bottom, right)
                return out

        async def set_cells(
            room_id: RoomId,
            rows: Annotated[
                List[List[Any]],
                Field(description="The values, row by row: numbers, strings, booleans; a string starting with `=` is a formula; null empties a cell."),
            ],
            top_left: Annotated[str, Field(description="The cell the first value goes in, such as B2.")] = "A1",
            sheet: Sheet = None,
        ) -> Dict[str, Any]:
            """Write a block of cells, from a top-left cell. One cell is `[[value]]`.

            Returns the `sheet` name, the `range` written and how many
            `cells`.
            """
            async with self.write(room_id) as session:
                model = _model(session)
                sheet_id = model.sheet_id(sheet)
                written = model.set_range(sheet_id, top_left, rows)
                session.show(model.selection(sheet_id, written))
                return {
                    "sheet": model.sheet_name(sheet_id),
                    "range": written,
                    "cells": sum(len(row) for row in rows),
                }

        async def insert_rows(
            room_id: RoomId,
            row: Annotated[int, Field(description="The row number (from 1) to insert before.", ge=1)],
            count: Annotated[int, Field(description="How many rows.", ge=1)] = 1,
            sheet: Sheet = None,
        ) -> Dict[str, Any]:
            """Insert empty rows before a row; the rows from there move down,
            and the formulas that name them follow.

            Returns the `sheet` name and the `rows` inserted (`first`, `count`).
            """
            async with self.write(room_id) as session:
                model = _model(session)
                sheet_id = model.sheet_id(sheet)
                model.insert_rows(sheet_id, row - 1, count)
                return {"sheet": model.sheet_name(sheet_id), "rows": {"first": row, "count": count}}

        async def delete_rows(
            room_id: RoomId,
            row: Annotated[int, Field(description="The first row number (from 1) to delete.", ge=1)],
            count: Annotated[int, Field(description="How many rows.", ge=1)] = 1,
            sheet: Sheet = None,
        ) -> Dict[str, Any]:
            """Delete rows with what they hold; the rows below move up, and a
            formula that named a deleted row reads `#REF!`.

            Returns the `sheet` name and the `deleted` rows (`first`, `count`).
            """
            async with self.write(room_id) as session:
                model = _model(session)
                sheet_id = model.sheet_id(sheet)
                model.delete_rows(sheet_id, row - 1, count)
                return {"sheet": model.sheet_name(sheet_id), "deleted": {"first": row, "count": count}}

        async def insert_columns(
            room_id: RoomId,
            column: Annotated[str, Field(description="The column letters (such as C) to insert before.")],
            count: Annotated[int, Field(description="How many columns.", ge=1)] = 1,
            sheet: Sheet = None,
        ) -> Dict[str, Any]:
            """Insert empty columns before a column; the columns from there
            move right, and the formulas that name them follow.

            Returns the `sheet` name and the `columns` inserted (`first`, `count`).
            """
            async with self.write(room_id) as session:
                model = _model(session)
                sheet_id = model.sheet_id(sheet)
                at = _column(column)
                model.insert_columns(sheet_id, at, count)
                return {"sheet": model.sheet_name(sheet_id), "columns": {"first": column_letters(at), "count": count}}

        async def delete_columns(
            room_id: RoomId,
            column: Annotated[str, Field(description="The first column letters (such as C) to delete.")],
            count: Annotated[int, Field(description="How many columns.", ge=1)] = 1,
            sheet: Sheet = None,
        ) -> Dict[str, Any]:
            """Delete columns with what they hold; the columns after move
            left, and a formula that named a deleted column reads `#REF!`.

            Returns the `sheet` name and the `deleted` columns (`first`, `count`).
            """
            async with self.write(room_id) as session:
                model = _model(session)
                sheet_id = model.sheet_id(sheet)
                at = _column(column)
                model.delete_columns(sheet_id, at, count)
                return {"sheet": model.sheet_name(sheet_id), "deleted": {"first": column_letters(at), "count": count}}

        async def add_sheet(
            room_id: RoomId,
            name: Annotated[str, Field(description="The new sheet's name, unlike the others'.")],
            index: Annotated[
                Optional[int], Field(description="The tab position, from 0. Omit to add it last.")
            ] = None,
        ) -> Dict[str, Any]:
            """Add an empty sheet. Returns its `id`, its `name` and the `sheets` in tab order."""
            async with self.write(room_id) as session:
                model = _model(session)
                sheet_id = model.add_sheet(name, index)
                return {"id": sheet_id, "name": name, "sheets": model.sheets()}

        async def rename_sheet(
            room_id: RoomId,
            sheet: Annotated[str, Field(description="The sheet, by name or by id.")],
            name: Annotated[str, Field(description="Its new name, unlike the others'.")],
        ) -> Dict[str, Any]:
            """Rename a sheet; the formulas that name it follow. Returns its `id` and `name`."""
            async with self.write(room_id) as session:
                model = _model(session)
                sheet_id = model.sheet_id(sheet)
                model.rename_sheet(sheet_id, name)
                return {"id": sheet_id, "name": name}


        return [
            self.spec("list_sheets", list_sheets, "List Sheets", read_only=True),
            self.spec("read_range", read_range, "Read Cells", read_only=True),
            self.spec("set_cells", set_cells, "Set Cells", destructive=True, idempotent=True),
            self.spec("insert_rows", insert_rows, "Insert Rows"),
            self.spec("delete_rows", delete_rows, "Delete Rows", destructive=True),
            self.spec("insert_columns", insert_columns, "Insert Columns"),
            self.spec("delete_columns", delete_columns, "Delete Columns", destructive=True),
            self.spec("add_sheet", add_sheet, "Add Sheet"),
            self.spec("rename_sheet", rename_sheet, "Rename Sheet", destructive=True, idempotent=True),
            *self.shared(),
        ]


def extension() -> SpreadsheetsExtension:
    """The `reactor.mcp.extensions` entry point: on the rooms of the process."""
    return SpreadsheetsExtension(discover_rooms())


__all__ = ["SpreadsheetsExtension", "extension"]
