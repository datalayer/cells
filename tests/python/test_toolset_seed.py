# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""An agent first in a spreadsheet: the room is seeded as its editor would, once,
whoever else seeds it in the same instant."""

import asyncio

import pytest
from loro import LoroDoc
from loro_sync import MemoryStore, RoomClient, RoomServer, SpreadsheetModel, protocol
from loro_sync.mcp import Caller, DirectLocator, Rooms, blank_seed
from loro_sync.rooms import serve_websockets
from mcp.server.mcpserver.exceptions import ToolError
from reactor_mcp_server import build_host
from reactor_mcp_server.extensions import apps

from datalayer_cells.toolset import SpreadsheetsExtension

# A workbook as its editor saves it (the `.cells` format).
WORKBOOK = {
    "version": 1,
    "sheets": [
        {
            "id": "s1",
            "name": "Prices",
            "rows": {
                "0": {"cells": {"0": {"v": "Tea"}, "1": {"v": 3.5, "s": 1}}},
                "1": {"cells": {"0": {"v": "Coffee"}, "1": {"v": 4}}},
                "2": {"cells": {"1": {"f": "SUM(B1:B2)", "v": 7.5}, "2": {"f": "Stock!A1*B3"}}},
            },
            "sizes": {"cols": {"0": 180}},
            "hidden": {"rows": [7]},
            "merges": [{"top": 4, "left": 0, "bottom": 4, "right": 2}],
            "frozen": {"rows": 1, "cols": 0},
        },
        {"id": "s2", "name": "Stock", "rows": {"0": {"cells": {"0": {"v": 2}}}}},
    ],
    "styles": [{}, {"bold": True}],
}



def editor_seed(doc: LoroDoc) -> None:
    """What the cells binding writes into an empty room for `WORKBOOK`,
    operation for operation, and the room's `meta`."""
    protocol.write_meta(doc, "spreadsheet")
    listed = doc.get_movable_list("sheets")
    listed.push("s1")
    first = doc.get_map("sheet:s1")
    first.insert("name", "Prices")
    first.insert("frozen", {"rows": 1, "cols": 0})
    cells = doc.get_map("cells:s1")
    cells.insert("b0.b0", {"v": "Tea"})
    cells.insert("b0.b1", {"v": 3.5, "s": {"bold": True}})
    cells.insert("b1.b0", {"v": "Coffee"})
    cells.insert("b1.b1", {"v": 4})
    cells.insert("b2.b1", {"f": "SUM(⟦b1|b0⟧:⟦b1|b1⟧)"})
    cells.insert("b2.b2", {"f": "Stock!⟦b0|b0⟧*⟦b1|b2⟧"})
    doc.get_map("sizes-cols:s1").insert("b0", 180)
    doc.get_map("hidden-rows:s1").insert("b7", True)
    doc.get_map("merges:s1").insert("b4.b0", {"r0": "b4", "c0": "b0", "r1": "b4", "c1": "b2"})
    listed.push("s2")
    second = doc.get_map("sheet:s2")
    second.insert("name", "Stock")
    second.insert("frozen", {"rows": 0, "cols": 0})
    doc.get_map("cells:s2").insert("b0.b0", {"v": 2})
    doc.commit()


ROOTS = ("meta", "sheets", "sheet:s1", "sheet:s2", "cells:s1", "cells:s2", "sizes-cols:s1", "hidden-rows:s1", "merges:s1")


def held(doc: LoroDoc) -> dict:
    whole = doc.get_deep_value()
    return {name: whole.get(name) for name in ROOTS}


class Served:
    def __init__(self, listener, server):
        self.listener = listener
        self.server = server
        self.url = f"ws://localhost:{listener.sockets[0].getsockname()[1]}"
        self.who = Caller(credential="editor", user_id="agent:ada", name="Ada's agent")
        self.content = {"spreadsheet": WORKBOOK}
        self.asked = []
        self.held_to_reading = False
        self.rooms = Rooms(
            locator=DirectLocator(self.url), caller=self.caller, seed=self.seed, authorize=self.authorize, open_timeout=3.0
        )
        self.mcp = build_host([SpreadsheetsExtension(self.rooms), apps.extension()], name="toolset-test").build().server

    async def caller(self) -> Caller:
        return self.who

    async def seed(self, kind: str, room_id: str, caller: Caller):
        self.asked.append((kind, room_id, caller.credential))
        return self.content[kind]

    def authorize(self, session, action: str) -> None:
        if self.held_to_reading and action == "write":
            raise ValueError("You are held to reading here.")

    async def call(self, tool: str, **arguments):
        result = await self.mcp.call_tool(tool, arguments)
        assert not result.is_error
        return result.structured_content

    async def refused(self, tool: str, **arguments) -> str:
        with pytest.raises(ToolError) as caught:
            await self.mcp.call_tool(tool, arguments)
        return str(caught.value)

    def client(self, kind: str, room_id: str, token: str = "editor", doc=None) -> RoomClient:
        return RoomClient(self.url, kind, room_id, token=token, doc=doc, open_timeout=3.0)


async def admit(request):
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


# -- the agent is first in


