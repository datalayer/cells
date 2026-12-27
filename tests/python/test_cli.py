# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""The ``cells`` command group."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import ANY

import pytest

from typer.testing import CliRunner

from datalayer_cells import Workbook, __version__
from datalayer_cells.cli import app, plugin
from datalayer_cells.storage import WorkbookNotFound, WorkbookStore, migrate_store

runner = CliRunner()


class _Kernel:
    """A stand-in for the Jupyter kernel `server` starts: nothing runs."""

    stopped = 0

    def start(self) -> None: ...

    def stop(self) -> None:
        _Kernel.stopped += 1

    def run_code(self, code: str, timeout: float) -> object:
        from types import SimpleNamespace

        return SimpleNamespace(
            execution_ok=True, execution_error=None, code_error=None, interrupted=False,
            success=True, stdout="", stderr="", results=[],
        )


def no_kernel(monkeypatch) -> None:
    """``server`` starts its agent's sandbox on a stand-in kernel, not a Jupyter server."""
    import reactor.sandbox as sandbox

    real = sandbox.start_local_sandbox
    monkeypatch.setattr(
        sandbox,
        "start_local_sandbox",
        lambda root, *, host, factory=None: real(root, host=host, factory=lambda _root: _Kernel()),
    )


def book(tmp_path: Path) -> Path:
    path = tmp_path / "budget.cells"
    Workbook.from_rows([["Item", "Cost"], ["Rent", 900], ["Food", 300]], name="Budget").save(path)
    return path


def test_show(tmp_path: Path):
    result = runner.invoke(app, ["show", str(book(tmp_path))])
    assert result.exit_code == 0, result.output
    assert result.output.strip() == "Budget\tA1:B3\t6 cells"


def test_get_and_set(tmp_path: Path):
    path = book(tmp_path)
    result = runner.invoke(app, ["set", str(path), "B4", "=B2+B3", "TRUE"])
    assert result.exit_code == 0, result.output
    assert Workbook.load(path).formulas("B4") == [["=B2+B3"]]
    result = runner.invoke(app, ["get", str(path), "A2:C4"])
    assert result.output.splitlines() == ["Rent\t900\t", "Food\t300\t", "\t\tTRUE"]
    result = runner.invoke(app, ["get", str(path), "B4", "--formulas"])
    assert result.output.strip() == "=B2+B3"


def test_export(tmp_path: Path):
    path = book(tmp_path)
    result = runner.invoke(app, ["export", str(path), "--format", "csv"])
    assert result.output == "Item,Cost\nRent,900\nFood,300\n"
    result = runner.invoke(app, ["export", str(path), "--format", "json"])
    assert json.loads(result.output)["sheets"][0]["name"] == "Budget"


def test_refusals_exit_non_zero_with_a_sentence(tmp_path: Path):
    path = book(tmp_path)
    assert "No sheet 'Nope'" in runner.invoke(app, ["get", str(path), "Nope!A1"]).output
    bad = tmp_path / "bad.cells"
    bad.write_text('{"version": 2, "sheets": []}')
    result = runner.invoke(app, ["show", str(bad)])
    assert result.exit_code == 1
    assert "version: this is format version 2" in result.output
    assert runner.invoke(app, ["export", str(path), "--format", "xlsx"]).exit_code == 1


def test_version_and_the_plugin():
    about = runner.invoke(app, ["about"]).output
    assert __version__ in about
    assert "Datalayer Cells" in about and "spreadsheet" in about and "cells server" in about
    assert runner.invoke(app, ["version"]).exit_code != 0
    manifest, extension = plugin()
    assert manifest.name == "cells"
    assert manifest.emoji == "🧮"
    assert hasattr(extension, "provide_cli")


# ── The store, the interface and the print view, as `datalayer decks` has them ──


def stored(tmp_path: Path) -> Path:
    """A store holding `q3/budget`."""
    from datalayer_cells.storage import WorkbookStore

    store = tmp_path / "store"
    WorkbookStore(store).put("q3", "budget", Workbook.from_rows([["Rent", 900]], name="Budget").to_json())
    return store


