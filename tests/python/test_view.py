# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""The page of a spreadsheet (`ui://datalayer-cells/view.html`): served,
named by `spreadsheet_show`, one document that fetches nothing; and, where
the drawing is built, a sheet drawn by it in a browser's DOM (jsdom, under
Node) with the conversation's host played by the test."""

import json
import re
import shutil
import subprocess
from html import unescape
from pathlib import Path

import pytest
from conftest import VIEW_BUILT, VIEW_REQUIRED
from loro_sync import MemoryStore, RoomServer
from loro_sync.mcp import Caller, DirectLocator, Rooms
from loro_sync.rooms import serve_websockets
from reactor_mcp_server import build_host
from reactor_mcp_server.extensions import apps
from reactor_mcp_server.extensions.apps import APP_MIME_TYPE

from datalayer_cells.toolset import SHOWN_ROWS, SpreadsheetsExtension

ROOT = Path(__file__).parent.parent.parent
URI = "ui://datalayer-cells/view.html"
ROOM = "budget"

HOSTILE = '<img src=x onerror="parent.postMessage(1,\'*\')">'

WORKBOOK = {
    "version": 1,
    "styles": [
        {},
        {"bold": True, "fill": "#ddf4ff"},
        {"format": "#,##0.00"},
        {"format": "0%", "color": "url(https://example.com/x)", "fill": "red;background:url(https://example.com/y)"},
    ],
    "sheets": [
        {
            "id": "s1",
            "name": "Budget",
            "rows": {
                "0": {"cells": {"0": {"v": "Item", "s": 1}, "1": {"v": "Amount", "s": 1}, "2": {"v": "Share", "s": 1}}},
                "1": {"cells": {"0": {"v": "Rent"}, "1": {"v": 1200, "s": 2}, "2": {"f": "B2/B4", "s": 3}}},
                "2": {"cells": {"0": {"v": HOSTILE}, "1": {"v": 300.5, "s": 2}, "2": {"f": "B3/0"}}},
                "3": {"cells": {"0": {"v": "Total"}, "1": {"f": "SUM(B2:B3)", "s": 2}}},
            },
        },
        {"id": "s2", "name": "Notes", "rows": {}},
    ],
}


@pytest.fixture
async def server():
    rooms_server = RoomServer(MemoryStore(), autosave_delay=0.05, idle_timeout=0.5)
    listener = await serve_websockets(rooms_server, "localhost", 0)

    async def caller() -> Caller:
        return Caller(credential="editor", user_id="agent:ada", name="Ada's agent")

    async def seed(kind, room_id, who):
        return WORKBOOK

    url = f"ws://localhost:{listener.sockets[0].getsockname()[1]}"
    rooms = Rooms(locator=DirectLocator(url), caller=caller, seed=seed, open_timeout=3.0)
    host = build_host([SpreadsheetsExtension(rooms), apps.extension()], name="view-test")
    yield host.build().server
    await rooms.sessions.close()
    listener.close()
    await rooms_server.shutdown()
    await listener.wait_closed()


async def page_of(server) -> str:
    [content] = list(await server.read_resource(URI))
    assert content.mime_type == APP_MIME_TYPE
    return content.content


def scripts_of(html: str) -> list[str]:
    return re.findall(r"<script>(.*?)</script>", html, flags=re.S)


async def test_the_page_is_served_and_spreadsheet_show_names_it(server):
    tools = {tool.name: tool for tool in await server.list_tools()}
    assert tools["spreadsheet_show"].meta == {"ui": {"resourceUri": URI}}
    assert tools["spreadsheet_show"].annotations.read_only_hint is True
    # No other tool of the spreadsheet draws a page: a read by the agent shows nothing.
    assert [name for name, tool in tools.items() if tool.meta] == ["spreadsheet_show"]
    [resource] = [each for each in await server.list_resources() if str(each.uri) == URI]
    assert resource.mime_type == APP_MIME_TYPE
    # No origin to reach, no permission asked.
    assert resource.meta == {"ui": {"prefersBorder": True}}
    html = await page_of(server)
    assert html.startswith("<!doctype html>") and '"spreadsheet_show"' in scripts_of(html)[1]


async def test_the_page_is_one_document_that_fetches_nothing(server):
    html = unescape(await page_of(server))
    assert len(scripts_of(html)) == 2
    assert not re.search(r"<(script|link|iframe|object|embed)[^>]+(src|href|data)\s*=", html, flags=re.I)
    assert "default-src 'none'" in html and "connect-src 'none'" in html and "unsafe-eval" not in html


async def test_spreadsheet_show_answers_a_sentence_and_the_rows_of_a_sheet(server):
    result = await server.call_tool("spreadsheet_show", {"room_id": ROOM})
    assert not result.is_error
    assert [part.text for part in result.content] == [
        "The sheet 'Budget' is shown to the person: rows 1 to 4 of its used range A1:C4."
    ]
    shown = result.structured_content
    assert shown["sheets"] == [{"id": "s1", "name": "Budget"}, {"id": "s2", "name": "Notes"}]
    assert shown["sheet"] == {"id": "s1", "name": "Budget"} and shown["used_range"] == "A1:C4"
    assert (shown["top"], shown["left"], shown["first_row"], shown["total_rows"]) == (0, 0, 0, 4)
    # A formula is its result, computed here: the page computes nothing.
    assert shown["rows"][1] == ["Rent", 1200, pytest.approx(1200 / 1500.5)]
    assert shown["rows"][2][2] == {"error": "#DIV/0!"} and shown["rows"][3][1] == 1500.5
    assert shown["styles"]["0,0"] == {"bold": True, "fill": "#ddf4ff"} and shown["styles"]["1,1"] == {"format": "#,##0.00"}
    assert shown["query"] == {"room_id": ROOM, "sheet": "s1", "max_rows": SHOWN_ROWS}


