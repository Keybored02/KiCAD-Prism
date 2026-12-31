"""Plugins: what a package needs, the hashes, the installation, the commands workflows get, and who may change them."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
import zipfile
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.errors import Invalid  # noqa: E402
from app.core.security import AuthenticatedUser  # noqa: E402
from app.services.job_runtime import PermanentJobError  # noqa: E402
from app.services.output_runner.client import FILES_DIR, STEPS_DIR, RunnerUnavailable, StepResult  # noqa: E402
from app.services.plugins import in_runner, jobs, online, packages, store, tested, use  # noqa: E402
from app.services.plugins.resolve import Resolver, System, builders  # noqa: E402
from app.services.supply.http_client import HttpResponse  # noqa: E402
from app.services.workflows.definition import WorkflowDefinition  # noqa: E402
from app.services.workspace_schema_migrations import WORKSPACE_LEDGER  # noqa: E402
from support.postgres import requires_scratch_postgres, scratch_schema  # noqa: E402
from supply_api_helpers import request  # noqa: E402

PYTHON = ".".join(map(str, sys.version_info[:2]))
LOOK = {
    "kicad": "10.0.4",
    "glibc": "2.41",
    "packages": {"wxPython": "4.2.3"},
    "markers": {"python_version": PYTHON, "python_full_version": f"{PYTHON}.5", "platform_machine": "x86_64", "sys_platform": "linux"},
}
CP = f"cp{PYTHON.replace('.', '')}"


def zipped(files: dict[str, str]) -> bytes:
    made = io.BytesIO()
    with zipfile.ZipFile(made, "w") as archive:
        for name, text in files.items():
            archive.writestr(name, text)
    return made.getvalue()


def wheel(name: str, version: str, *requires: str, files: dict[str, str] | None = None, scripts: str = "") -> bytes:
    info = f"{name}-{version}.dist-info"
    metadata = [f"Name: {name}", f"Version: {version}", "License: MIT", *(f"Requires-Dist: {need}" for need in requires)]
    points = {f"{info}/entry_points.txt": f"[console_scripts]\n{scripts}\n"} if scripts else {}
    return zipped({**(files or {}), f"{info}/METADATA": "\n".join(["Metadata-Version: 2.1", *metadata, ""]), **points})


def source(name: str, version: str, files: dict[str, str]) -> bytes:
    made = io.BytesIO()
    with tarfile.open(fileobj=made, mode="w:gz") as archive:
        for path, text in {"PKG-INFO": f"Name: {name}\nVersion: {version}\n", **files}.items():
            entry = tarfile.TarInfo(f"{name}-{version}/{path}")
            entry.size = len(text.encode())
            archive.addfile(entry, io.BytesIO(text.encode()))
    return made.getvalue()


class Internet:
    """PyPI and GitHub's releases, from files made here."""

    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}
        self.lists: dict[str, list[dict]] = {}
        self.releases: list[dict] = []
        self.asked: list[str] = []

    def put(self, package: str, filename: str, content: bytes, **fields: object) -> None:
        url = f"https://files.example/{filename}"
        self.files[url] = content
        found = {"filename": filename, "url": url, "hashes": {"sha256": hashlib.sha256(content).hexdigest()}, **fields}
        self.lists.setdefault(package, []).append(found)

    def wheel(self, name: str, version: str, *requires: str, **parts) -> None:
        self.put(name, f"{name}-{version}-py3-none-any.whl", wheel(name, version, *requires, **parts))

    def request(self, url: str, _accept: str, _max_bytes: int, asked: str, _private_hosts=()) -> HttpResponse:
        self.asked.append(url)
        if url in self.files:
            return HttpResponse(200, {}, self.files[url])
        package = url.removeprefix(f"{online.PYPI}/simple/").strip("/")
        if package in self.lists:
            return HttpResponse(200, {}, json.dumps({"files": self.lists[package]}).encode())
        if url.startswith("https://api.github.com/repos/o/tool/releases"):
            return HttpResponse(200, {}, json.dumps(self.releases).encode())
        raise Invalid(f"there is no {asked}")


class OnlineCase(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))).resolve()
        self.internet = Internet()
        self.enterContext(mock.patch.object(online, "_request", self.internet.request))