def test_ls_show_delete_over_the_store(tmp_path: Path):
    store = stored(tmp_path)
    listed = runner.invoke(app, ["ls", "--cells-dir", str(store)], env={"COLUMNS": "400"})
    assert listed.exit_code == 0, listed.output
    row = next(line for line in listed.output.splitlines() if "q3/budget" in line)
    assert row.split()[:3] == ["q3/budget", "1", "Budget"]
    assert "Location" in listed.output and str(store / "q3" / "budget.cells") in row
    as_json = json.loads(runner.invoke(app, ["ls", "--cells-dir", str(store), "--json"]).output)
    assert as_json[0]["id"] == "q3/budget" and as_json[0]["workbook"]["sheets"][0]["name"] == "Budget"
    # `show` (and every command taking a workbook) reads a file or a stored id.
    shown = runner.invoke(app, ["show", "q3/budget", "--cells-dir", str(store)])
    assert shown.output.strip() == "Budget\tA1:B1\t2 cells"
    assert json.loads(runner.invoke(app, ["show", "q3/budget", "--cells-dir", str(store), "--json"]).output)["version"] == 1
    assert runner.invoke(app, ["get", "q3/budget", "B1", "--cells-dir", str(store)]).output.strip() == "900"
    assert runner.invoke(app, ["set", "q3/budget", "B1", "950", "--cells-dir", str(store)]).exit_code == 0
    assert Workbook.load(store / "q3" / "budget.cells").read("B1") == [[950]]
    missing = runner.invoke(app, ["show", "nope", "--cells-dir", str(store)])
    assert missing.exit_code == 1 and "no workbook file or stored workbook nope" in missing.output
    assert runner.invoke(app, ["delete", "nope", "--cells-dir", str(store), "--yes"]).exit_code == 1
    assert runner.invoke(app, ["delete", "q3/budget", "--cells-dir", str(store)], input="n\n").exit_code == 1
    deleted = runner.invoke(app, ["delete", "q3/budget", "--cells-dir", str(store), "--yes"])
    assert deleted.exit_code == 0 and "Deleted q3/budget." in deleted.output
    assert f"No workbooks in {store}." in runner.invoke(app, ["ls", "--cells-dir", str(store)]).output


def test_a_file_wins_over_a_stored_id(tmp_path: Path, monkeypatch):
    store = stored(tmp_path)
    monkeypatch.chdir(tmp_path)
    (tmp_path / "q3").mkdir()
    # `q3/budget.cells` names a file here and is an id too (stored as q3/budget.cells.cells).
    WorkbookStore(store).put("q3", "budget.cells", Workbook.from_rows([["stored"]], name="Stored").to_json())
    Workbook.from_rows([["file"]], name="File").save(tmp_path / "q3" / "budget.cells")
    assert runner.invoke(app, ["show", "q3/budget.cells", "--cells-dir", str(store)]).output.startswith("File\t")
    # A file is a workbook by its extension: any other name is read as an id.
    Workbook.from_rows([["file"]], name="File").save(tmp_path / "q3" / "budget")
    assert runner.invoke(app, ["show", "q3/budget", "--cells-dir", str(store)]).output.startswith("Budget\t")