async def test_an_agent_first_in_a_spreadsheet_seeds_what_its_editor_would(served):
    pytest.importorskip("formulas")
    read = await served.call("spreadsheet_read_range", room_id="s1")
    assert read["sheet"] == "Prices" and read["range"] == "A1:C3"
    assert read["rows"] == [
        ["Tea", 3.5, None],
        ["Coffee", 4, None],
        [None, {"formula": "=SUM(B1:B2)", "value": 7.5}, {"formula": "=Stock!A1*B3", "value": 15}],
    ]
    assert served.asked == [("spreadsheet", "s1", "editor")]

    # Container for container what the editor writes for the same workbook.
    expected = LoroDoc()
    editor_seed(expected)
    async with served.client("spreadsheet", "s1") as editor:
        assert held(editor.doc) == held(expected)
        assert editor.doc.get_map("meta").get_value() == {"kind": "spreadsheet", "schema": 1}
        workbook = SpreadsheetModel(editor.doc)
        assert workbook.sheets() == [{"id": "s1", "name": "Prices"}, {"id": "s2", "name": "Stock"}]
        # The editor edits; the agent reads the result.
        workbook.set_cells("Stock", {"A1": 4})
        await editor.flush()

        async def recomputed():
            rows = (await served.call("spreadsheet_read_range", room_id="s1", range="C3", formulas=False))["rows"]
            return rows == [[30]]

        deadline = asyncio.get_running_loop().time() + 3.0
        while not await recomputed():
            assert asyncio.get_running_loop().time() < deadline
            await asyncio.sleep(0.005)


async def test_rooms_kept_nowhere_else_start_blank(served):
    served.rooms.seed = blank_seed
    written = await served.call("spreadsheet_set_cells", room_id="b1", rows=[[1, "=A1+1"]])
    assert written == {"sheet": "Sheet1", "range": "A1:B1", "cells": 2}
    assert (await served.call("spreadsheet_list_sheets", room_id="b1"))["sheets"] == [
        {"id": "s1", "name": "Sheet1", "used_range": "A1:B1"}
    ]


async def test_a_server_not_told_what_rooms_start_from_leaves_them_to_their_editor(served):
    served.rooms.seed = None
    message = await served.refused("spreadsheet_read_range", room_id="n1")
    assert "room is empty" in message and "Open it there" in message
    assert "room is empty" in await served.refused("spreadsheet_set_cells", room_id="n1", rows=[[1]])
    # Who is in the room is still answered.
    assert (await served.call("spreadsheet_get_presence", room_id="n1"))["access"] == "update"


# -- both seed in the same instant


async def test_an_agent_and_an_editor_seeding_a_spreadsheet_at_once_make_one_workbook(served):
    pytest.importorskip("formulas")
    # The editor found the room empty and seeded it, before it saw the agent's seed.
    offline = LoroDoc()
    editor_seed(offline)
    await served.call("spreadsheet_list_sheets", room_id="c1")
    (session,) = served.rooms.sessions._sessions.values()
    agent = session.model
    async with served.client("spreadsheet", "c1", doc=offline) as editor:
        workbook = SpreadsheetModel(editor.doc)
        # Both seeds are in both documents: each sheet is listed twice, and counted once.
        await until(lambda: agent.doc.get_movable_list("sheets").get_value() == ["s1", "s2", "s1", "s2"])
        assert workbook.doc.get_movable_list("sheets").get_value() == ["s1", "s2", "s1", "s2"]
        for model in (agent, workbook):
            assert model.sheets() == [{"id": "s1", "name": "Prices"}, {"id": "s2", "name": "Stock"}]
            assert model.read_range(None, "A1:C3") == [
                ["Tea", 3.5, None], ["Coffee", 4, None], [None, "=SUM(B1:B2)", "=Stock!A1*B3"],
            ]
        expected = LoroDoc()
        editor_seed(expected)
        assert {**held(agent.doc), "sheets": None} == {**held(expected), "sheets": None}
        # The next write repairs the list, for everybody.
        await served.call("spreadsheet_set_cells", room_id="c1", rows=[["Milk"]], top_left="A2")
        await until(lambda: workbook.doc.get_movable_list("sheets").get_value() == ["s1", "s2"])
        assert agent.doc.get_movable_list("sheets").get_value() == ["s1", "s2"]
        assert workbook.get_cell(None, "A2") == "Milk" and workbook.get_cell(None, "B3") == "=SUM(B1:B2)"


@pytest.mark.parametrize(
    "kind, read, write",
    [
        ("spreadsheet", ("spreadsheet_read_range", {}), ("spreadsheet_set_cells", {"rows": [["no"]]})),
    ],
)
async def test_a_view_only_room_is_not_seeded(served, kind, read, write):
    served.who = Caller(credential="viewer")
    message = await served.refused(write[0], room_id="v1", **write[1])
    assert f"You may only view the {kind} v1" in message and "nothing was changed" in message
    message = await served.refused(read[0], room_id="v1", **read[1])
    assert "room is empty and you may only view it" in message
    assert served.asked == []
    assert (await served.call(f"{kind}_get_presence", room_id="v1"))["access"] == "view"
    async with served.client(kind, "v1") as owner:
        await asyncio.sleep(0.05)
        model = SpreadsheetModel(owner.doc)
        assert not model.seeded and protocol.read_kind(owner.doc) is None