class PackageTests(unittest.TestCase):
    def read(self, name: str, content: bytes) -> packages.PackageFile:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, name)
            path.write_bytes(content)
            return packages.read(path)

    def refused(self, name: str, content: bytes, text: str) -> None:
        with self.assertRaisesRegex(Invalid, text):
            self.read(name, content)

    def test_a_wheel_says_what_it_needs(self) -> None:
        found = self.read("Tool-1.0-py3-none-any.whl", wheel("Tool", "1.0", "lib>=2", "x; extra == 'dev'"))
        self.assertEqual((found.kind, found.name, found.version, found.license), ("wheel", "Tool", "1.0", "MIT"))
        self.assertEqual(found.requires, ("lib>=2", "x; extra == 'dev'"))
        self.refused("Other-1.0-py3-none-any.whl", wheel("Tool", "1.0"), "isn't a wheel of Tool")

    def test_a_source_package_is_read_without_running_it(self) -> None:
        listed = "lib>=2\n\n[:python_version<'3']\nold\n\n[dev]\npytest\n"
        found = self.read("t-1.tar.gz", source("t", "1", {"setup.py": "raise SystemExit", "t.egg-info/requires.txt": listed}))
        self.assertEqual((found.kind, found.requires), ("source", ("lib>=2", "old; python_version<'3'")))
        self.assertEqual(found.builds_with, packages.OLD_BUILD)
        project = '[build-system]\nrequires = ["hatchling"]\n[project]\nname = "t"\nversion = "2"\ndependencies = ["lib"]\n'
        found = self.read("t.zip", zipped({"t-2/pyproject.toml": project, "t-2/t.py": ""}))
        self.assertEqual((found.name, found.version, found.requires, found.builds_with), ("t", "2", ("lib",), ("hatchling",)))

    def test_a_package_of_kicads_manager(self) -> None:
        about = {
            "identifier": "org.example.tool", "name": "Tool", "type": "plugin", "license": "MIT",
            "resources": {"homepage": "https://example.org"},
            "versions": [{"version": "1.2", "kicad_version": "7.0", "kicad_version_max": "9.0"}],
        }
        files = {"plugins/__init__.py": "", "plugins/requirements.txt": "lib>=2  # why\n--index-url x\n"}
        found = self.read("tool.zip", zipped({"metadata.json": json.dumps(about), **files}))
        self.assertEqual((found.kind, found.title, found.version, found.into), ("kicad", "Tool", "1.2", "org_example_tool"))
        self.assertEqual((found.requires, found.kicad), (("lib>=2",), ("7.0", "9.0")))
        theme = json.dumps({**about, "type": "colortheme"})
        self.refused("t.zip", zipped({"metadata.json": theme, **files}), "is a colortheme for KiCad, not a plugin")
        self.refused("t.zip", zipped({"metadata.json": "{}", **files}), "isn't one of KiCad's")
        self.refused("t.zip", zipped({"metadata.json": json.dumps(about)}), "no plugin files")

    def test_what_is_not_a_plugin(self) -> None:
        self.assertEqual(self.read("t.zip", zipped({"a/run.py": ""})).kind, "files")
        self.refused("t.zip", b"text", "isn't a zip")
        self.refused("t.zip", zipped({"readme.txt": ""}), "no Python file")
        with self.assertRaisesRegex(Invalid, "address of its own"):
            packages.requirement("lib @ git+https://example.org/lib", "tool")


