"""The project open in KiCad 11, asked over a socket that answers like KiCad."""

import struct
import sys
import threading
from multiprocessing.connection import Listener

import pytest

from prism_agent import kicad_api
from prism_agent.kicad_api import KiCadError, _bytes, _fields, _number, open_project

PCB, SCHEMATIC, PROJECT = 3, 1, 6


class FakeKiCad:
    """One nng reply socket. `documents` is {kind: (project, folder, board)}."""

    def __init__(self, address, documents, refuse=()):
        self.address, self.documents, self.refuse = address, documents, list(refuse)
        self.asked, self.tokens = [], []

    def answer(self, message):
        request = _fields(message[4:])
        header = _fields(request[1][0])
        self.tokens.append(header.get(1, [b""])[0].decode())
        packed = _fields(request[2][0])
        assert packed[1][0].endswith(b"kiapi.common.commands.GetOpenDocuments")
        kind = _fields(packed[2][0])[1][0]
        self.asked.append(kind)
        status, body = 1, b""
        if self.refuse:
            status = self.refuse.pop(0)
        elif kind not in self.documents:
            status = 5
        else:
            name, folder, board = self.documents[kind]
            project = _bytes(1, name) + _bytes(2, folder)
            body = _bytes(1, _number(1, kind) + _bytes(4, board) + _bytes(5, project))
        reply = _bytes(2, _number(1, status) + _bytes(2, "no handler"))
        if body:
            reply += _bytes(3, _bytes(1, "type.googleapis.com/x") + _bytes(2, body))
        return message[:4] + reply


def _serve_unix(kicad, server):
    while True:
        try:
            link, _ = server.accept()
        except OSError:
            return
        with link, link.makefile("rwb", buffering=0) as stream:
            _talk(kicad, stream.read, stream.write)


def _talk(kicad, read, write):
    assert read(8) == b"\0SP\0" + struct.pack(">HH", 0x30, 0)
    write(b"\0SP\0" + struct.pack(">HH", 0x31, 0))
    while head := read(9):
        reply = kicad.answer(read(struct.unpack(">Q", head[1:])[0]))
        write(b"\1" + struct.pack(">Q", len(reply)) + reply)


@pytest.fixture
def kicad(tmp_path, monkeypatch):
    """Start a KiCad with these documents, as the environment of a plugin names it."""
    if sys.platform == "win32":
        pytest.skip("the fake server listens on a Unix socket")
    import socket

    servers = []

    def start(documents, refuse=()):
        path = str(tmp_path / "api.sock")
        server = socket.socket(socket.AF_UNIX)
        server.bind(path)
        server.listen()
        servers.append(server)
        fake = FakeKiCad(path, documents, refuse)
        threading.Thread(target=_serve_unix, args=(fake, server), daemon=True).start()
        monkeypatch.setenv("KICAD_API_SOCKET", f"ipc://{path}")
        monkeypatch.setenv("KICAD_API_TOKEN", "secret")
        return fake

    yield start
    for server in servers:
        server.close()


def test_the_open_board_names_the_project(kicad):
    fake = kicad({PCB: ("usb-pd", "/work/usb-pd", "usb-pd.kicad_pcb")})
    assert open_project() == "/work/usb-pd/usb-pd.kicad_pro"
    assert fake.asked == [PCB] and fake.tokens == ["secret"]


def test_the_schematic_answers_when_no_board_is_open(kicad):
    fake = kicad({SCHEMATIC: ("usb-pd", "/work/usb-pd", "")})
    assert open_project() == "/work/usb-pd/usb-pd.kicad_pro"
    assert fake.asked == [PCB, SCHEMATIC]


def test_a_board_without_a_project_names_itself(kicad):
    kicad({PCB: ("", "/work", "loose.kicad_pcb")})
    assert open_project() == "/work/loose.kicad_pcb"


def test_no_project_open_is_not_an_error(kicad):
    assert kicad({}) and open_project() == ""


def test_a_kicad_that_is_busy_is_asked_again(kicad):
    fake = kicad({PCB: ("usb-pd", "/work/usb-pd", "")}, refuse=[4, 7])
    assert open_project().endswith("usb-pd.kicad_pro")
    assert fake.asked == [PCB, PCB, PCB]


def test_a_refused_token_is_said_at_once(kicad):
    fake = kicad({PCB: ("usb-pd", "/work/usb-pd", "")}, refuse=[6])
    with pytest.raises(KiCadError, match="no handler"):
        open_project()
    assert len(fake.asked) == 1


def test_an_api_that_is_off_says_where_to_turn_it_on(monkeypatch):
    monkeypatch.delenv("KICAD_API_SOCKET", raising=False)
    with pytest.raises(KiCadError, match="Preferences > Plugins"):
        open_project()


@pytest.mark.skipif(sys.platform != "win32", reason="named pipes are Windows only")
def test_a_pipe_that_never_answers_does_not_hang(monkeypatch):
    monkeypatch.setattr(kicad_api, "TIMEOUT", 0.2)
    name = "prism-test-silent-kicad"
    with Listener("\\\\.\\pipe\\" + name, "AF_PIPE"):
        monkeypatch.setenv("KICAD_API_SOCKET", f"ipc://{name}")
        with pytest.raises(KiCadError, match="did not answer"):
            open_project()


def test_long_numbers_and_text_survive_the_round_trip():
    message = _number(1, 300) + _bytes(2, "x" * 200) + _number(1, 0)
    assert _fields(message) == {1: [300, 0], 2: [b"x" * 200]}