def test_server_opens_a_file_in_place_and_saves_into_it(tmp_path: Path, monkeypatch):
    from fastapi.testclient import TestClient

    path = book(tmp_path)
    captured: dict = {}

    def run(application, **options):
        client = TestClient(application)
        captured["listed"] = client.get("/cells").json()
        record = client.get("/cells/opened/budget").json()
        record["workbook"]["sheets"][0]["rows"]["0"]["cells"]["0"]["v"] = "Line"
        captured["saved"] = client.put("/cells/opened/budget", json={"slug": "budget", "workbook": record["workbook"]})
        captured["refused"] = client.put("/cells/opened/budget", json={"slug": "budget", "workbook": {"version": 2}})
        captured["kept"] = client.delete("/cells/opened/budget")
        captured["config"] = client.get("/config").json()
        captured["options"] = options

    no_kernel(monkeypatch)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr("reactor.host.run_reactor_host", run)
    result = runner.invoke(app, ["server", str(path), "--no-ui", "--no-open", "--user", "Ada", "--cells-dir", str(tmp_path / "store")])
    assert result.exit_code == 0, result.output
    assert "http://127.0.0.1:8798/cells/opened/budget" in result.output
    # Off a terminal, the waiting line is printed once, before the address.
    starting = result.output.index(f"Starting Jupyter in {tmp_path.resolve()}…")
    # The sandbox's line comes once the waiting line is cleared, then the address.
    ready = result.output.index("code sandbox: a Jupyter kernel in")
    assert starting < ready < result.output.index("Datalayer Cells on")
    assert [r["id"] for r in captured["listed"]] == ["opened/budget"]
    assert captured["saved"].status_code == 200
    assert Workbook.load(path).read("A1") == [["Line"]]
    assert captured["refused"].status_code == 422
    assert captured["kept"].status_code == 400 and path.is_file()
    assert captured["config"] == {
        "opened": ["opened/budget"],
        "ai_inference_url": ANY,
        # The agent's code sandbox, in the folder `server` ran in.
        "sandbox": {"url": "/sandbox", "variant": "jupyter-server", "root": str(tmp_path.resolve()), "tools": ["execute_code"]},
        # And its MCP server, with the file tools of the same folder.
        "mcp_server": {
            "url": "/mcp",
            "name": "datalayer-cells",
            "toolsets": ["files"],
            "tools": ["list_files", "read_file", "write_file"],
        },
        # The workbooks' rooms, and who the pages are for each other.
        "sync": {"door": "/api/cells/v1/sync", "kind": "spreadsheet", "user": {"id": "local:ada", "name": "Ada", "color": ANY}},
    }
    assert "The agent's MCP server: http://127.0.0.1:8798/mcp" in result.output
    assert captured["options"]["port"] == 8798


def test_server_without_a_built_interface_serves_the_api(tmp_path: Path, monkeypatch):
    monkeypatch.setattr("datalayer_cells.host.ui_directory", lambda: None)
    no_kernel(monkeypatch)
    monkeypatch.setattr("reactor.host.run_reactor_host", lambda application, **options: None)
    opened: list = []
    monkeypatch.setattr("webbrowser.open", opened.append)
    result = runner.invoke(app, ["server", "--cells-dir", str(tmp_path)])
    assert result.exit_code == 0, result.output
    assert "The interface has not been built" in result.output and opened == []



def test_waiting_for_jupyter_prints_one_plain_line_off_a_terminal(tmp_path: Path):
    import io

    from rich.console import Console

    from datalayer_cells.cli import waiting_for_jupyter

    out = io.StringIO()
    ran = []
    with waiting_for_jupyter(tmp_path, console=Console(file=out, force_terminal=False)):
        ran.append(True)
    assert ran == [True]
    assert out.getvalue() == f"Starting Jupyter in {tmp_path}…\n"


def test_waiting_for_jupyter_animates_on_a_terminal_and_clears_once_ready(tmp_path: Path):
    import io

    from rich.console import Console

    from datalayer_cells.cli import waiting_for_jupyter

    out = io.StringIO()
    console = Console(file=out, force_terminal=True, width=200)
    with waiting_for_jupyter(tmp_path, console=console):
        assert console._live_stack, "the spinner runs while Jupyter starts"
    assert not console._live_stack
    assert f"Starting Jupyter in {tmp_path}…" in out.getvalue()


def test_server_stops_with_the_reason_when_jupyter_does_not_come_up(tmp_path: Path, monkeypatch):
    import reactor.sandbox as sandbox

    class _Late(_Kernel):
        def start(self) -> None:
            raise TimeoutError("Jupyter did not answer within 60s")

    real = sandbox.start_local_sandbox
    monkeypatch.setattr(
        sandbox,
        "start_local_sandbox",
        lambda root, *, host, factory=None: real(root, host=host, factory=lambda _root: _Late()),
    )
    monkeypatch.chdir(tmp_path)
    ran: list = []
    monkeypatch.setattr("reactor.host.run_reactor_host", lambda application, **options: ran.append(options))
    result = runner.invoke(app, ["server", "--no-ui", "--no-open", "--cells-dir", str(tmp_path)])
    assert result.exit_code == 1
    assert "Starting Jupyter in" in result.output
    assert "did not answer within 60s" in result.output and ran == []


def test_server_on_a_reachable_interface_is_refused_a_sandbox(tmp_path: Path, monkeypatch):
    monkeypatch.setattr("reactor.host.run_reactor_host", lambda application, **options: None)
    result = runner.invoke(app, ["server", "--no-ui", "--no-open", "--host", "0.0.0.0", "--cells-dir", str(tmp_path)])
    assert result.exit_code == 1
    assert "loopback" in result.output
    assert "Starting Jupyter" not in result.output