class ResolveTests(OnlineCase):
    def setUp(self) -> None:
        super().setUp()
        self.system = System.of(LOOK)
        self.resolver = Resolver(self.system, online.Downloads(self.root))

    def chosen(self, *wanted: str, **options: object) -> dict[str, str]:
        found = self.resolver.resolve([packages.requirement(text, "tool") for text in wanted], "tool", **options)
        return {name: file.version for name, file in found.items()}

    def test_the_newest_that_everybody_accepts(self) -> None:
        for version in ("1.0", "2.0", "3.0", "4.0rc1"):
            self.internet.wheel("lib", version)
        self.internet.wheel("a", "1", "lib")
        self.internet.wheel("b", "1", "lib<3", "gone; python_version < '3'")
        self.assertEqual(self.chosen("lib"), {"lib": "3.0"})
        self.assertEqual(self.chosen("a", "b"), {"a": "1", "b": "1", "lib": "2.0"})
        with self.assertRaisesRegex(Invalid, "No version of lib fits: tool needs >=3, b needs <3"):
            self.chosen("b", "lib>=3")

    def test_extras_bring_their_own_packages(self) -> None:
        self.internet.wheel("lib", "1", "fast; extra == 'speed'", "slow; extra == 'other'")
        self.internet.wheel("fast", "1")
        self.assertEqual(self.chosen("lib"), {"lib": "1"})
        self.assertEqual(self.chosen("lib[speed]"), {"lib": "1", "fast": "1"})

    def test_the_file_is_the_one_for_this_system(self) -> None:
        for tags in (f"{CP}-{CP}-win_amd64", f"{CP}-{CP}-manylinux_2_99_x86_64", f"{CP}-{CP}-manylinux_2_28_x86_64", "py3-none-any"):
            self.internet.put("lib", f"lib-1-{tags}.whl", wheel("lib", "1", files={"tags": tags}))
        self.internet.put("lib", "lib-2.tar.gz", b"", **{"requires-python": ">=9"})
        self.internet.put("lib", "lib-3.tar.gz", b"", yanked="broken")
        found = self.resolver.resolve([packages.requirement("lib", "tool")], "tool")["lib"]
        self.assertEqual(found.filename, f"lib-1-{CP}-{CP}-manylinux_2_28_x86_64.whl")
        self.internet.put("win", f"win-1-{CP}-{CP}-win_amd64.whl", b"")
        with self.assertRaisesRegex(Invalid, "PyPI has no win for Python"):
            self.chosen("win")

    def test_what_kicads_image_has_is_not_downloaded(self) -> None:
        self.internet.wheel("wxpython", "5.0")
        self.assertEqual(self.chosen("wxPython>=4.0"), {})
        self.assertEqual(self.chosen("wxPython>=5.0"), {"wxpython": "5.0"})

    def test_a_package_without_a_wheel_is_built_with_wheels(self) -> None:
        self.internet.put("old", "old-1.tar.gz", source("old", "1", {"setup.py": ""}))
        for name in ("pip", "setuptools", "wheel"):
            self.internet.wheel(name, "1")
        self.internet.put("wheel", "wheel-2.tar.gz", b"")
        files = self.resolver.resolve([packages.requirement("old", "tool")], "tool").values()
        self.assertEqual({file.name: file.version for file in builders(self.resolver, files)}, dict.fromkeys(("pip", "setuptools", "wheel"), "1"))

    def test_another_hash_stops_it(self) -> None:
        self.internet.wheel("lib", "1")
        self.internet.files["https://files.example/lib-1-py3-none-any.whl"] = wheel("lib", "1", "evil")
        with self.assertRaisesRegex(Invalid, "isn't the announced file"):
            self.chosen("lib")


class GitHubTests(OnlineCase):
    def release(self, tag: str, *assets: str, **fields: object) -> dict:
        files = [{"name": name, "browser_download_url": f"https://e/{name}", "size": 1, "digest": "sha256:ab"} for name in assets]
        return {"tag_name": tag, "published_at": "2026-12-01", "draft": False, "prerelease": False, "assets": files, **fields}

    def test_which_file_of_a_release(self) -> None:
        self.internet.releases = [
            self.release("v3", "t.whl", prerelease=True),
            self.release("v2.1", "pcm-tool.zip", "pcm-lib.zip", "notes.pdf"),
            self.release("v2.0", "tool-2.0.whl", "tool.zip"),
            self.release("v1"),
        ]
        with self.assertRaisesRegex(Invalid, "2.1 has several files. Choose one: pcm-tool.zip, pcm-lib.zip") as refused:
            online.github_file("o/tool", "", "")
        self.assertEqual(refused.exception.extra["files"], ["pcm-tool.zip", "pcm-lib.zip"])
        self.assertEqual(online.github_file("o/tool", "", "pcm-tool.zip").version, "2.1")
        # The file chosen for one version, in another one.
        self.assertEqual(online.github_file("o/tool", "2.0", "tool-1.9.whl").filename, "tool-2.0.whl")
        self.assertEqual(online.github_file("o/tool", "2.0", "").sha256, "ab")
        self.assertEqual(online.github_file("o/tool", "v2.0", "").sha256, "ab")
        self.assertEqual(online.github_file("o/tool", "1", "").url, "https://github.com/o/tool/archive/refs/tags/v1.zip")
        with self.assertRaisesRegex(Invalid, "has no release 9"):
            online.github_file("o/tool", "9", "")


class FakeRunner:
    """Runs ``in_runner`` here. ``pip`` only unpacks, and a source package says what it needs when it is built."""

    def __init__(self, root: Path, files: Path) -> None:
        self.root, self.files = root, files

    def give(self, step_id: str, folder: Path) -> StepResult:
        shutil.copytree(folder, self.root / step_id)
        return StepResult(ok=True)

    def step(self, step) -> StepResult:
        assert step.argv[2] == f"{FILES_DIR}/in_runner.py" and (self.files / "in_runner.py").is_file()
        folder = self.root / step.id
        folder.mkdir()
        if step.argv[3] == "look":
            (folder / "look.json").write_text(json.dumps(LOOK))
            return StepResult(ok=True, folder=folder)
        with contextlib.chdir(folder):
            answer = in_runner.build(self.root / step.argv[4].removeprefix(f"{STEPS_DIR}/"))
            Path("plugin.json").write_text(json.dumps(answer))
        return StepResult(ok=True, folder=folder)

    @staticmethod
    def pip(_packages: Path, target: Path, files: list[Path]) -> None:
        for file in files:
            if file.suffix == ".whl":
                zipfile.ZipFile(file).extractall(target)
            else:
                name, _, version = file.name.removesuffix(".tar.gz").rpartition("-")
                info = target / f"{name}-{version}.dist-info"
                info.mkdir(parents=True)
                (info / "METADATA").write_text(f"Name: {name}\nVersion: {version}\nRequires-Dist: late\n")


