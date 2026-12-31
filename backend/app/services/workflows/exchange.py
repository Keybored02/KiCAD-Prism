"""Take a workflow out of Prism, and bring one in.

A workflow with no files is one JSON file. With files it is a zip that people
can open: ``workflow.json``, and the files in ``files/``.
"""

from __future__ import annotations

import io
import json
import zipfile
import zlib
from collections.abc import Mapping

from pydantic import ValidationError

from app.core.errors import Invalid
from app.services.workflows import store
from app.services.workflows.definition import WorkflowDefinition

DEFINITION, FILES = "workflow.json", "files/"
MAX_BYTES = store.MAX_FILES_BYTES + 1024 * 1024
MAX_DEFINITION_BYTES = 1024 * 1024


def as_text(definition: WorkflowDefinition) -> str:
    return json.dumps(definition.model_dump(mode="json"), indent=2, ensure_ascii=False) + "\n"


def contents_of(definition: WorkflowDefinition) -> dict[str, bytes]:
    """The files of a workflow by name, without those that Prism doesn't have."""

    missing = set(store.missing_files(definition))
    return {
        file.name: store.file_content(definition, file.sha256)[1] for file in definition.files if file.name not in missing
    }


def export(definition: WorkflowDefinition) -> tuple[str, bytes]:
    """The name and the bytes of the exported file."""

    text = as_text(definition).encode()
    if not definition.files:
        return f"{definition.name}.json", text
    packed = io.BytesIO()
    with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(DEFINITION, text)
        for name, content in contents_of(definition).items():
            archive.writestr(f"{FILES}{name}", content)
    return f"{definition.name}.zip", packed.getvalue()


def read(name: str, content: bytes) -> tuple[WorkflowDefinition, dict[str, bytes]]:
    """The workflow in an exported file, and the files that came with it."""

    if len(content) > MAX_BYTES:
        raise Invalid(f"{name} is larger than {MAX_BYTES // 1024 // 1024} MB")
    if not zipfile.is_zipfile(io.BytesIO(content)):
        return _definition(name, content), {}
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            return _unpacked(name, archive)
    except (zipfile.BadZipFile, zlib.error, EOFError, OSError, RuntimeError, ValueError) as error:
        raise Invalid(f"{name} can't be read: the zip is damaged") from error


def _unpacked(name: str, archive: zipfile.ZipFile) -> tuple[WorkflowDefinition, dict[str, bytes]]:
    # Packed again by hand, everything may be in a folder. The nearest definition is the one meant.
    found = min((entry for entry in archive.namelist() if entry.split("/")[-1] == DEFINITION), key=len, default=None)
    if found is None:
        raise Invalid(f"{name} has no {DEFINITION}, so it isn't a workflow exported from Prism")
    definition = _definition(name, _read(archive, found, MAX_DEFINITION_BYTES))
    folder, entries = found.removesuffix(DEFINITION) + FILES, set(archive.namelist())
    wanted = [file.name for file in definition.files if f"{folder}{file.name}" in entries]
    return definition, {file: _read(archive, f"{folder}{file}", store.MAX_FILE_BYTES) for file in wanted}


def _read(archive: zipfile.ZipFile, entry: str, limit: int) -> bytes:
    with archive.open(entry) as source:
        content = source.read(limit + 1)
    if len(content) > limit:
        raise Invalid(f"{entry} is larger than {limit // 1024 // 1024} MB")
    return content


def _definition(name: str, text: bytes) -> WorkflowDefinition:
    try:
        return WorkflowDefinition.model_validate_json(text)
    except ValidationError as error:
        problem = error.errors()[0]
        if problem["type"] == "json_invalid":
            raise Invalid(f"{name} isn't a workflow exported from Prism") from error
        where = ".".join(map(str, problem["loc"]))
        raise Invalid(f"{name} isn't a workflow that this Prism can read. {where}: {problem['msg']}") from error


def with_files(definition: WorkflowDefinition, contents: Mapping[str, bytes]) -> WorkflowDefinition:
    """``definition`` with the files that came with it. What is in the folder counts, also when it was edited since."""

    kept = {name: store.add_file(name, content)["sha256"] for name, content in contents.items()}
    files = [file.model_copy(update={"sha256": kept.get(file.name, file.sha256)}) for file in definition.files]
    return definition.model_copy(update={"files": files})
