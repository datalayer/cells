# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""Where workbooks live on disk: one ``.cells`` file per workbook, in one directory.

The store of ``datalayer cells server``, ``ls``, ``show`` and ``delete``, as
``datalayer_decks``' DeckStore is the decks': a file named after the
workbook, in a directory the operator can back up, version and read with
``cat``, and that every other ``datalayer cells`` command opens as it opens
any workbook file.

Addresses follow the decks': a workbook of a collection is
``collection/slug.cells``, a standalone one ``slug.cells``. The id
the API speaks is the address without the extension.

A workbook opened from elsewhere (``datalayer cells server budget.cells``)
joins the store under an id of its own (``opened``) and stays where it is:
the interface's saves write that file, not a copy.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping

from .format import validate_workbook

#: Where workbooks are kept when nothing says otherwise.
DEFAULT_CELLS_DIR = Path("~/.datalayer/cells")
#: The environment variable that names the store's state directory.
STATE_DIR_VARIABLE = "DATALAYER_CELLS_STATE_DIR"

#: A workbook file's extension, in the store and anywhere else: the only one read or written.
SUFFIX = ".cells"

#: What workbook files were named before ``.cells``: only ``migrate_store`` knows it.
LEGACY_SUFFIX = ".cells.json"

_SEGMENT = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")


class WorkbookNotFound(KeyError):
    """No workbook at that id."""


class InvalidWorkbookId(ValueError):
    """An id that could reach outside the directory, or is not an address."""


@dataclass(frozen=True)
class WorkbookRecord:
    """One stored workbook, as the API returns it."""

    id: str
    collection: str
    slug: str
    workbook: dict[str, Any]
    path: Path

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "collection": self.collection, "slug": self.slug, "workbook": self.workbook}


def workbook_id(collection: str, slug: str) -> str:
    return f"{collection}/{slug}" if collection else slug


def split_id(identifier: str) -> tuple[str, str]:
    """``collection/slug`` → ``("collection", "slug")``; ``slug`` → ``("", "slug")``.

    Every segment is checked against a strict pattern before it becomes part
    of a path: ``..``, absolute paths and separators are refused rather than
    resolved.
    """
    parts = identifier.strip("/").split("/")
    if len(parts) > 2 or not all(_SEGMENT.match(part) for part in parts):
        raise InvalidWorkbookId(identifier)
    return (parts[0], parts[1]) if len(parts) == 2 else ("", parts[0])


def file_slug(path: Path) -> str:
    """A filename as an address segment: ``Q3 Budget.cells`` → ``q3-budget``."""
    name = path.name
    stem = name[: -len(SUFFIX)] if name.endswith(SUFFIX) else path.stem
    slug = re.sub(r"[^a-z0-9._-]+", "-", stem.lower()).strip("-._")
    return (slug or "workbook")[:64]


def migrate_store(directory: Path | str | None = None, dry_run: bool = False) -> list[tuple[Path, Path]]:
    """Rename every ``*.cells.json`` of a directory (and its collections) to ``*.cells``.

    The content is not touched. Run again, it finds nothing left to rename.
    A file whose ``.cells`` name is taken raises ``FileExistsError`` before
    anything is renamed: nothing is overwritten, and nothing is half done.
    Returns the renames, old path then new, in the order made.
    """
    chosen = directory or os.environ.get("DATALAYER_CELLS_DIR")
    root = Path(chosen).expanduser() if chosen else DEFAULT_CELLS_DIR.expanduser()
    if not root.is_dir():
        return []
    renames = [
        (path, path.with_name(path.name[: -len(LEGACY_SUFFIX)] + SUFFIX))
        for path in sorted(root.rglob(f"*{LEGACY_SUFFIX}"))
        if path.is_file()
    ]
    taken = [target for _, target in renames if target.exists()]
    if taken:
        raise FileExistsError(
            "Already there, beside the file to rename: " + ", ".join(str(target) for target in taken)
        )
    if not dry_run:
        for path, target in renames:
            path.rename(target)
    return renames