SHOW = "import shared_lib\ndef main():\n    print('NAME', shared_lib.VERSION)\n"


def user(role: str) -> AuthenticatedUser:
    return AuthenticatedUser(email=f"{role}@example.org", name=role, role=role, auth_type="session", scopes=["*"])


def workflow(*commands: str) -> WorkflowDefinition:
    steps = [{"id": f"s{number}", "name": "S", "command": command} for number, command in enumerate(commands)]
    return WorkflowDefinition.model_validate({"schema": "prism.workflow/1", "name": "W", "steps": steps})


@requires_scratch_postgres("plugins")
class PluginCase(OnlineCase):
    def setUp(self) -> None:
        super().setUp()
        import app.main as main

        self.app = main.app
        scratch = scratch_schema(self, "plugins", ledgers=(WORKSPACE_LEDGER,))
        self.connect = scratch.connection
        self.queue: list[tuple[dict, str]] = []
        runner = mock.Mock()
        runner.return_value.workflow = self.runner
        for target, name, value in (
            (store, "connect", scratch.connection),
            (store.settings, "KICAD_PROJECTS_ROOT", str(self.root)),
            (jobs, "OutputRunner", runner),
            (jobs.JobKind, "enqueue", self.enqueue),
            (in_runner, "WORK", self.root / "work"),
            (in_runner, "_pip", FakeRunner.pip),
            (use, "PLUGINS_DIR", (self.root / "run").as_posix()),
            (use, "worker_kicad_version", lambda: "10.0.4"),
        ):
            self.enterContext(mock.patch.object(target, name, value))
        for name in ("pip", "setuptools", "wheel"):
            self.internet.wheel(name, "1")
        for version in ("1.0", "2.0"):
            self.internet.wheel("lib", version, files={"shared_lib.py": f"VERSION = '{version}'\n"})
        for name, needs in (("one", "lib<2"), ("two", "lib")):
            files = {f"{name}.py": SHOW.replace("NAME", name)}
            self.internet.wheel(name, "1.0", needs, files=files, scripts=f"{name} = {name}:main")

    def enqueue(self, payload: dict, *, requested_by: str, **_options) -> dict:
        self.queue.append((payload, requested_by))
        return {"job_id": f"job-{len(self.queue)}"}

    @contextmanager
    def runner(self, _project: Path, *, files: Path, cancel):
        yield FakeRunner(Path(tempfile.mkdtemp(dir=self.root)), files)

    def work(self) -> dict:
        """What the worker does with the last request."""

        payload, by = self.queue.pop()
        staging = Path(tempfile.mkdtemp(dir=self.root))
        context = SimpleNamespace(
            payload=payload, job={"requested_by": by}, staging_dir=staging, progress=mock.Mock(), check_cancelled=mock.Mock()
        )
        with mock.patch("builtins.print"):
            return dict(jobs.install_job(context).details)

    def call(self, method: str, path: str = "", body=None, role: str = "admin", etag: str = "", **options):
        headers = {"If-Match": etag} if etag else {}
        return request(self.app, method, f"/api/settings/plugins{path}", user=user(role), body=body, headers=headers, **options)

    def install(self, package: str, **body: object) -> dict:
        answer = self.call("POST", "", {"source": {"kind": "pypi", "package": package}, **body})
        self.assertEqual(answer.status, 202, answer.text)
        self.work()
        return self.call("GET", f"/{answer.json['id']}").json["plugin"]

    def upload(self, name: str, content: bytes):
        head = f'--b\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n\r\n'.encode()
        return self.call("POST", "/upload", raw=head + content + b"\r\n--b--\r\n", content_type="multipart/form-data; boundary=b")

    def run_command(self, definition: WorkflowDefinition, name: str) -> subprocess.CompletedProcess[str]:
        shutil.rmtree(self.root / "run", ignore_errors=True)
        staged = self.root / "run"
        use.stage(use.used_by(definition), staged)
        return subprocess.run([sys.executable, "-I", staged / "bin" / name], capture_output=True, text=True, check=False)


