# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""``datalayer cells``: serve, read, write and print Cells workbooks from a terminal.

Two doors to the same commands, as Datalayer's other packages have:
installed beside the Datalayer CLI, the ``cells`` group joins the
``datalayer`` command through the ``datalayer.cli`` entry point; on its own,
``cells`` runs it. The commands follow ``datalayer decks``'.

    datalayer cells server                              # the API and the interface, one origin
    datalayer cells server budget.cells            # open one workbook, saved in place
    datalayer cells pdf budget.cells              # its print view saved as budget.pdf
    datalayer cells collage budget.cells          # every sheet on one page: PNG and PDF
    datalayer cells ls                                 # what the store holds
    datalayer cells new budget.cells --sheet Summary --sheet Data  # a table and its chart
    datalayer cells new q3/budget                      # a table and its chart, in the store
    datalayer cells show budget.cells             # the sheets and their used ranges
    datalayer cells delete <id>
    datalayer cells get budget.cells 'Summary!A1:C4'
    datalayer cells set budget.cells B2 12 '=B1*2'
    datalayer cells export budget.cells --sheet Summary --format csv
    datalayer cells charts ls budget.cells

Every command that takes a workbook takes a file or the id of a workbook in
the store (``~/.datalayer/cells``, ``$DATALAYER_CELLS_DIR`` or
``--cells-dir``): an existing file wins.
"""

from __future__ import annotations

import csv
import io
import json
import re
import socket
import threading
import time
import webbrowser
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import TYPE_CHECKING, Any, Iterator, List, Optional
from urllib.parse import quote, urlencode

import typer
from reactor import PluginManifest
from reactor.cli import Typer

from .__version__ import __version__

if TYPE_CHECKING:
    from rich.console import Console
from .format import FormatError
from .storage import (
    LEGACY_SUFFIX,
    SUFFIX,
    InvalidWorkbookId,
    WorkbookNotFound,
    WorkbookStore,
    file_slug,
    migrate_store,
    split_id,
)
from .workbook import Workbook, check_sheet_name, column_letters, parse_input

app = Typer(
    name="cells",
    help="Serve, read, write and print Datalayer Cells workbooks (.cells).",
    no_args_is_help=True,
    pretty_exceptions_show_locals=False,
)

DEFAULT_PORT = 8798

_WORKBOOK_ARGUMENT = typer.Argument(..., help="A workbook file, or the id of a workbook in the store.")
_CELLS_DIR_OPTION = typer.Option(
    None, "--cells-dir", help="Where workbooks are stored (else $DATALAYER_CELLS_DIR, else ~/.datalayer/cells)."
)


def _fail(message: str) -> typer.Exit:
    typer.secho(message, fg=typer.colors.RED, err=True)
    return typer.Exit(1)


def _resolve(workbook: str, cells_dir: Optional[Path]) -> tuple[Path, Optional[str]]:
    """A file (``budget.cells``) or a store id (``q3/budget``): its path, and its id if stored."""
    path = Path(workbook).expanduser()
    if path.name.endswith(LEGACY_SUFFIX):
        raise _fail(
            f"{path} is not a workbook file: a workbook is a {SUFFIX} file "
            f"(`datalayer cells migrate` renames the {LEGACY_SUFFIX} files of the store)."
        )
    # A file is a workbook by its extension: any other name is a store id.
    if path.name.endswith(SUFFIX) and path.is_file():
        return path.resolve(), None
    try:
        return WorkbookStore(cells_dir).path(workbook), workbook.strip("/")
    except (InvalidWorkbookId, WorkbookNotFound):
        raise _fail(f"There is no workbook file or stored workbook {workbook}.") from None


def _load(workbook: str, cells_dir: Optional[Path] = None) -> tuple[Workbook, Path]:
    path, _ = _resolve(workbook, cells_dir)
    try:
        return Workbook.load(path), path
    except (OSError, FormatError) as error:
        raise _fail(f"Cannot read {path}: {error}") from error


def _show(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, dict):
        return str(value.get("error"))
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    return str(value)


def _summary(data: dict[str, Any]) -> list[str]:
    """One line a sheet: its name, the range it uses, how many cells it holds."""
    lines = []
    for sheet in data["sheets"]:
        rows = [int(r) for r in sheet["rows"]]
        cols = [int(c) for row in sheet["rows"].values() for c in row["cells"]]
        used = f"A1:{column_letters(max(cols))}{max(rows) + 1}" if rows and cols else "empty"
        count = sum(len(row["cells"]) for row in sheet["rows"].values())
        lines.append(f"{sheet['name']}\t{used}\t{count} cells")
    return lines


# ── The store and the interface ───────────────────────────────────────────


#: The animated character beside the waiting line (one of rich's spinners).
WAITING_SPINNER = "runner"


def starting_jupyter_message(folder: Path) -> str:
    """The line shown while Jupyter starts, naming the folder its kernel runs in."""
    return f"Starting Jupyter in {folder}…"


@contextmanager
def waiting_for_jupyter(folder: Path, console: Optional["Console"] = None) -> Iterator[None]:
    """Show that Jupyter is starting until the block ends.

    On a terminal, an animated character runs beside the line, which is
    cleared once Jupyter answers (or fails); elsewhere (a pipe, a log, CI)
    the line is printed once, plain.
    """
    from rich.console import Console

    console = console or Console(stderr=True)
    message = starting_jupyter_message(folder)
    if not console.is_terminal:
        console.print(message, highlight=False, markup=False, soft_wrap=True)
        yield
        return
    with console.status(message, spinner=WAITING_SPINNER):
        yield


@contextmanager
def _serving_sandbox(host: str) -> Iterator[Any]:
    """The agent's code sandbox for as long as the command serves, its start waited for.

    ``reactor.sandbox.serving_sandbox`` with :func:`waiting_for_jupyter`
    around the start only: the sandbox's ready line is printed once the
    waiting line is cleared, since a line printed while the animation runs
    is erased with it. Jupyter that does not answer within reactor's
    ``STARTUP_TIMEOUT`` ends the command with the reason (exit code 1), as
    does an interface refused a sandbox (then without the waiting line).
    """
    from reactor.sandbox import SANDBOX_TOOLS, SandboxUnavailable, is_loopback, start_local_sandbox

    folder = Path.cwd().resolve()
    try:
        with waiting_for_jupyter(folder) if is_loopback(host) else nullcontext():
            sandbox = start_local_sandbox(folder, host=host)
    except SandboxUnavailable as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error
    typer.secho(
        f"The agent's code sandbox: a Jupyter kernel in {sandbox.root} (tools: {', '.join(SANDBOX_TOOLS)})",
        fg=typer.colors.GREEN,
        err=True,
    )
    try:
        yield sandbox
    finally:
        sandbox.stop()


@app.command()
def server(
    workbook: Optional[str] = typer.Argument(None, help="A workbook file or stored id to open."),
    port: int = typer.Option(DEFAULT_PORT, help="Port to listen on."),
    host: str = typer.Option("127.0.0.1", help="Interface to bind."),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
    state_dir: Optional[Path] = typer.Option(
        None,
        "--state-dir",
        envvar="DATALAYER_CELLS_STATE_DIR",
        help="Where the rooms are kept (else $DATALAYER_CELLS_STATE_DIR, else with the workbooks).",
    ),
    ui: bool = typer.Option(True, "--ui/--no-ui", help="Serve the built interface at /."),
    open_browser: bool = typer.Option(True, "--open/--no-open", help="Open the interface in a browser."),
    reload: bool = typer.Option(False, "--reload", help="Reload on code changes (development)."),
    user: Optional[str] = typer.Option(
        None,
        "--user",
        help="The name pages editing one workbook show for each other; $DATALAYER_CELLS_USER, else your user name.",
    ),
) -> None:
    """Serve the workbooks API and the Cells interface, optionally opening one workbook.

    A workbook file opened here stays where it is: the interface saves into it.
    The agent beside the workbooks gets a code sandbox: a Jupyter kernel on
    this machine, working in the folder the command runs in; and an MCP
    server at /mcp whose tools list, read and write the files of that folder.

    A workbook open in several windows is edited in all of them at once: each
    shows the others' cells and selections. There are no accounts: whoever
    reaches this port (this machine only, unless --host says otherwise) can
    open and edit every workbook.
    """
    from reactor.host import run_reactor_host
    from reactor_mcp_server import local_mcp_line

    from .host import create_app, ui_directory

    if ui and ui_directory() is None:
        typer.secho(
            "The interface has not been built: only the API will be served.\n"
            "Build it with `make build-app` in the datalayer_cells checkout.",
            fg=typer.colors.YELLOW,
            err=True,
        )
        ui = False

    opened: dict[str, Path] = {}
    identifier = ""
    if workbook is not None:
        path, stored = _resolve(workbook, cells_dir)
        try:
            Workbook.load(path)
        except (OSError, FormatError) as error:
            raise typer.BadParameter(f"Cannot read {path}: {error}", param_hint="WORKBOOK") from error
        identifier = stored or f"opened/{file_slug(path)}"
        if stored is None:
            opened[identifier] = path

    url = f"http://{host}:{port}/" + (f"cells/{identifier}" if identifier else "")
    # Before the host listens: a sandbox that cannot start ends the command.
    with _serving_sandbox(host) as sandbox:
        # The agent's MCP server works in the sandbox's folder: loopback only, as it.
        application = create_app(
            with_ui=ui,
            cells_dir=cells_dir,
            opened=opened,
            state_dir=state_dir,
            sandbox=sandbox,
            files_root=sandbox.root,
            user=user,
        )
        typer.secho(local_mcp_line(application.state.mcp_host, f"http://{host}:{port}"), fg=typer.colors.GREEN, err=True)
        typer.secho(f"Datalayer Cells on {url}", fg=typer.colors.GREEN, err=True)
        if open_browser and ui:
            # Best effort: a headless machine simply has no browser to open.
            try:
                webbrowser.open(url)
            except Exception:  # noqa: BLE001
                pass
        run_reactor_host(application, host=host, port=port, reload=reload)


@app.command("ls")
def list_workbooks(
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
    as_json: bool = typer.Option(False, "--json", help="Machine-readable output."),
) -> None:
    """List the workbooks in the store, one per line."""
    store = WorkbookStore(cells_dir)
    records = store.list()
    if as_json:
        typer.echo(json.dumps([r.to_dict() for r in records], indent=2))
        return
    if not records:
        typer.echo(
            f"No workbooks in {store.directory}. Make one with `datalayer cells new`, "
            "save one from `datalayer cells server`, or have an agent write one."
        )
        return
    from rich.console import Console
    from rich.table import Table

    table = Table(box=None, header_style="bold", pad_edge=False)
    table.add_column("Workbook", style="cyan", no_wrap=True)
    table.add_column("Sheets", justify="right")
    table.add_column("Names")
    table.add_column("Location", style="dim", overflow="fold")
    for record in records:
        sheets = record.workbook.get("sheets", [])
        names = ", ".join(sheet.get("name", "") for sheet in sheets)
        table.add_row(record.id, str(len(sheets)), names, str(store.path(record.id)))
    Console().print(table)


STARTER_ROWS: list[list[Any]] = [
    ["Month", "Revenue", "Costs", "Profit"],
    ["January", 12400, 8100, "=B2-C2"],
    ["February", 13900, 8600, "=B3-C3"],
    ["March", 15200, 9300, "=B4-C4"],
    ["April", 14800, 9100, "=B5-C5"],
    ["May", 16900, 9800, "=B6-C6"],
    ["June", 18300, 10400, "=B7-C7"],
    ["Total", "=SUM(B2:B7)", "=SUM(C2:C7)", "=SUM(D2:D7)"],
]


def starter_workbook(sheet: str) -> Workbook:
    """A workbook to start from: a table of six months on ``sheet``, and a column chart of it.

    The interface's *New workbook* creates the same: ``src/embed/starterWorkbook.json`` is this
    workbook on Sheet1, and a test keeps the two equal."""
    created = Workbook.from_rows([], name=sheet)
    created.write("A1", STARTER_ROWS)
    created.style("A1:D1", {"bold": True})
    created.style("A8:D8", {"bold": True})
    quoted = sheet.replace("'", "''")
    created.add_chart("column", f"'{quoted}'!A1:C7", "F2:M18", title="Revenue and costs")
    return created


@app.command()
def new(
    workbook: str = typer.Argument(
        ...,
        help=(
            "The workbook to create: a file (a name ending in .cells, budget.cells) "
            "or an id in the store, `collection/slug` or `slug`."
        ),
    ),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
    sheets: Optional[List[str]] = typer.Option(
        None, "--sheet", help="A sheet's name; repeat the option for several (else one sheet, Sheet1)."
    ),
) -> None:
    """Create a workbook, as a file or in the store: a table and its chart to start from.

    The first sheet holds a half-year of revenue and costs, a profit column
    computed by formulas, and a column chart of the two. An existing file or
    stored workbook is refused, never replaced.
    """
    names = sheets or ["Sheet1"]
    try:
        check_sheet_name(names[0])
        created = starter_workbook(names[0])
        for name in names[1:]:
            created.add_sheet(name)
    except ValueError as error:
        raise _fail(str(error)) from error
    if workbook.endswith(SUFFIX):
        path = Path(workbook).expanduser().resolve()
        if path.exists():
            raise _fail(f"There is a file {path} already.")
        if not path.parent.is_dir():
            raise _fail(f"There is no directory {path.parent}.")
        created.save(path)
        typer.echo(f"Created {path}: {len(names)} sheets, {', '.join(names)}.")
        return
    store = WorkbookStore(cells_dir)
    try:
        store.path(workbook)
    except InvalidWorkbookId:
        raise _fail(
            f"{workbook} is not a store id (lowercase letters, digits, '.', '_' and '-', "
            "`collection/slug` or `slug`), nor a file name ending in .cells."
        ) from None
    except WorkbookNotFound:
        pass
    else:
        raise _fail(f"There is a stored workbook {workbook} already.")
    record = store.put(*split_id(workbook), created.to_json())
    typer.echo(f"Created {record.id} in {store.path(record.id)}: {len(names)} sheets, {', '.join(names)}.")


@app.command()
def show(
    workbook: str = _WORKBOOK_ARGUMENT,
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
    as_json: bool = typer.Option(False, "--json", help="The whole workbook as JSON."),
) -> None:
    """Show the sheets of a workbook and the range each one uses."""
    wb, _ = _load(workbook, cells_dir)
    data = wb.to_json()
    if as_json:
        typer.echo(json.dumps(data, indent=2, ensure_ascii=False))
        return
    for line in _summary(data):
        typer.echo(line)


@app.command()
def delete(
    workbook_id: str = typer.Argument(..., help="The workbook's id in the store, `collection/slug` or `slug`."),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
    yes: bool = typer.Option(False, "--yes", "-y", help="Do not ask."),
) -> None:
    """Delete a workbook from the store, irreversibly."""
    store = WorkbookStore(cells_dir)
    try:
        store.path(workbook_id)
    except (InvalidWorkbookId, WorkbookNotFound):
        raise _fail(f"There is no stored workbook {workbook_id}.") from None
    if not yes and not typer.confirm(f"Delete {workbook_id}?"):
        raise typer.Exit(code=1)
    store.delete(workbook_id)
    typer.echo(f"Deleted {workbook_id}.")


# ── The print view: pdf and collage ───────────────────────────────────────


@app.command()
def migrate(
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
    dry_run: bool = typer.Option(False, "--dry-run", help="Say what would be renamed, and rename nothing."),
) -> None:
    """Rename the store's .cells.json files to .cells: the content is not touched.

    Every workbook of the store and of its collections. Run again, it finds
    nothing to rename. A file whose .cells name is taken already stops the
    command before anything is renamed.
    """
    try:
        renames = migrate_store(cells_dir, dry_run=dry_run)
    except FileExistsError as error:
        raise _fail(f"Nothing was renamed. {error}") from error
    for path, target in renames:
        typer.echo(f"{path} -> {target.name}")
    done = "would be renamed" if dry_run else "renamed"
    typer.echo(f"{len(renames)} workbook{'' if len(renames) == 1 else 's'} {done}.")


def _print_query(sheet: Optional[str], theme: Optional[str], mode: Optional[str]) -> str:
    """The print view's query: the sheet (every sheet when none), the theme and colour mode."""
    chosen = {"sheet": sheet, "theme": theme, "mode": mode or "light"}
    return urlencode({key: value for key, value in chosen.items() if value})


