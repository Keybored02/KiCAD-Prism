"""Pack the example workflows of the guides into the files that people import.

    python scripts/pack_example_workflows.py

``website/workflows/<name>/`` has ``workflow.json`` and the workflow's ``files``.
It becomes ``website/public/workflows/<name>.zip``, or ``<name>.json`` when it has
no files, as an export from Prism. ``backend/tests/test_example_workflows.py``
fails when they differ.
"""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

WEBSITE = Path(__file__).parents[1] / "website"
SOURCES, PACKED = WEBSITE / "workflows", WEBSITE / "public" / "workflows"


def _bytes(path: Path) -> bytes:
    return path.read_bytes().replace(b"\r\n", b"\n")


def pack(source: Path) -> tuple[str, bytes]:
    """The name and the bytes of the file to import. The same source always gives the same bytes."""

    entries = sorted((source / "files").iterdir()) if (source / "files").is_dir() else []
    if not entries:
        return f"{source.name}.json", _bytes(source / "workflow.json")
    packed = io.BytesIO()
    with zipfile.ZipFile(packed, "w") as archive:
        for entry in (source / "workflow.json", *entries):
            info = zipfile.ZipInfo(entry.relative_to(source).as_posix())
            info.create_system = 3  # Else the zip says which system packed it.
            archive.writestr(info, _bytes(entry))
    return f"{source.name}.zip", packed.getvalue()


if __name__ == "__main__":
    PACKED.mkdir(parents=True, exist_ok=True)
    for folder in sorted(SOURCES.iterdir()):
        name, content = pack(folder)
        (PACKED / name).write_bytes(content)
        print(name)
