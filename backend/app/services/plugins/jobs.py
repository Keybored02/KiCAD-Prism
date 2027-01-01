"""Installing a plugin: the worker downloads and checks the files, the output runner builds them.

The worker never runs a downloaded file. The runner does, because a package
without a wheel builds itself with its own code, and there it has no network.
"""

from __future__ import annotations

import json
import shutil
from collections.abc import Mapping
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from app.core.errors import Conflict, Invalid
from app.services.job_kinds import JobKind, JobSubject
from app.services.job_runtime import JobContext, JobResult, PermanentJobError
from app.services.output_runner.client import FILES_DIR, STEPS_DIR, OutputRunner, RunnerUnavailable, Step, StepResult
from app.services.output_runner.handover import DoesNotFit, Limits
from app.services.plugins import online, packages, repositories, store
from app.services.plugins.online import Downloads, RemoteFile
from app.services.plugins.packages import PackageFile
from app.services.plugins.resolve import Resolver, System, builders, missing, place

BUILD_SECONDS = 10 * 60
MAX_INSTALLED_BYTES = 400 * 1024 * 1024
#: An old source package says what it needs only once it is built. Then the build is done again.
MAX_BUILDS = 3
_SCRIPT = Path(__file__).with_name("in_runner.py")


def request(plugin: str, source: Mapping[str, Any], version: str, *, by: str) -> str:
    """Queue an installation. ``version`` empty is the newest one. Returns the job."""

    payload = {"plugin": plugin, "source": dict(source), "version": version}
    key = json.dumps([plugin, payload["source"], version], sort_keys=True)
    return str(PLUGIN_INSTALL.enqueue(payload, subject=JobSubject(), artifact_key=key, requested_by=by)["job_id"])


@dataclass(frozen=True, slots=True)
class _Installed:
    files: list[RemoteFile]
    about: PackageFile
    answer: Mapping[str, Any]
    system: System
    archive: Path


def install_job(context: JobContext) -> JobResult:
    payload, by = context.payload, str(context.job.get("requested_by") or "")
    plugin = str(payload["plugin"])
    try:
        done = _Installation(context, plugin, payload["source"], str(payload["version"])).run()
        version = str(done.answer["version"] or done.about.version or payload["version"] or "1")
        files = [file.as_dict() for file in done.files]
        python = ".".join(map(str, done.system.python))
        digest = store.digest_of(files, python)
        _keep(done.archive, store.installed_file(plugin, digest))
        store.publish(
            plugin,
            digest=digest,
            version=version,
            files=files,
            commands=_commands(done.answer),
            about={
                "title": done.about.title or _written(payload["source"], done.about.name),
                "summary": done.about.summary,
                "license": done.about.license,
                "homepage": done.about.homepage,
                "kicad": list(done.about.kicad),
                "python": python,
                "starts": [str(name) for name in done.answer["starts"]],
                "size": done.archive.stat().st_size,
                "source": payload["source"],
            },
            by=by,
        )
    except RunnerUnavailable as error:
        raise PermanentJobError(
            f"{error} An administrator turns it on by adding workflows to COMPOSE_PROFILES.", code="output-runner-off"
        ) from error
    except (Invalid, Conflict, DoesNotFit) as error:
        raise PermanentJobError(str(error), code="plugin-not-installed") from error
    message = f"Version {version} installed"
    print(message, flush=True)
    return JobResult(message=message, details={"plugin": plugin, "version": version, "digest": digest})


def _written(source: Mapping[str, Any], name: str) -> str:
    """A package's name as its author writes it. Its file has it in lower case."""

    package = str(source.get("package") or "")
    return package if store.slug(package) == store.slug(name) else name


def _commands(answer: Mapping[str, Any]) -> dict[str, str]:
    """The commands the package declares. The build ran its code, so they are checked like any input."""

    found = {str(name): str(target) for name, target in answer["commands"].items()}
    return {name: target for name, target in found.items() if store.is_command(name, target)}