def _stem(path: Path) -> Path:
    """``budget.cells`` → ``budget``, beside it."""
    name = path.name
    return path.with_name(name[: -len(SUFFIX)] if name.endswith(SUFFIX) else path.stem)


def _pdf_pages(path: Path) -> int:
    """The number of pages of a PDF, counted from its page objects."""
    return len(re.findall(rb"/Type\s*/Page[^s]", path.read_bytes()))


@contextmanager
def _print_view(
    workbook: str,
    cells_dir: Optional[Path],
    sheet: Optional[str],
    theme: Optional[str],
    mode: Optional[str],
    wait: float,
    scale: float = 1.0,
) -> Iterator[Any]:
    """A headless Chromium page on the workbook's print view, served on a free local port."""
    import uvicorn

    from .host import create_app, ui_directory

    try:
        from playwright.sync_api import sync_playwright
    except ImportError as error:
        raise typer.BadParameter(
            "Playwright is needed: pip install 'datalayer_cells[pdf]' && playwright install chromium"
        ) from error
    if ui_directory() is None:
        raise typer.BadParameter("The interface has not been built: build it with `make build-app` in the checkout.")
    wb, path = _load(workbook, cells_dir)
    if sheet is not None and sheet.lower() not in [name.lower() for name in wb.sheet_names]:
        raise typer.BadParameter(f"No sheet '{sheet}'; the workbook has {', '.join(wb.sheet_names)}.")

    identifier = f"opened/{file_slug(path)}"
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    application = create_app(with_ui=True, cells_dir=cells_dir, opened={identifier: path})
    server = uvicorn.Server(uvicorn.Config(application, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        deadline = time.time() + 30
        while not server.started:
            if time.time() > deadline or not thread.is_alive():
                raise _fail("The print view's server did not start.")
            time.sleep(0.1)
        url = f"http://127.0.0.1:{port}/cells/{quote(identifier)}/print?{_print_query(sheet, theme, mode)}"
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            page = browser.new_page(viewport={"width": 1600, "height": 1000}, device_scale_factor=scale)
            # The print view opens the browser's print dialog once ready: not here.
            page.add_init_script("window.print = () => {}")
            page.goto(url, wait_until="networkidle")
            page.wait_for_selector(".cells-print[data-ready='true']", timeout=60_000)
            page.wait_for_timeout(wait * 1000)
            yield page
            browser.close()
    finally:
        server.should_exit = True
        thread.join(timeout=10)


_SHEET_OPTION = typer.Option(None, "--sheet", help="One sheet, by name (else every sheet).")
_THEME_OPTION = typer.Option(None, help="Theme variant of primer-addons, e.g. datalayer or agent.")
_MODE_OPTION = typer.Option(None, help="Colour mode: light or dark (else light).")
_WAIT_OPTION = typer.Option(2.0, help="Seconds to let the grids and charts draw before capturing.")


@app.command()
def pdf(
    workbook: str = _WORKBOOK_ARGUMENT,
    output: Optional[Path] = typer.Option(
        None, "--output", "-o", help="The PDF to write (else the workbook's name with .pdf, beside it)."
    ),
    sheet: Optional[str] = _SHEET_OPTION,
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
    theme: Optional[str] = _THEME_OPTION,
    mode: Optional[str] = _MODE_OPTION,
    max_pages: Optional[int] = typer.Option(None, "--max-pages", help="Fail when the PDF has more pages than this."),
    wait: float = _WAIT_OPTION,
) -> None:
    """Export a workbook to PDF from its print view, each sheet from a new page.

    Needs the pdf extra: pip install 'datalayer_cells[pdf]' && playwright install chromium.
    """
    path, _ = _resolve(workbook, cells_dir)
    target = (output or Path(f"{_stem(path)}.pdf")).resolve()
    with _print_view(str(path), cells_dir, sheet, theme, mode, wait) as page:
        page.pdf(path=str(target), prefer_css_page_size=True, print_background=True)
    pages = _pdf_pages(target)
    typer.echo(f"{target}: {pages} pages")
    if max_pages is not None and pages > max_pages:
        raise _fail(f"Over the limit of {max_pages} pages.")


def _collage_columns(count: int, columns: Optional[int]) -> int:
    """The grid's width: the columns asked, else the smallest square that holds every sheet."""
    if columns is not None:
        if columns < 1:
            raise typer.BadParameter("--columns must be at least 1.")
        return columns
    width = 1
    while width * width < count:
        width += 1
    return width


def _trim(shot: Any) -> Any:
    """A sheet's capture cropped to what it draws.

    The print view's sheet is a block as wide as the window: a small sheet's
    capture is mostly the page's background to its right and below. Whatever
    has the colour of the top-left pixel around the content goes; the
    collage's ``gap`` spaces what is left.
    """
    from PIL import Image, ImageChops

    box = ImageChops.difference(shot, Image.new(shot.mode, shot.size, shot.getpixel((0, 0)))).getbbox()
    return shot.crop(box) if box else shot


@app.command()
def collage(
    workbook: str = _WORKBOOK_ARGUMENT,
    png: Optional[Path] = typer.Option(None, "--png", help="The PNG to write (else <workbook>-collage.png, beside it)."),
    pdf_path: Optional[Path] = typer.Option(
        None, "--pdf", help="The one-page PDF to write (else <workbook>-collage.pdf, beside it)."
    ),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
    columns: Optional[int] = typer.Option(None, help="Sheets per row (else the smallest square grid)."),
    gap: int = typer.Option(32, help="Pixels between sheets and around them."),
    scale: float = typer.Option(1.0, help="Device pixel ratio of each sheet's capture (2 for a sharper collage)."),
    theme: Optional[str] = _THEME_OPTION,
    mode: Optional[str] = _MODE_OPTION,
    wait: float = _WAIT_OPTION,
) -> None:
    """Put every sheet of a workbook on one page, as a PNG and a one-page PDF in a grid.

    Each sheet is cropped to what it draws, its title and its cells.

    Needs the pdf extra: pip install 'datalayer_cells[pdf]' && playwright install chromium.
    """
    try:
        from PIL import Image
    except ImportError as error:
        raise typer.BadParameter("Pillow is needed: pip install 'datalayer_cells[pdf]'") from error

    path, _ = _resolve(workbook, cells_dir)
    stem = _stem(path)
    png_target = (png or Path(f"{stem}-collage.png")).resolve()
    pdf_target = (pdf_path or Path(f"{stem}-collage.pdf")).resolve()
    with _print_view(str(path), cells_dir, None, theme, mode, wait, scale) as page:
        sheets = page.query_selector_all(".cells-print-sheet")
        if not sheets:
            raise typer.BadParameter("The print view drew no sheet.", param_hint="WORKBOOK")
        shots = [_trim(Image.open(io.BytesIO(sheet.screenshot())).convert("RGB")) for sheet in sheets]
    width = max(shot.width for shot in shots)
    height = max(shot.height for shot in shots)
    across = _collage_columns(len(shots), columns)
    down = -(-len(shots) // across)
    canvas = Image.new("RGB", (across * width + (across + 1) * gap, down * height + (down + 1) * gap), "white")
    for index, shot in enumerate(shots):
        x = gap + (index % across) * (width + gap)
        y = gap + (index // across) * (height + gap)
        canvas.paste(shot, (x, y))
    canvas.save(png_target)
    canvas.save(pdf_target, "PDF", resolution=96.0)
    typer.echo(f"{png_target}: {len(shots)} sheets, {across} × {down}")
    typer.echo(f"{pdf_target}: 1 page")


# ── Values, formulas and charts ───────────────────────────────────────────


@app.command()
def get(
    workbook: str = _WORKBOOK_ARGUMENT,
    ref: str = typer.Argument(..., help="The range to read, Summary!A1:C4."),
    formulas: bool = typer.Option(False, "--formulas", help="Show formulas as typed."),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
) -> None:
    """Print the values (or formulas) of a range, tab-separated."""
    wb, _ = _load(workbook, cells_dir)
    try:
        rows = wb.read(ref)
        typed = wb.formulas(ref) if formulas else None
    except (KeyError, ValueError) as error:
        raise _fail(str(error).strip('"')) from error
    for r, row in enumerate(rows):
        typer.echo("\t".join(typed[r][c] or _show(v) if typed else _show(v) for c, v in enumerate(row)))


@app.command(name="set")
def set_(
    workbook: str = _WORKBOOK_ARGUMENT,
    ref: str = typer.Argument(..., help="The first cell to write, B2."),
    values: List[str] = typer.Argument(..., help="Values for a row from REF, typed as in a cell: 12, TRUE, =A1*2, 'text."),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
) -> None:
    """Write a row of values from a cell, as typing them would, and save."""
    wb, path = _load(workbook, cells_dir)
    row: list[Any] = []
    for text in values:
        parsed = parse_input(text)
        row.append(f"={parsed['f']}" if "f" in parsed else parsed.get("v"))
    try:
        wb.write(ref, [row])
    except (KeyError, ValueError) as error:
        raise _fail(str(error).strip('"')) from error
    wb.save(path)
    typer.echo(f"Wrote {len(row)} cell(s) from {ref}.")


@app.command()
def export(
    workbook: str = _WORKBOOK_ARGUMENT,
    sheet: Optional[str] = typer.Option(None, help="The sheet to export (the first by default)."),
    format: str = typer.Option("csv", help="csv or json."),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
) -> None:
    """Print a sheet as CSV (values) or the workbook as canonical JSON."""
    wb, _ = _load(workbook, cells_dir)
    if format == "json":
        typer.echo(json.dumps(wb.to_json(), indent=2))
        return
    if format != "csv":
        raise _fail(f"No export format '{format}': csv or json.")
    data = wb.to_json()
    names = [s["name"] for s in data["sheets"]]
    chosen = sheet or names[0]
    match = [s for s in data["sheets"] if s["name"].lower() == chosen.lower()]
    if not match:
        raise _fail(f"No sheet '{chosen}'; the workbook has {', '.join(names)}.")
    rows = match[0]["rows"]
    if not rows:
        return
    height = max(int(r) for r in rows) + 1
    width = max(int(c) for row in rows.values() for c in row["cells"]) + 1
    quoted = "'" + match[0]["name"].replace("'", "''") + "'"
    values = wb.read(f"{quoted}!A1:{column_letters(width - 1)}{height}")
    out = io.StringIO()
    csv.writer(out, lineterminator="\n").writerows([[_show(v) for v in row] for row in values])
    typer.echo(out.getvalue(), nl=False)


charts_app = Typer(help="List, add and remove the charts of a workbook.", pretty_exceptions_show_locals=False)
app.add_typer(charts_app, name="charts")


def _anchor_text(spec: dict[str, Any]) -> str:
    a = spec["anchor"]
    if a["kind"] == "absolute":
        return f"{a['x']},{a['y']} {a['width']}x{a['height']}px"
    start = f"{column_letters(a['from']['col'])}{a['from']['row'] + 1}"
    if a["kind"] == "cell":
        return f"{start} {a['width']}x{a['height']}px"
    return f"{start}:{column_letters(a['to']['col'] - 1)}{a['to']['row']}"


@charts_app.command(name="ls")
def charts_ls(
    workbook: str = _WORKBOOK_ARGUMENT,
    sheet: Optional[str] = typer.Option(None, help="The sheet (the first by default)."),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
) -> None:
    """List the charts of a sheet: id, type, title, anchor, series."""
    wb, _ = _load(workbook, cells_dir)
    try:
        charts = wb.charts(sheet)
        name = wb._sheet(sheet)["name"]
    except KeyError as error:
        raise _fail(str(error).strip('"')) from error
    if not charts:
        typer.echo(f"{name}: no chart")
    for c in charts:
        typer.echo(f"{c['id']}\t{c['type']}\t{c.get('title', '')}\t{_anchor_text(c)}\t{len(c['data']['series'])} series")


@charts_app.command(name="add")
def charts_add(
    workbook: str = _WORKBOOK_ARGUMENT,
    type: str = typer.Argument(..., help="column, bar, line, area, pie, scatter, combo, or a contributed type."),
    data: str = typer.Argument(..., help="The cells to chart, Sheet1!A1:C13: headers and categories are inferred."),
    anchor: str = typer.Argument(..., help="The cells the chart sits on, E2:L18."),
    title: Optional[str] = typer.Option(None, help="The chart's title."),
    legend: str = typer.Option("bottom", help="top, right, bottom, left or none."),
    sheet: Optional[str] = typer.Option(None, help="The sheet the chart goes on (the first by default)."),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
) -> None:
    """Add a chart from a range, and save."""
    from .charts import ChartRefusal

    wb, path = _load(workbook, cells_dir)
    try:
        spec = wb.add_chart(type, data=data, anchor=anchor, title=title, legend=legend, sheet=sheet)
    except (ChartRefusal, KeyError, ValueError) as error:
        raise _fail(str(error).strip('"')) from error
    wb.save(path)
    typer.echo(f"Added {spec['id']}: a {spec['type']} chart of {len(spec['data']['series'])} series at {_anchor_text(spec)}.")


@charts_app.command(name="remove")
def charts_remove(
    workbook: str = _WORKBOOK_ARGUMENT,
    id: str = typer.Argument(..., help="The chart's id."),
    sheet: Optional[str] = typer.Option(None, help="The sheet (the first by default)."),
    cells_dir: Optional[Path] = _CELLS_DIR_OPTION,
) -> None:
    """Remove a chart by id, and save."""
    from .charts import ChartRefusal

    wb, path = _load(workbook, cells_dir)
    try:
        wb.remove_chart(id, sheet=sheet)
    except (ChartRefusal, KeyError) as error:
        raise _fail(str(error)) from error
    wb.save(path)
    typer.echo(f"Removed {id}.")


#: What `cells about` says: what Cells is, what it does here, where to read more.
ABOUT_LINES: tuple[tuple[str, str], ...] = (
    ("📊", "A spreadsheet drawn on canvas: a React component over a headless model that also runs in Node and in workers."),
    ("🧩", "Built on Reactor: formulas, cell types, commands, importers, exporters and data sources are all plugins."),
    ("🗂️", "Here, in the terminal: keep workbooks in a store, read and write their cells, chart them, serve them."),
    ("🖨️", "Print a workbook to PDF, or every sheet on one page as a collage."),
)
#: The commands `cells about` points at first.
ABOUT_COMMANDS: tuple[tuple[str, str], ...] = (
    ("datalayer cells server [WORKBOOK]", "the Cells interface in your browser"),
    ("datalayer cells new WORKBOOK", "a workbook with a table and its chart"),
    ("datalayer cells get | set WORKBOOK REF", "read or write a range"),
    ("datalayer cells pdf WORKBOOK", "the print view as a PDF"),
)
ABOUT_LINK = "https://github.com/datalayer/cells"


@app.command()
def about() -> None:
    """What Cells is, and its version."""
    print_about("☰ 🧮 Datalayer Cells", __version__, ABOUT_LINES, ABOUT_COMMANDS, ABOUT_LINK)


def print_about(
    title: str,
    version: str,
    lines: tuple[tuple[str, str], ...],
    commands: tuple[tuple[str, str], ...],
    link: str,
) -> None:
    """A title and version, a line per point (its emoji beside it), the first commands, a link."""
    from rich.console import Console
    from rich.padding import Padding
    from rich.table import Table

    console = Console()
    points = Table.grid(padding=(0, 2))
    points.add_column(no_wrap=True)
    points.add_column()
    for emoji, line in lines:
        points.add_row(emoji, line)
    starts = Table.grid(padding=(0, 2))
    starts.add_column(style="green", no_wrap=True)
    starts.add_column(style="dim")
    for command, what in commands:
        starts.add_row(command, what)
    console.print()
    console.print(f"[bold]{title}[/bold] [dim]{version}[/dim]", highlight=False)
    console.print()
    console.print(Padding(points, (0, 0, 0, 2)))
    console.print()
    console.print("  [bold]Start with[/bold]")
    console.print(Padding(starts, (0, 0, 0, 4)))
    console.print()
    console.print(f"  📖 [link={link}]{link}[/link]", highlight=False)
    console.print()


# ── The Datalayer CLI plugin ──────────────────────────────────────────────


class CellsCliExtension:
    """The plugin: registers the ``cells`` group into the host CLI."""

    def provide_cli(self, cli: "typer.Typer") -> None:
        cli.add_typer(app, name="cells")


#: The identity of the extension, for the reactor that hosts the CLI.
manifest = PluginManifest(
    name="cells",
    version=__version__,
    description=(
        "The `cells` command group: about, charts, collage, delete, export, get, ls, new, pdf, server, set, show."
    ),
    emoji="🧮",
    author="Datalayer",
    tags=["cli", "cells"],
)


def plugin() -> tuple[PluginManifest, CellsCliExtension]:
    """What the ``datalayer.cli`` entry point resolves to."""
    return manifest, CellsCliExtension()


def main() -> None:
    """The ``datalayer-cells`` console script: the same group, on its own."""
    app()