class InstallTests(PluginCase):
    def test_two_plugins_with_two_versions_of_one_library(self) -> None:
        one, two = self.install("one"), self.install("Two")
        self.assertEqual((one["version"], one["commands"], one["ready"]), ("1.0", ["one"], True))
        both = workflow("one {board}", "sh -c 'two | cat'")
        self.assertEqual([plugin["id"] for plugin in use.used_by(both)], ["one", "two"])
        self.assertEqual(self.run_command(both, "one").stdout, "one 1.0\n")
        self.assertEqual(self.run_command(both, "two").stdout, "two 2.0\n")
        files = {file["name"]: (file["version"], file["role"]) for file in self.call("GET", "/two").json["versions"][0]["files"]}
        self.assertEqual(files, {"two": ("1.0", "plugin"), "lib": ("2.0", "libraries"), "pip": ("1", "builders")})
        self.assertEqual(two["installed_by"], "admin@example.org")

    def test_a_workflow_gets_only_the_plugins_it_names(self) -> None:
        self.install("one")
        for command in ("one", "./x/one", "sh -c 'cd a && one -b'"):
            self.assertEqual(len(use.used_by(workflow(command))), 1, command)
        for command in ("someone", "one.py", "two one-x", "make --one"):
            self.assertEqual(use.used_by(workflow(command)), [], command)
        with mock.patch.object(use.workflows, "file_content", lambda *_: ("run.sh", b"#!/bin/sh\none\n")):
            named = workflow("sh {files}/run.sh").model_copy(update={"files": [SimpleNamespace(sha256="x")]})
            self.assertEqual(len(use.used_by(named)), 1)

    def test_installing_again_uses_the_same_files(self) -> None:
        self.install("two")
        self.internet.wheel("lib", "3.0")
        self.call("POST", "/two/install", {})
        self.work()
        versions = self.call("GET", "/two").json["versions"]
        self.assertEqual([file["version"] for file in versions[0]["files"] if file["name"] == "lib"], ["2.0"])
        self.assertEqual(len(versions), 1)
        self.internet.lists["two"].clear()
        self.internet.wheel("two", "1.0", files={"two.py": "changed"})
        self.call("POST", "/two/install", {})
        with self.assertRaisesRegex(PermanentJobError, "isn't the file that was installed before"):
            self.work()

    def test_an_update_and_back(self) -> None:
        before = self.install("one")
        self.internet.wheel("one", "1.1", files={"one.py": "def main(): print('new')"}, scripts="one = one:main")
        self.call("POST", "/one/install", {})
        self.work()
        now = self.call("GET", "/one").json
        self.assertEqual((now["plugin"]["version"], [one["version"] for one in now["versions"]]), ("1.1", ["1.1", "1.0"]))
        digest = now["versions"][1]["digest"]
        self.assertEqual(self.call("POST", f"/one/versions/{digest}/use", etag=before["etag"]).status, 412)
        back = self.call("POST", f"/one/versions/{digest}/use", etag=now["plugin"]["etag"])
        self.assertEqual((back.status, back.json["version"]), (200, "1.0"))
        store.installed_file("one", now["versions"][0]["digest"]).unlink()
        gone = self.call("POST", f"/one/versions/{now['versions'][0]['digest']}/use", etag=back.json["etag"])
        self.assertEqual((gone.status, gone.json["detail"]), (409, "That version isn't on the server. Install it again"))
        said = [(one["change"], one["version"], one["changed_by"]) for one in self.call("GET", "/one").json["changes"]]
        admin = "admin@example.org"
        self.assertEqual(said, [("Now uses", "1.0", admin), ("Installed", "1.1", admin), ("Installed", "1.0", admin), ("Added", "", admin)])

    def test_what_an_old_package_needs_is_known_only_once_built(self) -> None:
        self.internet.put("old", "old-1.tar.gz", source("old", "1", {"setup.py": ""}))
        self.internet.wheel("late", "1", files={"late.py": ""})
        self.install("old")
        files = [file["name"] for file in self.call("GET", "/old").json["versions"][0]["files"]]
        self.assertEqual(sorted(files), ["late", "old", "pip", "setuptools", "wheel"])

    def test_a_failed_installation_leaves_the_version_in_use(self) -> None:
        self.install("one")
        self.internet.wheel("one", "2.0", "nowhere")
        self.call("POST", "/one/install", {})
        with self.assertRaisesRegex(PermanentJobError, "there is no package nowhere"):
            self.work()
        self.call("POST", "/one/install", {})
        with mock.patch.object(jobs, "OutputRunner", side_effect=RunnerUnavailable("The output runner isn't running.")):
            with self.assertRaisesRegex(PermanentJobError, "adding workflows to COMPOSE_PROFILES"):
                self.work()
        self.assertEqual(self.call("GET", "/one").json["plugin"]["version"], "1.0")

    def test_a_package_of_kicads_manager_starts_a_file(self) -> None:
        about = {"identifier": "org.example.tool", "name": "Tool", "versions": [{"version": "1.2", "kicad_version_max": "9.0"}]}
        run = "import helper\nif __name__ == '__main__':\n    print('tool', helper.x)\n"
        window = "if __name__ == '__main__': pass"
        files = {"plugins/run.py": run, "plugins/helper.py": "x = 1", "plugins/__init__.py": window, "resources/icon.png": "x"}
        added = self.upload("tool.zip", zipped({"metadata.json": json.dumps(about), **files}))
        self.assertEqual((added.status, added.json["id"], added.json["name"]), (202, "org-example-tool", "Tool"), added.text)
        self.work()
        view = self.call("GET", "/org-example-tool").json["plugin"]
        start = "org_example_tool/run.py"
        self.assertEqual((view["commands"], view["about"]["starts"], view["about"]["kicad"]), ([], [start], ["", "9.0"]))
        body = {"starts": {"tool": start}}
        self.assertEqual(self.call("PATCH", "/org-example-tool", body, etag=view["etag"]).json["commands"], ["tool"])
        # It says it is for KiCad 9, and this server has 10: the page shows it, and the command runs.
        self.assertEqual(self.run_command(workflow("tool"), "tool").stdout, "tool 1\n")
        again = self.upload("tool.zip", zipped({"metadata.json": json.dumps({**about, "versions": [{"version": "1.3"}]}), **files}))
        self.assertEqual((again.status, self.queue[-1][0]["version"]), (202, "1.3"))
        newer = self.queue[-1][0]["source"]
        self.work()
        self.assertEqual(self.call("GET", "/org-example-tool").json["plugin"]["source"], newer)
        self.call("POST", "/org-example-tool/install", {})
        self.assertEqual(self.queue[-1][0]["source"], newer)
        self.assertEqual(self.upload("t.txt", b"x").status, 422)

    def starts(self, version: str, **files: str) -> list[str]:
        """The files offered for a command, of a package with ``files``."""

        about = {"identifier": "org.example.tool", "name": "Tool", "versions": [{"version": version}]}
        plugins = {f"plugins/{name.replace('__', '.', 1)}": text for name, text in files.items()}
        self.upload("tool.zip", zipped({"metadata.json": json.dumps(about), **plugins}))
        self.work()
        return self.call("GET", "/org-example-tool").json["plugin"]["about"]["starts"]

    def test_the_files_offered_for_a_command(self) -> None:
        native = "\x7fELF"
        with self.subTest("programs, of Python or not"):
            files = {"cli__py": "if (__name__ == '__main__'):\n    pass", "helper__py": "", "tool": native, "lib__so": native, "run__sh": "#!/bin/sh"}
            self.assertEqual(self.starts("1.0", **files), [f"org_example_tool/{name}" for name in ("cli.py", "run.sh", "tool")])
        with self.subTest("nothing looks like one, so all are"):
            self.assertEqual(self.starts("1.1", cli__py="import sys", other__py="", note__txt="x"), ["org_example_tool/cli.py", "org_example_tool/other.py"])

    @unittest.skipUnless(sys.platform == "linux", "a script with an interpreter is started by Linux")
    def test_a_program_that_is_not_python(self) -> None:
        self.starts("1.0", tool="#!/bin/sh\necho native")
        view = self.call("GET", "/org-example-tool").json["plugin"]
        self.call("PATCH", "/org-example-tool", {"starts": {"tool": "org_example_tool/tool"}}, etag=view["etag"])
        shown = self.run_command(workflow("tool"), "tool")
        self.assertEqual(shown.stdout, "native\n", shown.stderr)

    def test_a_file_that_belongs_to_a_package(self) -> None:
        """Fabrication Toolkit's own page starts it with ``python -m``, from the folder above the plugin's."""

        about = {"identifier": "org.example.JLC-tool", "name": "Tool", "versions": [{"version": "1.0"}]}
        cli = "import sys\nfrom .sub.helper import x\nif __name__ == '__main__':\n    print(x, sys.argv[1:], __package__)\n"
        files = {"plugins/__init__.py": "", "plugins/cli.py": cli, "plugins/sub/helper.py": "from ..top import x", "plugins/top.py": "x = 5"}
        self.upload("tool.zip", zipped({"metadata.json": json.dumps(about), **files}))
        self.work()
        view = self.call("GET", "/org-example-jlc-tool").json["plugin"]
        self.assertEqual(view["about"]["starts"], ["org_example_JLC-tool/cli.py"])  # The folder has the name KiCad gives it.
        self.call("PATCH", "/org-example-jlc-tool", {"starts": {"tool": "org_example_JLC-tool/cli.py"}}, etag=view["etag"])
        shown = self.run_command(workflow("tool"), "tool")
        self.assertEqual(shown.stdout, "5 [] org_example_JLC-tool\n", shown.stderr)

    def test_a_plugin_that_finishes_its_installation_when_kicad_loads_it(self) -> None:
        load = "import pathlib\npathlib.Path(__file__).with_name('ready.py').write_text('x = 5')\nimport pcbnew_window_of_kicad\n"
        about = {"identifier": "tool", "name": "Tool", "versions": [{"version": "1.0"}]}
        files = {"plugins/__init__.py": load, "plugins/cli.py": "from ready import x\nif __name__ == '__main__':\n    print(x)\n"}
        self.upload("tool.zip", zipped({"metadata.json": json.dumps(about), **files}))
        self.work()
        view = self.call("GET", "/tool").json["plugin"]
        self.assertEqual(view["about"]["starts"], ["tool/cli.py"])
        self.call("PATCH", "/tool", {"starts": {"tool": "tool/cli.py"}}, etag=view["etag"])
        shown = self.run_command(workflow("tool"), "tool")
        self.assertEqual(shown.stdout, "5\n", shown.stderr)

    def test_other_packages_with_a_plugin(self) -> None:
        self.internet.wheel("late", "3.0", files={"late.py": ""})
        view = self.install("one")
        self.assertEqual(view["source"]["extras"], [])
        self.assertEqual(self.call("POST", "/one/install", {"version": "1.0", "extras": ["late<4"]}).status, 202)
        self.work()
        view = self.call("GET", "/one").json["plugin"]
        self.assertEqual(view["source"]["extras"], ["late<4"])
        digest = use.used_by(workflow("one"))[0]["digest"]
        with tarfile.open(store.installed_file("one", digest)) as installed:
            self.assertTrue(any(name.endswith("late.py") for name in installed.getnames()))
        self.call("POST", "/one/install", {})  # An update keeps them.
        self.assertEqual(self.queue.pop()[0]["source"]["extras"], ["late<4"])
        self.assertEqual(self.call("POST", "/one/install", {"extras": ["late @ https://x/y.whl"]}).status, 422)
        self.assertEqual(self.call("POST", "", {"source": {"kind": "pypi", "package": "two", "extras": ["-r x"]}}).status, 422)

    def test_a_plugin_that_prism_knows(self) -> None:
        self.internet.wheel("kikit", "1.8.1", files={"one.py": "def main(): pass"}, scripts="kikit = one:main")
        view = self.install("KiKit")
        self.assertEqual((view["source"]["extras"], view["commands"]), (["setuptools<81"], ["kikit"]))
        self.assertEqual(view["name"], "KiKit")
        self.assertEqual((view["tested"]["version"], view["tested"]["pypi"]), ("1.8.1", "KiKit"))
        for one in json.loads(Path(tested.__file__).with_name("tested.json").read_text(encoding="utf-8"))["plugins"]:
            with self.subTest(one["identifier"]):
                store._check_starts(one.get("starts", {}))
                self.assertTrue(one.get("starts") or one.get("pypi"))
                for text in one.get("extras", []):
                    packages.requirement(text, "x")

    def test_a_command_that_can_not_start_says_why(self) -> None:
        self.install("one")
        store.installed_file("one", use.used_by(workflow("one"))[0]["digest"]).unlink()
        self.assertIn("one: one 1.0 isn't on this server. An administrator has to install it again.", self.run_command(workflow("one"), "one").stderr)


