"""Ask KiCad which project is open, over its API.

KiCad 11 has no Python inside it. It starts a plugin as a program and hands it a socket
and a token in the environment. Messages are protobuf over an nng request socket. Prism
sends one of them, so the few bytes are written by hand here rather than shipping both
libraries, one of them native, in every agent.
"""

from __future__ import annotations

import os
import queue
import socket
import struct
import sys
import threading
import time

TIMEOUT = 5
_OK = 1
_NOT_READY = (4, 7)  # starting up, or busy with a dialog
_NOT_OPEN = (3, 5)  # nobody handles this kind of document: its editor is not open

# kiapi.common.types.DocumentType
_PCB, _SCHEMATIC, _PROJECT = 3, 1, 6


class KiCadError(Exception):
    """KiCad did not answer, with a reason worth showing."""


class _Refused(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


# -- protobuf, as much as one request needs ---------------------------------


def _varint(number: int) -> bytes:
    out = bytearray()
    while number > 127:
        out.append(number & 127 | 128)
        number >>= 7
    return bytes([*out, number])


def _number(field: int, value: int) -> bytes:
    return _varint(field << 3) + _varint(value)


def _bytes(field: int, value: str | bytes) -> bytes:
    value = value.encode() if isinstance(value, str) else value
    return _varint(field << 3 | 2) + _varint(len(value)) + value


def _fields(data: bytes) -> dict[int, list]:
    """{field: [values]}: numbers, or bytes for text and nested messages."""
    out: dict[int, list] = {}
    at = 0

    def number() -> int:
        nonlocal at
        value = shift = 0
        while True:
            byte = data[at]
            at += 1
            value |= (byte & 127) << shift
            shift += 7
            if byte < 128:
                return value

    while at < len(data):
        key = number()
        if key & 7 == 0:
            value = number()
        else:
            size = number() if key & 7 == 2 else 8 if key & 7 == 1 else 4
            value = data[at : at + size]
            at += size
        out.setdefault(key >> 3, []).append(value)
    return out


def _text(message: dict[int, list], field: int) -> str:
    return message.get(field, [b""])[0].decode("utf-8", "replace")


# -- the connection ----------------------------------------------------------


def _connect(address: str):
    """A binary stream to KiCad: a named pipe on Windows, a Unix socket elsewhere."""
    path = address.removeprefix("ipc://")
    if sys.platform == "win32":
        return open("\\\\.\\pipe\\" + path, "r+b", buffering=0)  # noqa: SIM115 - the caller closes it
    link = socket.socket(socket.AF_UNIX)
    link.settimeout(TIMEOUT)
    link.connect(path)
    return link.makefile("rwb", buffering=0)


def _read(stream, size: int) -> bytes:
    data = b""
    while len(data) < size:
        part = stream.read(size - len(data))
        if not part:
            raise OSError("KiCad closed the connection")
        data += part
    return data


def _open_documents(stream, token: str, kind: int) -> list[dict]:
    """The open documents of one kind."""
    any_ = _bytes(1, "type.googleapis.com/kiapi.common.commands.GetOpenDocuments") + _bytes(2, _number(1, kind))
    header = (_bytes(1, token) if token else b"") + _bytes(2, "app.prism.window")
    message = struct.pack(">I", 0x80000000 | kind) + _bytes(1, header) + _bytes(2, any_)
    stream.write(b"\1" + struct.pack(">Q", len(message)) + message)
    size = struct.unpack(">Q", _read(stream, 9)[1:])[0]
    reply = _fields(_read(stream, size)[4:])
    status = _fields(reply.get(2, [b""])[0])
    code = status.get(1, [0])[0]
    if code != _OK:
        raise _Refused(code, _text(status, 2))
    answer = _fields(_fields(reply.get(3, [b""])[0]).get(2, [b""])[0])
    return [_fields(document) for document in answer.get(1, [])]


def _project_of(document: dict) -> str:
    """The file that names the project: its .kicad_pro, or the board when it has none."""
    project = _fields(document.get(5, [b""])[0])
    name, folder = _text(project, 1), _text(project, 2)
    if not folder:
        return ""
    return os.path.join(folder, f"{name}.kicad_pro" if name else _text(document, 4))


def open_project() -> str:
    """The project open in the KiCad that started us. "" when none is open."""
    address = os.environ.get("KICAD_API_SOCKET", "")
    if not address:
        raise KiCadError(
            "KiCad's API is off, so Prism cannot see which project is open.\n\n"
            "Turn it on in KiCad: Preferences > Plugins > Enable KiCad API. Then select the Prism button again."
        )
    answers: queue.SimpleQueue = queue.SimpleQueue()

    def work() -> None:
        try:
            answers.put(_ask(address, os.environ.get("KICAD_API_TOKEN", "")))
        except KiCadError as exc:
            answers.put(exc)

    # A thread, because reading a Windows pipe has no timeout of its own.
    threading.Thread(target=work, daemon=True).start()
    try:
        answer = answers.get(timeout=TIMEOUT * 2)
    except queue.Empty:
        raise KiCadError("KiCad did not say which project is open.\n\nIt did not answer.") from None
    if isinstance(answer, KiCadError):
        raise answer
    return answer


def _ask(address: str, token: str) -> str:
    deadline = time.monotonic() + TIMEOUT
    while True:
        try:
            with _connect(address) as stream:
                stream.write(b"\0SP\0" + struct.pack(">HH", 0x30, 0))
                if _read(stream, 8)[:4] != b"\0SP\0":
                    raise OSError("not a KiCad API socket")
                return _first_project(stream, token)
        except (OSError, _Refused, IndexError, struct.error) as exc:
            waiting = isinstance(exc, _Refused) and exc.status in _NOT_READY or isinstance(exc, OSError)
            if not waiting or time.monotonic() > deadline:
                raise KiCadError(f"KiCad did not say which project is open.\n\n{exc}") from exc
            time.sleep(0.2)


def _first_project(stream, token: str) -> str:
    for kind in (_PCB, _SCHEMATIC, _PROJECT):
        try:
            for document in _open_documents(stream, token, kind):
                if path := _project_of(document):
                    return path
        except _Refused as exc:
            if exc.status not in _NOT_OPEN:
                raise
    return ""
