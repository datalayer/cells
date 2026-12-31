# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""The `spreadsheets` toolset against a room server over real WebSockets: what
a tool writes, a second client of the room sees."""

import asyncio

import pytest
from loro_sync import MemoryStore, RoomClient, RoomServer, SpreadsheetModel
from loro_sync.mcp import Caller, DirectLocator, Rooms
from loro_sync.rooms import serve_websockets
from mcp.server.mcpserver.exceptions import ToolError
from reactor_mcp_server import build_host
from reactor_mcp_server.extensions import apps

from datalayer_cells.toolset import SpreadsheetsExtension
from datalayer_cells.__version__ import __version__


class Served:
    """A room server, an MCP host on it, and who the next tool call is for."""

    def __init__(self, listener, server):
        self.listener = listener
        self.server = server
        self.url = f"ws://localhost:{listener.sockets[0].getsockname()[1]}"
        self.who = Caller(credential="editor", user_id="agent:ada", name="Ada's agent")
        self.rooms = Rooms(locator=DirectLocator(self.url), caller=self.caller, open_timeout=3.0)
        self.extensions = [SpreadsheetsExtension(self.rooms), apps.extension()]
        self.host = build_host(self.extensions, name="toolset-test")
        self.mcp = self.host.build().server

    async def caller(self) -> Caller:
        return self.who

    async def call(self, tool: str, **arguments):
        result = await self.mcp.call_tool(tool, arguments)
        assert not result.is_error
        return result.structured_content

    def client(self, kind: str, room_id: str, token: str = "editor") -> RoomClient:
        return RoomClient(self.url, kind, room_id, token=token, open_timeout=3.0)


async def admit(request):
    """`viewer` may only view; everybody else edits."""
    return "view" if request.token == "viewer" else "update"


@pytest.fixture
async def served():
    server = RoomServer(MemoryStore(), admit=admit, autosave_delay=0.05, idle_timeout=0.5)
    listener = await serve_websockets(server, "localhost", 0)
    served = Served(listener, server)
    yield served
    await served.rooms.sessions.close()
    listener.close()
    await server.shutdown()
    await listener.wait_closed()


async def until(condition, timeout=3.0):
    deadline = asyncio.get_running_loop().time() + timeout
    while not condition():
        if asyncio.get_running_loop().time() > deadline:
            raise AssertionError("Condition not met in time")
        await asyncio.sleep(0.005)


async def until_async(read, timeout=3.0):
    deadline = asyncio.get_running_loop().time() + timeout
    while not await read():
        if asyncio.get_running_loop().time() > deadline:
            raise AssertionError("Condition not met in time")
        await asyncio.sleep(0.005)


# -- decks


async def refused(served, tool: str, **arguments) -> str:
    with pytest.raises(ToolError) as caught:
        await served.mcp.call_tool(tool, arguments)
    return str(caught.value)


# -- what is served


async def listed(served, room_id):
    try:
        return await served.call("spreadsheet_list_sheets", room_id=room_id)
    except ToolError:
        return None


# -- read-only rooms, presence, sessions


async def test_the_toolset_says_what_it_is(served):
    (toolset,) = served.host.declared_toolsets()
    assert toolset.name == "spreadsheets" and toolset.instructions
    extension = served.extensions[0]
    assert extension.manifest().name == "datalayer-cells" and extension.manifest().version == __version__
    tools = await served.mcp.list_tools()
    assert len(tools) == 11 and "spreadsheet_list" not in {tool.name for tool in tools}
    for tool in tools:
        assert tool.name.startswith("spreadsheet_"), tool.name
        assert tool.title and tool.annotations.title == tool.title, tool.name
        assert "Returns" in tool.description, tool.name
        said = tool.annotations
        assert None not in (said.read_only_hint, said.destructive_hint, said.idempotent_hint), tool.name
        assert said.open_world_hint is False, tool.name
        assert "room_id" in tool.input_schema["required"], tool.name
        for name, argument in tool.input_schema["properties"].items():
            assert argument.get("description"), f"{tool.name}.{name}"
        reads = tool.name.split("_", 1)[1].startswith(("read", "list", "get", "show"))
        assert said.read_only_hint is reads, tool.name
    # Destructive is a tool that removes something. An edit that replaces a text is a write.
    assert sorted(tool.name for tool in tools if tool.annotations.destructive_hint) == ['spreadsheet_delete_columns', 'spreadsheet_delete_rows']


def test_the_entry_point_is_the_toolset():
    import tomllib
    from pathlib import Path

    project = tomllib.loads((Path(__file__).resolve().parents[2] / "pyproject.toml").read_text())["project"]
    assert project["entry-points"]["reactor.mcp.extensions"] == {"datalayer-cells": "datalayer_cells.toolset:extension"}


async def test_a_catalogue_gives_the_toolset_its_list(served):
    async def catalogue(kind, caller, space):
        return [{"id": "a", "name": "First"}, {"id": "b", "name": "Second"}]

    rooms = Rooms(locator=DirectLocator(served.url), caller=served.caller, catalogue=catalogue)
    host = build_host([SpreadsheetsExtension(rooms), apps.extension()], name="listed")
    answer = (await host.build().server.call_tool("spreadsheet_list", {"limit": 1})).structured_content
    assert answer == {"total": 2, "offset": 0, "spreadsheets": [{"id": "a", "name": "First"}]}
    host.stop()


async def test_spreadsheet_tools_edit_what_a_second_client_sees(served):
    assert "room is empty" in await refused(served, "spreadsheet_list_sheets", room_id="s1")
    async with served.client("spreadsheet", "s1") as other:
        other.write_meta()
        workbook = SpreadsheetModel(other.doc)
        (sheet,) = workbook.seed()
        async def seeded():
            try:
                return await served.call("spreadsheet_list_sheets", room_id="s1")
            except ToolError:
                return None
        await until_async(seeded)
        assert (await served.call("spreadsheet_list_sheets", room_id="s1")) == {
            "sheets": [{"id": sheet, "name": "Sheet1", "used_range": None}]
        }
        assert (await served.call("spreadsheet_read_range", room_id="s1"))["rows"] == []

        written = await served.call(
            "spreadsheet_set_cells", room_id="s1", rows=[["Item", "Price"], ["Tea", 3.5], ["Coffee", 4], [None, "=SUM(B2:B3)"]]
        )
        assert written == {"sheet": "Sheet1", "range": "A1:B4", "cells": 8}
        await until(lambda: workbook.used_range() == "A1:B4")
        assert workbook.get_cell(None, "B4") == "=SUM(B2:B3)"

        await served.call("spreadsheet_insert_rows", room_id="s1", row=2, count=2)
        await served.call("spreadsheet_set_cells", room_id="s1", rows=[["Milk", 1]], top_left="A2")
        await served.call("spreadsheet_insert_columns", room_id="s1", column="B")
        read = await served.call("spreadsheet_read_range", room_id="s1")
        assert read["range"] == "A1:C6" and read["rows"] == [
            ["Item", None, "Price"],
            ["Milk", None, 1],
            [None, None, None],
            ["Tea", None, 3.5],
            ["Coffee", None, 4],
            [None, None, {"formula": "=SUM(C4:C5)", "value": 7.5}],
        ]
        paged = await served.call("spreadsheet_read_range", room_id="s1", range="A1:C6", max_rows=2, formulas=False)
        assert paged["range"] == "A1:C2" and paged["next_range"] == "A3:C6"
        await served.call("spreadsheet_delete_rows", room_id="s1", row=3)
        await served.call("spreadsheet_delete_columns", room_id="s1", column="B")
        await until(lambda: workbook.read_range(None, "A1:B5") == [
            ["Item", "Price"], ["Milk", 1], ["Tea", 3.5], ["Coffee", 4], [None, "=SUM(B3:B4)"],
        ])

        added = await served.call("spreadsheet_add_sheet", room_id="s1", name="Budget")
        assert [each["name"] for each in added["sheets"]] == ["Sheet1", "Budget"]
        await served.call("spreadsheet_set_cells", room_id="s1", rows=[["=Sheet1!B5"]], sheet="Budget")
        await served.call("spreadsheet_rename_sheet", room_id="s1", sheet="Sheet1", name="Prices")
        await until(lambda: [each["name"] for each in workbook.sheets()] == ["Prices", "Budget"])
        await until(lambda: workbook.get_cell("Budget", "A1") == "=Prices!B5")

        assert "No sheet 'Nope'" in await refused(served, "spreadsheet_read_range", room_id="s1", sheet="Nope")
        assert "not a column" in await refused(served, "spreadsheet_insert_columns", room_id="s1", column="7")


async def test_a_tool_that_fails_midway_changes_nothing(served):
    async with served.client("spreadsheet", "f1") as other:
        other.write_meta()
        workbook = SpreadsheetModel(other.doc)
        workbook.seed()
        await other.flush()
        await until_async(lambda: listed(served, "f1"))
        await served.call("spreadsheet_set_cells", room_id="f1", rows=[["kept", 1]])
        await until(lambda: workbook.used_range() == "A1:B1")
        states = []
        subscription = other.doc.subscribe_root(
            lambda event: states.append(workbook.read_range(None, "A1:B2"))
        )

        # The first cells are written before the bad one is met.
        message = await refused(
            served, "spreadsheet_set_cells", room_id="f1", rows=[["changed", 2], ["more", {"not": "a value"}]]
        )
        assert "is not a cell value" in message
        (session,) = served.rooms.sessions._sessions.values()
        assert session.model.read_range(None, "A1:B2") == [["kept", 1], [None, None]]
        await session.client.flush()
        await until(lambda: other.doc.oplog_vv == session.client.doc.oplog_vv)
        assert workbook.read_range(None, "A1:B2") == [["kept", 1], [None, None]]
        # Whatever the peer was told, it never held the half-written cells.
        assert all(state == [["kept", 1], [None, None]] for state in states)

        # And the room goes on.
        await served.call("spreadsheet_set_cells", room_id="f1", rows=[["after"]], top_left="A2")
        await until(lambda: workbook.get_cell(None, "A2") == "after")
        subscription.unsubscribe()


async def test_a_read_only_room_reads_and_refuses_writes(served):
    async with served.client("spreadsheet", "r1") as owner:
        SpreadsheetModel(owner.doc).seed()
        await owner.flush()
        served.who = Caller(credential="viewer")

        async def readable():
            try:
                return await served.call("spreadsheet_read_range", room_id="r1")
            except ToolError:
                return None

        await until_async(readable)
        version = owner.doc.oplog_vv.encode()
        message = await refused(served, "spreadsheet_set_cells", room_id="r1", **{"rows": [["no"]]})
        assert "You may only view the spreadsheet r1" in message and "nothing was changed" in message
        (session,) = served.rooms.sessions._sessions.values()
        assert session.read_only and session.client.access == "view"
        await asyncio.sleep(0.05)
        assert owner.doc.oplog_vv.encode() == version
        assert (await served.call("spreadsheet_get_presence", room_id="r1"))["access"] == "view"