def test_the_api_creates_and_refuses(tmp_path: Path):
    from fastapi.testclient import TestClient

    from datalayer_cells.host import create_app

    client = TestClient(create_app(with_ui=False, cells_dir=tmp_path))
    made = client.post("/cells", json={"slug": "new", "workbook": Workbook.from_rows([[1]]).to_json()})
    assert made.status_code == 201 and (tmp_path / "new.cells").is_file()
    assert client.post("/cells", json={"slug": "../x", "workbook": {}}).status_code == 400
    # A creation that must not replace: refused, and what is there is kept.
    again = {"slug": "new", "workbook": Workbook.from_rows([[2]]).to_json()}
    refused = client.post("/cells", json=again, headers={"If-None-Match": "*"})
    assert refused.status_code == 409 and "already" in refused.json()["detail"]
    assert client.get("/cells/new").json()["workbook"] == Workbook.from_rows([[1]]).to_json()
    other = {**again, "slug": "other"}
    assert client.post("/cells", json=other, headers={"If-None-Match": "*"}).status_code == 201
    assert client.get("/cells/nope").status_code == 404
    assert client.delete("/cells/new").status_code == 204 and not (tmp_path / "new.cells").exists()


def test_pdf_and_collage_through_a_mocked_print_view(tmp_path: Path, monkeypatch):
    """The browser is mocked, as decks' tests leave it out: what reaches the page, and what is written."""
    import contextlib
    import io as _io

    from PIL import Image

    import datalayer_cells.cli as cli

    path = book(tmp_path)
    seen: dict = {}

    class Element:
        def screenshot(self) -> bytes:
            # A sheet as the print view captures it: a 40 × 20 drawing in a
            # window-wide block of background, which the collage crops away.
            shot = Image.new("RGB", (400, 200), "white")
            shot.paste(Image.new("RGB", (40, 20), "red"), (32, 32))
            out = _io.BytesIO()
            shot.save(out, "PNG")
            return out.getvalue()

    class Page:
        def pdf(self, path: str, **options) -> None:
            Path(path).write_bytes(b"%PDF-1.4 /Type /Page\n/Type /Page\n/Type /Pages")
            seen["pdf"] = options

        def query_selector_all(self, selector: str) -> list:
            return [Element(), Element(), Element()]

    @contextlib.contextmanager
    def view(workbook, cells_dir, sheet, theme, mode, wait, scale=1.0):
        seen["view"] = (Path(workbook).name, sheet, theme, mode)
        yield Page()

    monkeypatch.setattr(cli, "_print_view", view)
    result = runner.invoke(app, ["pdf", str(path), "--sheet", "Budget", "--mode", "dark", "--max-pages", "1"])
    assert result.exit_code == 1, result.output
    assert f"{tmp_path / 'budget.pdf'}: 2 pages" in result.output and "Over the limit of 1 pages." in result.output
    assert seen["view"] == ("budget.cells", "Budget", None, "dark")
    assert seen["pdf"]["prefer_css_page_size"] is True

    result = runner.invoke(app, ["collage", str(path), "--gap", "10"])
    assert result.exit_code == 0, result.output
    assert "3 sheets, 2 × 2" in result.output
    with Image.open(tmp_path / "budget-collage.png") as made:
        assert made.size == (2 * 40 + 3 * 10, 2 * 20 + 3 * 10)
        assert made.getpixel((10, 10)) == (255, 0, 0)
    assert (tmp_path / "budget-collage.pdf").read_bytes().startswith(b"%PDF")


def test_the_collage_crops_a_capture_to_its_drawing():
    from PIL import Image

    from datalayer_cells.cli import _trim

    dark = Image.new("RGB", (300, 100), (13, 17, 23))
    dark.paste(Image.new("RGB", (10, 5), "white"), (20, 30))
    assert _trim(dark).size == (10, 5)
    # Nothing drawn: the capture is kept as it is.
    assert _trim(Image.new("RGB", (30, 10), "white")).size == (30, 10)


