# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""``datalayer cells``: read and write Cells workbooks from a terminal.

Two doors to the same commands, as Datalayer's other packages have:
installed beside the Datalayer CLI, the ``cells`` group joins the
``datalayer`` command through the ``datalayer.cli`` entry point; on its own,
``datalayer-cells`` runs it.

    datalayer cells show budget.cells.json            # the sheets and their used ranges
    datalayer cells get budget.cells.json 'Summary!A1:C4'
    datalayer cells set budget.cells.json B2 12 '=B1*2'
    datalayer cells export budget.cells.json --sheet Summary --format csv
"""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any, List, Optional

import typer
from reactor import PluginManifest

from .__version__ import __version__
from .format import FormatError
from .workbook import Workbook, column_letters, parse_input

app = typer.Typer(
    name="cells",
    help="Read and write Datalayer Cells workbooks (.cells.json).",
    no_args_is_help=True,
)


def _load(path: Path) -> Workbook:
    try:
        return Workbook.load(path)
    except (OSError, FormatError) as error:
        typer.echo(f"Cannot read {path}: {error}", err=True)
        raise typer.Exit(1) from error


def _show(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, dict):
        return str(value.get("error"))
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    return str(value)


@app.command()
def show(path: Path) -> None:
    """The sheets of a workbook, and the range each one uses."""
    wb = _load(path)
    for sheet in wb.to_json()["sheets"]:
        rows = [int(r) for r in sheet["rows"]]
        cols = [int(c) for row in sheet["rows"].values() for c in row["cells"]]
        used = f"A1:{column_letters(max(cols))}{max(rows) + 1}" if rows and cols else "empty"
        count = sum(len(row["cells"]) for row in sheet["rows"].values())
        typer.echo(f"{sheet['name']}\t{used}\t{count} cells")


@app.command()
def get(path: Path, ref: str, formulas: bool = typer.Option(False, "--formulas", help="Show formulas as typed.")) -> None:
    """The values (or formulas) of a range, tab-separated."""
    wb = _load(path)
    try:
        rows = wb.read(ref)
        typed = wb.formulas(ref) if formulas else None
    except (KeyError, ValueError) as error:
        typer.echo(str(error).strip('"'), err=True)
        raise typer.Exit(1) from error
    for r, row in enumerate(rows):
        typer.echo("\t".join(typed[r][c] or _show(v) if typed else _show(v) for c, v in enumerate(row)))


@app.command(name="set")
def set_(
    path: Path,
    ref: str,
    values: List[str] = typer.Argument(..., help="Values for a row from REF, typed as in a cell: 12, TRUE, =A1*2, 'text."),
) -> None:
    """Write a row of values from a cell, as typing them would, and save."""
    wb = _load(path)
    row: list[Any] = []
    for text in values:
        parsed = parse_input(text)
        row.append(f"={parsed['f']}" if "f" in parsed else parsed.get("v"))
    try:
        wb.write(ref, [row])
    except (KeyError, ValueError) as error:
        typer.echo(str(error).strip('"'), err=True)
        raise typer.Exit(1) from error
    wb.save(path)
    typer.echo(f"Wrote {len(row)} cell(s) from {ref}.")


@app.command()
def export(
    path: Path,
    sheet: Optional[str] = typer.Option(None, help="The sheet to export (the first by default)."),
    format: str = typer.Option("csv", help="csv or json."),
) -> None:
    """A sheet as CSV (values) or the workbook as canonical JSON, on standard output."""
    wb = _load(path)
    if format == "json":
        typer.echo(json.dumps(wb.to_json(), indent=2))
        return
    if format != "csv":
        typer.echo(f"No export format '{format}': csv or json.", err=True)
        raise typer.Exit(1)
    data = wb.to_json()
    names = [s["name"] for s in data["sheets"]]
    chosen = sheet or names[0]
    match = [s for s in data["sheets"] if s["name"].lower() == chosen.lower()]
    if not match:
        typer.echo(f"No sheet '{chosen}'; the workbook has {', '.join(names)}.", err=True)
        raise typer.Exit(1)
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


charts_app = typer.Typer(help="Charts of a workbook (§3.12): list, add from a range, remove.")
app.add_typer(charts_app, name="charts")


def _anchor_text(spec: dict[str, Any]) -> str:
    a = spec["anchor"]
    if a["kind"] == "absolute":
        return f"{a['x']},{a['y']} {a['width']}x{a['height']}px"
    start = f"{column_letters(a['from']['col'])}{a['from']['row'] + 1}"
    if a["kind"] == "cell":
        return f"{start} {a['width']}x{a['height']}px"
    return f"{start}:{column_letters(a['to']['col'] - 1)}{a['to']['row']}"


@charts_app.command(name="list")
def charts_list(path: Path, sheet: Optional[str] = typer.Option(None, help="The sheet (the first by default).")) -> None:
    """The charts of a sheet: id, type, title, anchor, series."""
    wb = _load(path)
    try:
        charts = wb.charts(sheet)
        name = wb._sheet(sheet)["name"]
    except KeyError as error:
        typer.echo(str(error).strip('"'), err=True)
        raise typer.Exit(1) from error
    if not charts:
        typer.echo(f"{name}: no chart")
    for c in charts:
        typer.echo(f"{c['id']}\t{c['type']}\t{c.get('title', '')}\t{_anchor_text(c)}\t{len(c['data']['series'])} series")


@charts_app.command(name="add")
def charts_add(
    path: Path,
    type: str = typer.Argument(..., help="column, bar, line, area, pie, scatter, combo, or a contributed type."),
    data: str = typer.Argument(..., help="The cells to chart, Sheet1!A1:C13: headers and categories are inferred."),
    anchor: str = typer.Argument(..., help="The cells the chart sits on, E2:L18."),
    title: Optional[str] = typer.Option(None),
    legend: str = typer.Option("bottom", help="top, right, bottom, left or none."),
    sheet: Optional[str] = typer.Option(None, help="The sheet the chart goes on (the first by default)."),
) -> None:
    """Add a chart from a range, and save."""
    from .charts import ChartRefusal

    wb = _load(path)
    try:
        spec = wb.add_chart(type, data=data, anchor=anchor, title=title, legend=legend, sheet=sheet)
    except (ChartRefusal, KeyError, ValueError) as error:
        typer.echo(str(error).strip('"'), err=True)
        raise typer.Exit(1) from error
    wb.save(path)
    typer.echo(f"Added {spec['id']}: a {spec['type']} chart of {len(spec['data']['series'])} series at {_anchor_text(spec)}.")


@charts_app.command(name="remove")
def charts_remove(path: Path, id: str, sheet: Optional[str] = typer.Option(None)) -> None:
    """Remove a chart by id, and save."""
    from .charts import ChartRefusal

    wb = _load(path)
    try:
        wb.remove_chart(id, sheet=sheet)
    except (ChartRefusal, KeyError) as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(1) from error
    wb.save(path)
    typer.echo(f"Removed {id}.")


@app.command()
def version() -> None:
    """The version of datalayer_cells."""
    typer.echo(__version__)


class CellsCliExtension:
    """The plugin: registers the ``cells`` group into the host CLI."""

    def provide_cli(self, cli: "typer.Typer") -> None:
        cli.add_typer(app, name="cells")


manifest = PluginManifest(
    name="cells",
    version=__version__,
    description="The `cells` command group: charts, export, get, set, show, version.",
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