async def test_spreadsheet_show_pages_rows_and_sheets(server):
    shown = (await server.call_tool("spreadsheet_show", {"room_id": ROOM, "row": 3, "max_rows": 1})).structured_content
    assert shown["top"] == 2 and len(shown["rows"]) == 1 and shown["rows"][0][1] == 300.5
    assert shown["query"] == {"room_id": ROOM, "sheet": "s1", "max_rows": 1, "row": 3}
    result = await server.call_tool("spreadsheet_show", {"room_id": ROOM, "sheet": "Notes"})
    assert [part.text for part in result.content] == ["The sheet 'Notes' is shown to the person: it is empty."]
    assert result.structured_content["rows"] == [] and result.structured_content["used_range"] is None


# -- the built drawing

built = pytest.mark.skipif(
    not VIEW_BUILT and not VIEW_REQUIRED, reason="datalayer_cells/view/ is not built (npm run build:view)"
)

BROWSER = r"""
const { createRequire } = require("module");
const { JSDOM } = createRequire(process.argv[1] + "/")("jsdom");
const [html, shown] = JSON.parse(require("fs").readFileSync(0, "utf8"));
const sent = [];
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, beforeParse(window) {
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.parent.postMessage = (message) => sent.push(message);
} });
const { window } = dom;
const deliver = (data) => window.dispatchEvent(new window.MessageEvent("message", { data, source: window.parent }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const view = () => window.document.getElementById("dla-view");
(async () => {
  await settle();
  const first = sent.shift();
  deliver({ jsonrpc: "2.0", id: first.id, result: { protocolVersion: first.params.protocolVersion,
    hostCapabilities: { serverTools: {}, openLinks: {} }, hostContext: { theme: "light" } } });
  await settle();
  deliver({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { content: [], structuredContent: shown } });
  await settle();
  const out = { first: first.method, text: view().textContent, note: window.document.getElementById("dla-note").textContent };
  out.cells = [...view().querySelectorAll("tbody tr")].map((row) => [...row.children].map((cell) => cell.textContent));
  out.head = [...view().querySelectorAll("thead th")].map((cell) => cell.textContent);
  out.elements = view().querySelectorAll("script, iframe, object, embed, img, [onerror], [onclick]").length;
  out.styled = [...view().querySelectorAll("tbody td")].map((cell) => cell.getAttribute("style")).filter((style) => /color|background/.test(style || ""));
  const press = (label) => [...view().querySelectorAll("button")].find((button) => button.textContent === label).click();
  press("Next"); await settle();
  out.asked = sent.filter((message) => message.method === "tools/call").map((message) => message.params);
  // Nothing of the workbook ran: the only messages are the page's own.
  out.ran = sent.filter((message) => !message || message.jsonrpc !== "2.0");
  console.log(JSON.stringify(out));
  window.close();
})();
"""


@built
@pytest.mark.skipif(shutil.which("node") is None, reason="Node runs the page")
async def test_the_built_page_draws_the_sheet_and_runs_nothing_of_it(server):
    if not (ROOT / "node_modules" / "jsdom").exists() and not VIEW_REQUIRED:
        pytest.skip("jsdom is not installed beside the package (npm install)")
    html = await page_of(server)
    # The first three rows, so the page has a next run to ask for.
    shown = (await server.call_tool("spreadsheet_show", {"room_id": ROOM, "max_rows": 3})).structured_content
    ran = subprocess.run(
        ["node", "-e", BROWSER, str(ROOT)], input=json.dumps([html, shown]), capture_output=True, text=True, timeout=120
    )
    assert ran.returncode == 0, ran.stderr[-2000:]
    out = json.loads(ran.stdout.strip().splitlines()[-1])
    assert out["first"] == "ui/initialize" and out["note"] == ""
    assert out["head"] == ["", "A", "B", "C"]
    # Each value under its number format, by the grid's own formatter; an error as its code.
    assert out["cells"][0] == ["1", "Item", "Amount", "Share"]
    assert out["cells"][1] == ["2", "Rent", "1,200.00", "80%"]
    assert out["cells"][2] == ["3", HOSTILE, "300.50", "#DIV/0!"]
    # A cell's text is letters: no element came of it, and nothing ran.
    assert out["elements"] == 0 and out["ran"] == []
    # A colour that is no colour is not written in the page.
    assert not any("url(" in style for style in out["styled"]) and len(out["styled"]) == 3
    assert out["asked"] == [
        {"name": "spreadsheet_show", "arguments": {"room_id": ROOM, "sheet": "s1", "max_rows": 3, "row": 4}}
    ]


@built
def test_the_built_drawing_is_what_the_page_allows():
    script = (ROOT / "datalayer_cells" / "view" / "view.js").read_text(encoding="utf-8")
    style = (ROOT / "datalayer_cells" / "view" / "view.css").read_text(encoding="utf-8")
    assert "datalayerView" in script
    # Nothing evaluated, nothing written as markup, nothing fetched.
    assert not re.search(r"\beval\(|new Function\(|innerHTML|insertAdjacentHTML|document\.write", script)
    assert "</script" not in script.lower() and "</style" not in style.lower()
    assert not re.search(r"@import|url\(", style, flags=re.I)
    # The formatter and a table, no grid engine: the drawing is small.
    assert len(script) < 60_000