def test_new_creates_a_workbook_with_a_table_and_a_chart_as_a_file_or_in_the_store(tmp_path: Path):
    path = tmp_path / "budget.cells"
    made = runner.invoke(app, ["new", str(path), "--sheet", "Summary", "--sheet", "Data"])
    assert made.exit_code == 0, made.output
    assert made.output.strip() == f"Created {path}: 2 sheets, Summary, Data."
    assert Workbook.load(path).sheet_names == ["Summary", "Data"]
    assert runner.invoke(app, ["show", str(path)]).output.splitlines() == ["Summary\tA1:D8\t32 cells", "Data\tempty\t0 cells"]
    # A table to start from: six months, a profit by formula, totals, and a column chart of it.
    started = Workbook.load(path)
    assert started.read("A1:C2") == [["Month", "Revenue", "Costs"], ["January", 12400, 8100]]
    assert started.formulas("D2:D2") == [["=B2-C2"]] and started.formulas("B8:B8") == [["=SUM(B2:B7)"]]
    [chart] = started.charts("Summary")
    assert chart["type"] == "column" and chart["title"] == "Revenue and costs"
    again = runner.invoke(app, ["new", str(path)])
    assert again.exit_code == 1 and "There is a file" in again.output

    store = tmp_path / "store"
    made = runner.invoke(app, ["new", "q3/budget", "--cells-dir", str(store)])
    assert made.exit_code == 0, made.output
    assert made.output.replace("\n", "").strip() == f"Created q3/budget in {store / 'q3' / 'budget.cells'}: 1 sheets, Sheet1."
    assert Workbook.load(store / "q3" / "budget.cells").sheet_names == ["Sheet1"]
    assert "q3/budget" in runner.invoke(app, ["ls", "--cells-dir", str(store)]).output
    # What `new` makes, `set` fills.
    assert runner.invoke(app, ["set", "q3/budget", "A1", "Rent", "900", "--cells-dir", str(store)]).exit_code == 0
    again = runner.invoke(app, ["new", "q3/budget", "--cells-dir", str(store)])
    assert again.exit_code == 1 and "There is a stored workbook q3/budget already." in again.output


def test_new_refuses_a_bad_id_a_bad_sheet_or_a_missing_directory(tmp_path: Path):
    store = ["--cells-dir", str(tmp_path)]
    bad_id = runner.invoke(app, ["new", "Q3 Budget", *store])
    assert bad_id.exit_code == 1 and "is not a store id" in bad_id.output
    for sheets in (["a/b"], ["Data", "data"], [""]):
        options = [part for name in sheets for part in ("--sheet", name)]
        refused = runner.invoke(app, ["new", "x", *options, *store])
        assert refused.exit_code == 1, sheets
    assert not list(tmp_path.iterdir())
    missing = runner.invoke(app, ["new", str(tmp_path / "nope" / "x.cells")])
    assert missing.exit_code == 1 and "There is no directory" in missing.output


def test_the_print_query_and_the_collage_grid():
    import typer

    from datalayer_cells.cli import _collage_columns, _print_query

    assert _print_query(None, None, None) == "mode=light"
    assert _print_query("Q3 Budget", "agent", "dark") == "sheet=Q3+Budget&theme=agent&mode=dark"
    assert [_collage_columns(n, None) for n in (1, 4, 5, 10)] == [1, 2, 3, 4]
    assert _collage_columns(10, 5) == 5
    try:
        _collage_columns(3, 0)
    except typer.BadParameter:
        pass
    else:
        raise AssertionError("--columns 0 is refused")


def test_the_plugin_adds_the_group_and_keeps_the_house_style():
    import typer
    from reactor.cli import help_style_violations

    manifest, extension = plugin()
    host = typer.Typer(name="datalayer")
    host.command("other", help="Do the other thing.")(lambda: None)
    extension.provide_cli(host)
    result = runner.invoke(host, ["cells", "--help"])
    assert result.exit_code == 0
    for command in ("charts", "collage", "delete", "export", "get", "ls", "new", "pdf", "server", "set", "show", "about"):
        assert command in result.output and command in manifest.description
    assert help_style_violations(host) == []
    # Listed alphabetically, as the reactor's Typer lists them.
    import click
    from typer.main import get_command

    group = get_command(app)
    names = group.list_commands(click.Context(group))
    assert names == sorted(names) and "ls" in names