def _keep(archive: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(".tmp")
    shutil.copyfile(archive, temporary)
    temporary.replace(target)


class _Installation:
    def __init__(self, context: JobContext, plugin: str, source: Mapping[str, Any], version: str) -> None:
        self._context, self._plugin, self._source, self._version = context, plugin, source, version
        self._downloads = Downloads(
            context.staging_dir / "downloads", self._say, repositories.private_hosts(source)
        )
        self._before = store.versions(plugin)

    @staticmethod
    def _say(line: str) -> None:
        print(line, flush=True)

    def _progress(self, message: str, percent: float) -> None:
        self._context.progress(stage="install", message=message, percent=percent, force=True)

    def run(self) -> _Installed:
        staging = self._context.staging_dir
        empty, scripts = staging / "project", staging / "scripts"
        empty.mkdir()
        scripts.mkdir()
        shutil.copyfile(_SCRIPT, scripts / _SCRIPT.name)
        limits = Limits(file_bytes=MAX_INSTALLED_BYTES, step_bytes=MAX_INSTALLED_BYTES, files=10)
        self._progress("Waiting for the output runner", 5)
        cancel = self._context.check_cancelled
        with OutputRunner(limits=limits).workflow(empty, files=scripts, cancel=cancel) as runner:
            system = System.of(self._answer(self._script(runner, "look", "look"), "look.json"))
            self._progress("Downloading", 15)
            resolver = Resolver(system, self._downloads, cancel=cancel)
            plugin = self._plugin_file(resolver)
            about = resolver.read(plugin)
            self._check_same_file(plugin, about)
            wanted = [packages.requirement(text, plugin.name) for text in about.requires]
            wanted += [packages.requirement(text, "The administrator") for text in self._source.get("extras") or ()]
            for number in range(MAX_BUILDS):
                files = self._as_before(plugin, system) or self._everything(resolver, plugin, wanted)
                self._progress("Installing", 60)
                folder = staging / f"packages-{number}"
                place(files, self._downloads, folder)
                (folder / "plugin.json").write_text(json.dumps({"folder": about.folder, "into": about.into}))
                given = runner.give(f"packages-{number}", folder)
                if not given.ok:
                    raise Invalid(f"The plugin can't be installed: {given.reason}")
                built = self._script(runner, f"build-{number}", "build", f"{STEPS_DIR}/packages-{number}")
                answer = self._answer(built, "plugin.json")
                more = missing(answer, system)
                if not more:
                    archive = staging / "plugin.tar"
                    shutil.copyfile(built.folder / "plugin.tar", archive)
                    return _Installed(files, about, answer, system, archive)
                self._say(f"It also needs {', '.join(map(str, more))}")
                wanted += more
                self._before = []
        raise Invalid(f"The plugin needs {', '.join(sorted({need.name for need in more}))}, which can't be installed")

    def _script(self, runner: Any, step: str, *arguments: str) -> StepResult:
        argv = ("/usr/bin/python3", "-I", f"{FILES_DIR}/{_SCRIPT.name}", *arguments)
        result = runner.step(Step(step, argv, timeout=BUILD_SECONDS))
        if result.log.strip():
            self._say(result.log.rstrip())
        if not result.ok:
            raise Invalid(f"The plugin can't be installed: {result.reason}. The job's log has the details")
        return result

    @staticmethod
    def _answer(result: StepResult, name: str) -> dict[str, Any]:
        """What the script wrote. After a build the plugin's code may have changed it, so its shape is checked."""

        try:
            answer = json.loads((result.folder / name).read_text(encoding="utf-8"))
            for key in ("packages", "commands", "markers"):
                if not isinstance(answer.get(key, {}), dict):
                    raise ValueError(key)
            return answer
        except (OSError, ValueError, AttributeError, RecursionError) as error:
            raise Invalid("The plugin's build left no readable result") from error

    # -- the files --------------------------------------------------------------

    def _plugin_file(self, resolver: Resolver) -> RemoteFile:
        source, version = self._source, self._version
        kind = source["kind"]
        if kind == "pypi":
            wanted = f"{source['package']}=={version}" if version else str(source["package"])
            needed = packages.requirement(wanted, "The administrator")
            file = resolver.only(needed)
        elif kind == "repository":
            file = repositories.file_of(source, version)
        elif kind == "github":
            file = online.github_file(str(source["repository"]), version, str(source.get("file") or ""))
        else:
            file = RemoteFile(self._plugin, version, str(source["file"]), "", str(source["sha256"]))
        if not file.url:
            return self._uploaded(file)
        return replace(self._downloads.get(file), role="plugin")

    def _uploaded(self, file: RemoteFile) -> RemoteFile:
        kept = store.upload_file(file.sha256)
        if not kept.is_file():
            raise Invalid(f"{file.filename} isn't on the server anymore. Upload it again")
        target = self._downloads.path(file)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(kept, target)
        return replace(file, size=target.stat().st_size, role="plugin")

    def _check_same_file(self, plugin: RemoteFile, about: PackageFile) -> None:
        """A version that was installed before must be the same file now."""

        version = about.version or plugin.version
        for before in self._before:
            known = next(file for file in before["files"] if file["role"] == "plugin")
            if (before["version"], known["filename"]) == (version, plugin.filename) and known["sha256"] != plugin.sha256:
                raise Invalid(
                    f"{plugin.filename} isn't the file that was installed before: its SHA-256 is {plugin.sha256}, "
                    f"not {known['sha256']}"
                )

    def _as_before(self, plugin: RemoteFile, system: System) -> list[RemoteFile]:
        """The same files, when this version was installed before for the same Python."""

        python = ".".join(map(str, system.python))
        for before in self._before:
            files = [RemoteFile(**file) for file in before["files"]]
            same_extras = before["about"]["source"].get("extras") == self._source.get("extras")
            if same_extras and before["about"]["python"] == python and any(
                (file.role, file.sha256) == ("plugin", plugin.sha256) for file in files
            ):
                return [file if file.role == "plugin" else self._downloads.get(file) for file in files]
        return []

    def _everything(self, resolver: Resolver, plugin: RemoteFile, wanted: list[Any]) -> list[RemoteFile]:
        libraries = list(resolver.resolve(wanted, plugin.name).values()) if wanted else []
        return [plugin, *libraries, *builders(resolver, [plugin, *libraries])]


PLUGIN_INSTALL = JobKind(
    store.INSTALL, install_job, resources={"prism_worker": 1, "output_runner": 1}, max_attempts=1
)
JOB_KINDS = (PLUGIN_INSTALL,)
