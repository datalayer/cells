# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""What draws a spreadsheet in a conversation (``datalayer_cells/view/``) is built by
``npm run build:view``, and a wheel carries it. A checkout that has not built
it tests the toolset with a stand-in drawing; ``test_view.py`` tests the built
one, and requires it where ``DATALAYER_CELLS_VIEW_BUILT`` is set (the release, which builds it
first)."""

import os
from importlib import resources

import pytest

from datalayer_cells.toolset import SpreadsheetsExtension

VIEW_BUILT = (resources.files("datalayer_cells") / "view" / "view.js").is_file()
VIEW_REQUIRED = bool(os.environ.get("DATALAYER_CELLS_VIEW_BUILT"))

STAND_IN = "window.datalayerView = { render(root, data) { root.textContent = JSON.stringify(data); } };"


@pytest.fixture(autouse=True)
def spreadsheet_view(monkeypatch):
    if not VIEW_BUILT and not VIEW_REQUIRED:
        monkeypatch.setattr(SpreadsheetsExtension, "view_source", lambda self: (STAND_IN, ""))