def test_a_workbook_address_answers_the_page_or_the_json_never_cached_as_one(tmp_path: Path):
    """A browser that cached the page it navigated to answered the app's fetch of the JSON with it."""
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from datalayer_cells.api import build_cells_router
    from datalayer_cells.storage import WorkbookStore

    index = tmp_path / "index.html"
    index.write_text("<!doctype html><title>Cells</title>")
    store = WorkbookStore(tmp_path / "store")
    store.put("", "c1", {"version": 1, "sheets": [{"id": "s1", "name": "Sheet1", "rows": {}}], "styles": [{}]})
    app = FastAPI()
    app.include_router(build_cells_router(store, index))
    client = TestClient(app)
    page = client.get("/cells/c1", headers={"accept": "text/html,*/*;q=0.8"})
    assert page.text.startswith("<!doctype html>")
    assert page.headers["vary"] == "Accept" and page.headers["cache-control"] == "no-cache"
    data = client.get("/cells/c1", headers={"accept": "application/json"})
    assert data.json()["id"] == "c1" and data.headers["vary"] == "Accept"


def test_the_interface_creates_the_workbook_cells_new_writes():
    """``src/embed/starterWorkbook.json``, what *New workbook* posts and the embed shows, is ``starter_workbook`` on Sheet1."""
    from datalayer_cells.cli import starter_workbook

    written = json.loads((Path(__file__).resolve().parents[2] / "src" / "embed" / "starterWorkbook.json").read_text())
    assert written == starter_workbook("Sheet1").to_json()


def test_a_workbook_is_a_cells_file_and_the_old_name_is_not_read(tmp_path: Path):
    store = tmp_path / "store"
    data = Workbook.from_rows([["Rent", 900]], name="Budget").to_json()
    record = WorkbookStore(store).put("q3", "budget", data)
    assert record.path == store / "q3" / "budget.cells"
    # A file under the old name is not a workbook of the store, and not opened as a file.
    old = store / "old.cells.json"
    old.write_text(json.dumps(data), encoding="utf-8")
    assert [r.id for r in WorkbookStore(store).list()] == ["q3/budget"]
    with pytest.raises(WorkbookNotFound):
        WorkbookStore(store).get("old")
    refused = runner.invoke(app, ["show", str(old)])
    assert refused.exit_code == 1 and "is not a workbook file" in refused.output.replace("\n", " ")


def test_migrate_renames_the_old_files_once_and_overwrites_nothing(tmp_path: Path):
    store = tmp_path / "store"
    (store / "q3").mkdir(parents=True)
    data = json.dumps(Workbook.from_rows([["Rent", 900]], name="Budget").to_json())
    (store / "solo.cells.json").write_text(data, encoding="utf-8")
    (store / "q3" / "budget.cells.json").write_text(data, encoding="utf-8")
    (store / "kept.cells").write_text(data, encoding="utf-8")

    dry = runner.invoke(app, ["migrate", "--cells-dir", str(store), "--dry-run"])
    assert dry.exit_code == 0 and "2 workbooks would be renamed." in dry.output
    assert (store / "solo.cells.json").is_file() and not (store / "solo.cells").exists()

    done = runner.invoke(app, ["migrate", "--cells-dir", str(store)])
    assert done.exit_code == 0 and "2 workbooks renamed." in done.output
    assert sorted(r.id for r in WorkbookStore(store).list()) == ["kept", "q3/budget", "solo"]
    assert (store / "solo.cells").read_text(encoding="utf-8") == data
    assert not list(store.rglob("*.cells.json"))

    again = runner.invoke(app, ["migrate", "--cells-dir", str(store)])
    assert again.exit_code == 0 and "0 workbooks renamed." in again.output

    # A name taken already stops the command before anything is renamed.
    (store / "kept.cells.json").write_text(data, encoding="utf-8")
    (store / "other.cells.json").write_text(data, encoding="utf-8")
    stopped = runner.invoke(app, ["migrate", "--cells-dir", str(store)])
    assert stopped.exit_code == 1 and "Nothing was renamed." in stopped.output.replace("\n", " ")
    assert (store / "other.cells.json").is_file() and not (store / "other.cells").exists()
    assert migrate_store(tmp_path / "nowhere") == []