class WorkbookStore:
    """The directory of workbooks, and the files opened beside it.

    What is kept beside the workbooks (the rooms of open workbooks, under
    ``.sync``) is in the store's state directory: ``state_directory``, else
    ``$DATALAYER_CELLS_STATE_DIR``, else the directory of workbooks itself. A
    state directory elsewhere leaves a folder of workbooks with its workbook
    files only.
    """

    def __init__(
        self,
        directory: Path | str | None = None,
        opened: Mapping[str, Path] | None = None,
        state_directory: Path | str | None = None,
    ) -> None:
        chosen = directory or os.environ.get("DATALAYER_CELLS_DIR")
        self.directory = Path(chosen).expanduser() if chosen else DEFAULT_CELLS_DIR.expanduser()
        state = state_directory or os.environ.get(STATE_DIR_VARIABLE)
        #: Where the rooms are kept.
        self.state_directory = Path(state).expanduser() if state else self.directory
        self.opened: dict[str, Path] = {}
        #: Told ``(id, path, created)`` after a workbook is written: its room (``datalayer_cells.sync``) listens.
        self.on_written: list[Callable[[str, Path, bool], None]] = []
        #: Told ``(id)`` after a workbook is deleted.
        self.on_removed: list[Callable[[str], None]] = []
        for identifier, path in (opened or {}).items():
            split_id(identifier)
            self.opened[identifier] = Path(path).resolve()

    def _path(self, identifier: str) -> Path:
        collection, slug = split_id(identifier)
        if identifier.strip("/") in self.opened:
            return self.opened[identifier.strip("/")]
        return self.directory / collection / f"{slug}{SUFFIX}" if collection else self.directory / f"{slug}{SUFFIX}"

    def _record(self, identifier: str, path: Path) -> WorkbookRecord:
        collection, slug = split_id(identifier)
        data = json.loads(path.read_text(encoding="utf-8"))
        return WorkbookRecord(workbook_id(collection, slug), collection, slug, data, path)

    def list(self) -> list[WorkbookRecord]:
        records: dict[str, WorkbookRecord] = {}
        if self.directory.is_dir():
            for path in sorted(self.directory.rglob(f"*{SUFFIX}")):
                relative = path.relative_to(self.directory)
                parts = (*relative.parts[:-1], relative.name[: -len(SUFFIX)])
                if len(parts) > 2:
                    continue  # deeper than an address can say; not ours
                try:
                    identifier = workbook_id(*parts) if len(parts) == 2 else workbook_id("", parts[0])
                    records[identifier] = self._record(identifier, path)
                except (InvalidWorkbookId, json.JSONDecodeError, OSError):
                    continue  # not an address, or a half-written file: not a workbook yet
        for identifier, path in self.opened.items():
            if path.is_file():
                records[identifier] = self._record(identifier, path)
        return [records[key] for key in sorted(records)]

    def path(self, identifier: str) -> Path:
        """The file of a stored workbook; raises when there is none."""
        path = self._path(identifier)
        if not path.is_file():
            raise WorkbookNotFound(identifier)
        return path

    def get(self, identifier: str) -> WorkbookRecord:
        return self._record(identifier, self.path(identifier))

    def put(self, collection: str, slug: str, workbook: dict[str, Any]) -> WorkbookRecord:
        """Write a workbook, validated first: a refused one raises ``FormatError`` and writes nothing."""
        identifier = workbook_id(collection, slug)
        path = self._path(identifier)
        validate_workbook(workbook)
        created = not path.is_file()
        path.parent.mkdir(parents=True, exist_ok=True)
        # Written beside and renamed over: a reader never sees half a workbook,
        # and a crash mid-write leaves the old one intact.
        temporary = path.with_name(path.name + ".tmp")
        temporary.write_text(json.dumps(workbook, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        temporary.replace(path)
        for listener in self.on_written:
            listener(identifier, path, created)
        return WorkbookRecord(identifier, collection, slug, workbook, path)

    def delete(self, identifier: str) -> None:
        path = self._path(identifier)
        if not path.is_file():
            raise WorkbookNotFound(identifier)
        if identifier.strip("/") in self.opened:
            # A file opened from elsewhere is the person's, not the store's.
            raise InvalidWorkbookId(f"{identifier} is {path}, opened from outside the store; it is not deleted")
        path.unlink()
        for listener in self.on_removed:
            listener(identifier.strip("/"))