class AdministrationTests(PluginCase):
    def test_two_plugins_can_not_have_the_same_command(self) -> None:
        one = self.install("one")
        self.internet.wheel("copy", "1", files={"copy_.py": ""}, scripts="one = copy_:main")
        self.call("POST", "", {"source": {"kind": "pypi", "package": "copy"}})
        with self.assertRaisesRegex(PermanentJobError, "one already has the command one. Turn it off first"):
            self.work()
        self.assertEqual(self.call("PATCH", "/one", {"enabled": False}, etag=one["etag"]).json["enabled"], False)
        self.assertEqual(use.used_by(workflow("one")), [])
        self.call("POST", "/copy/install", {})
        self.work()
        off = self.call("GET", "/one").json["plugin"]
        self.assertEqual(self.call("PATCH", "/one", {"enabled": True}, etag=off["etag"]).json["code"], "command_taken")
        for starts in ({"kicad-cli": "a.py"}, {"a b": "a.py"}, {"x": "../a.py"}, {"x": "/a.py"}, {"x": "a;b"}):
            self.assertIn(self.call("PATCH", "/one", {"starts": starts, "enabled": True}, etag=off["etag"]).status, (409, 422), starts)

    def test_a_removed_plugin_keeps_its_versions_for_the_builds_that_name_them(self) -> None:
        one = self.install("one")
        used = use.used_by(workflow("one"))
        self.assertEqual(self.call("DELETE", "/one", etag=one["etag"]).status, 204)
        self.assertEqual((self.call("GET").json, use.used_by(workflow("one"))), ([], []))
        with mock.patch.object(use, "used_by", lambda _definition: used):
            self.assertEqual(self.run_command(workflow("one"), "one").stdout, "one 1.0\n")
        self.assertEqual({file["name"] for file in use.locked(used)[0]["files"]}, {"one", "lib", "pip"})
        back = self.call("POST", "", {"source": {"kind": "pypi", "package": "one"}})
        self.assertEqual((back.status, back.json["version"]), (202, ""))
        self.assertEqual(self.call("POST", "", {"source": {"kind": "pypi", "package": "one"}}).json["code"], "already_added")

    def test_only_administrators(self) -> None:
        self.install("one")
        paths = (
            ("GET", "", None), ("GET", "/one", None), ("GET", "/one/releases", None), ("DELETE", "/one", None),
            ("POST", "", {"source": {"kind": "pypi", "package": "x"}}), ("POST", "/one/install", {}),
            ("PATCH", "/one", {}), ("POST", "/one/versions/x/use", None), ("POST", "/upload", None), ("POST", "/check", None),
        )
        for method, path, body in paths:
            for role in ("viewer", "designer"):
                with self.subTest(method=method, path=path, role=role):
                    self.assertEqual(self.call(method, path, body, role=role).status, 403)
        self.assertEqual(self.call("PATCH", "/one", {"pinned": True}).status, 428)
        self.assertEqual(self.call("GET", "/nothing").status, 404)
        self.assertEqual([one["version"] for one in self.call("GET", "/one/releases").json], ["1.0"])

    def test_a_source_that_can_not_work_is_not_added(self) -> None:
        with mock.patch.object(online, "github_file", side_effect=Invalid("Choose one: a, b", code="choose_file", files=["a", "b"])):
            answer = self.call("POST", "", {"source": {"kind": "github", "repository": "o/tool"}})
        self.assertEqual((answer.status, answer.json["code"], answer.json["files"]), (422, "choose_file", ["a", "b"]))
        self.assertEqual(self.call("POST", "", {"source": {"kind": "pypi", "package": "nothing"}}).status, 422)
        self.assertEqual((self.call("GET").json, self.queue), ([], []))

    def test_sources_that_are_not_an_address(self) -> None:
        for source_ in (
            {"kind": "pypi", "package": "a/../b"}, {"kind": "github", "repository": "o"}, {"kind": "github", "repository": "o/../x"},
            {"kind": "url", "url": "https://x"}, {"kind": "upload", "file": "a.zip", "sha256": "x"},
        ):
            with self.subTest(source_):
                self.assertEqual(self.call("POST", "", {"source": source_}).status, 422)


class RangeTests(unittest.TestCase):
    def test_the_range_in_words(self) -> None:
        for wanted, words in ((("9.0", "9.0"), "9.0"), (("6.0", "9.1"), "6.0 to 9.1"), (("7.0", ""), "7.0 or later"), (("", "9"), "9 or earlier")):
            self.assertEqual(use.kicad_range(wanted), f"KiCad {words}")

    def test_the_range_of_kicad(self) -> None:
        for kicad, wanted, fits in (
            ("10.0.4", ("6.0", "10"), True), ("10.0.4", ("6.0", "10.0"), True), ("10.0.4", ("7.0", ""), True),
            ("10.0.4", ("", ""), True), ("10.0.4", ("6.0", "9.0"), False), ("10.0.4", ("10.1", ""), False), ("", ("99", ""), True),
        ):
            with self.subTest(kicad=kicad, wanted=wanted):
                self.assertEqual(use.fits(kicad, wanted), fits)


if __name__ == "__main__":
    unittest.main()
