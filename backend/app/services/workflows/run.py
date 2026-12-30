"""Run a workflow's steps in the output runner and keep the files it asks for.

A step that fails doesn't stop the others. The ones that need its files are
skipped, and the report says why. Nothing here touches the repository.
"""

from __future__ import annotations

import hashlib
import re
import shlex
import shutil
import time
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal

from app.services.output_runner.client import FILES_DIR, OUT_DIR, PROJECT_DIR, STEPS_DIR, Step, StepResult, Workflow
from app.services.workflows import builtin
from app.services.workflows.definition import (
    OptionValue,
    SwitchOption,
    WorkflowDefinition,
    WorkflowKeep,
    WorkflowStep,
    arguments,
    fill,
    placeholders,
)
from app.services.workflows.source import Source

#: For a workflow whose steps don't ask for more.
WORKFLOW_SECONDS = 15 * 60
MAX_NOTES = 50

_MISSING = {
    "board": "the project has no board",
    "schematic": "the project has no schematic",
    "jobset": "the project has no KiCad jobset",
}
_UNSAFE = re.compile(r'[\x00-\x1f\x7f\\/:*?"<>|]')
_COLOURS = re.compile(r"\x1b\[[0-9;]*m")
_PRISM_FOLDER = "_prism"
#: What the page shows of a step's log, and of all of them. The job's own log has every line.
_STEP_LOG, _ALL_LOGS = 4000, 200_000
_SHOWN: dict[str, str] = {"done": "success", "failed": "failure", "skipped": "skipped", "off": "skipped"}


@dataclass(slots=True)
class StepReport:
    id: str
    name: str
    variant: str
    status: Literal["done", "failed", "skipped", "off"]
    reason: str = ""
    elapsed_ms: int = 0
    files: int = 0
    notes: list[str] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class KeptFile:
    #: Inside the folder of ``save_to``.
    path: str
    step: str
    variant: str
    domain: str
    replaces: str
    attach: bool
    size: int
    sha256: str


@dataclass(slots=True)
class Report:
    steps: list[StepReport] = field(default_factory=list)
    files: list[KeptFile] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return all(step.status in ("done", "off") for step in self.steps)

    def as_dict(self) -> dict[str, Any]:
        return {"ok": self.ok, "steps": [asdict(step) for step in self.steps], "files": [asdict(f) for f in self.files]}


def option_texts(definition: WorkflowDefinition, chosen: Mapping[str, OptionValue]) -> dict[str, str]:
    """What ``{option.…}`` stands for: the value, or a switch's text when it is on."""

    texts = {}
    for key, option in definition.options.items():
        value = chosen.get(key, option.default)
        texts[f"option.{key}"] = (option.value if value else "") if isinstance(option, SwitchOption) else str(value)
    return texts


def keep_pattern(files: str) -> re.Pattern[str]:
    """``files`` as an expression. The first group is what follows its fixed folders."""

    parts = files.split("/")
    fixed = 0
    while fixed < len(parts) - 1 and not re.search(r"[*?]", parts[fixed]):
        fixed += 1
    head = "".join(re.escape(part) + "/" for part in parts[:fixed])
    rest = re.escape("/".join(parts[fixed:]))
    rest = rest.replace(r"\*\*/", "(?:.*/)?").replace(r"\*\*", ".*").replace(r"\*", "[^/]*").replace(r"\?", "[^/]")
    return re.compile(f"{head}({rest})", re.DOTALL)


def safe_path(path: str) -> str:
    """``path`` without empty parts, or an empty string when it can't go in the project."""

    parts = [part.strip() for part in path.split("/") if part.strip()]
    if any(part.startswith(".") or _UNSAFE.search(part) for part in parts):
        return ""
    return "/".join(parts)


def _folders_of(path: str) -> list[str]:
    parts = path.split("/")
    return ["/".join(parts[:end]) for end in range(1, len(parts))]


def _explained(reason: str, command: str) -> str:
    """A command the container doesn't have is most often one of a plugin."""

    if reason == f"{command}: No such file or directory" and "/" not in command:
        return f"{command} isn't installed. An administrator can add it in Settings > Plugins"
    if reason == "exit code 127":
        return f"{reason}: a command isn't installed. An administrator can add it in Settings > Plugins"
    return reason


def _shortened(log: str, size: int) -> str:
    """The start of a long log, with the command and often the error, and its end."""

    if len(log) <= size:
        return log
    return f"{log[: size // 4].rpartition('\n')[0]}\n…\n{log[-(size * 3 // 4) :].partition('\n')[2]}"


def title(step: WorkflowStep, variant: str) -> str:
    return f"{step.name} ({variant})" if variant else step.name


def planned(definition: WorkflowDefinition, variants: Sequence[str], until: str = "") -> list[tuple[WorkflowStep, str]]:
    """The steps in the order they run, once for each variant when they ask for it."""

    steps = definition.steps
    if until:
        steps = steps[: [step.id for step in steps].index(until) + 1]
    return [(step, variant) for step in steps for variant in (variants if step.runs == "variant" else ("",))]


def folder_names(keys: Sequence[str], names: Sequence[str]) -> dict[str, str]:
    """A folder for each key, called like its name. Without one it is ``default``."""

    folders: dict[str, str] = {}
    for key, wanted in zip(keys, names, strict=True):
        plain = re.sub(r"[^A-Za-z0-9 _-]", "-", wanted).strip(" -")[:100].strip() or "default"
        name, number = plain, 2
        while name.casefold() in {taken.casefold() for taken in folders.values()}:
            name, number = f"{plain}-{number}", number + 1
        folders[key] = name
    return folders


class WorkflowRun:
    """One pass over the steps. ``out`` receives the kept files, at their final path.

    ``prism_files`` are a release's own exports, or why it has none. Without them
    Prism makes its files here. ``room`` is the most the kept files may take.
    """

    def __init__(
        self,
        definition: WorkflowDefinition,
        source: Source,
        runner: Workflow,
        out: Path,
        *,
        options: Mapping[str, OptionValue],
        variants: Sequence[str] = (),
        turned_off: Iterable[str] = (),
        until: str = "",
        prism_files: Mapping[str, Path | str] | None = None,
        room: int | None = None,
        say: Callable[[str], None] = lambda line: None,
        progress: Callable[[str, float], None] = lambda message, done: None,
    ) -> None:
        self.definition, self.source, self.runner, self.out = definition, source, runner, out
        self.variants = tuple(dict.fromkeys(variants)) or ("",)
        self.folders = folder_names(self.variants, self.variants)
        self.turned_off, self.prism_files, self.room = frozenset(turned_off), prism_files, room
        self._say, self.progress = say, progress
        self.texts = {**source.facts, **option_texts(definition, options)}
        self.report = Report()
        self._by_id = {step.id: step for step in definition.steps}
        self._lines: list[str] = []
        #: Each step's arguments and whole log.
        self.transcripts: dict[tuple[str, str], tuple[tuple[str, ...], str]] = {}
        self._planned = planned(definition, self.variants, until)
        self._shown = {
            (step.id, variant): {"id": self._folder(step, variant), "name": title(step, variant), "status": "queued"}
            for step, variant in self._planned
        }
        self._outcomes: dict[tuple[str, str], str] = {}
        self._prism: dict[str, StepResult] = {}
        self._taken: dict[str, str] = {}
        self._folders: dict[str, str] = {}
        self._deadline = time.monotonic() + max([WORKFLOW_SECONDS, *(s.timeout_seconds for s in definition.steps)])

    def __call__(self) -> Report:
        for step in dict.fromkeys(step.id for step, _variant in self._planned):
            reports = [self._step(one, variant) for one, variant in self._planned if one.id == step]
            self.report.steps += reports
            self._compare_variants(self._by_id[step], reports)
        return self.report

    @property
    def shown(self) -> list[dict[str, Any]]:
        """The steps with their state and log, in the shape a release build reports its own."""

        return [dict(step) for step in self._shown.values()]

    @property
    def pipeline(self) -> dict[str, Any]:
        job = {"id": "workflow", "name": self.definition.name, "status": "in_progress", "steps": self.shown}
        return {"jobs": [job]}

    def say(self, line: str) -> None:
        self._lines.append(line)
        self._say(line)

    def _show(self, step: WorkflowStep, variant: str, **state: Any) -> None:
        self._shown[step.id, variant].update(state)
        ended = sum(shown["status"] not in ("queued", "in_progress") for shown in self._shown.values())
        self.progress(title(step, variant), ended / len(self._shown))

    def _variants_of(self, step: WorkflowStep) -> tuple[str, ...]:
        return self.variants if step.runs == "variant" else ("",)

    # -- one step ------------------------------------------------------------

    def _step(self, step: WorkflowStep, variant: str) -> StepReport:
        report = StepReport(step.id, step.name, variant, "skipped")
        self._lines, self._argv = [], ()
        self._show(step, variant, status="in_progress")
        if step.optional and step.id in self.turned_off:
            report.status, report.reason = "off", "turned off for this run"
        else:
            report.reason = self._not_ready(step, variant)
            if not report.reason:
                self._execute(step, variant, report)
        self._outcomes[step.id, variant] = report.status
        self._say(f"== {title(step, variant)}: {report.status}{f', {report.reason}' if report.reason else ''}")
        for file in self.report.files:
            if (file.step, file.variant) == (step.id, variant):
                self.say(f"   {file.path}")
        for note in report.notes:
            self.say(f"   {note}")
        self.transcripts[step.id, variant] = self._argv, "\n".join(self._lines)
        self._show(
            step,
            variant,
            status=_SHOWN[report.status],
            elapsed_ms=report.elapsed_ms if report.status in ("done", "failed") else None,
            message=report.reason,
            log=_shortened("\n".join(self._lines), min(_STEP_LOG, _ALL_LOGS // len(self._shown))),
        )
        return report

    def _not_ready(self, step: WorkflowStep, variant: str) -> str:
        """Why the step can't start, or an empty string."""

        if time.monotonic() >= self._deadline:
            return "the workflow ran out of time"
        for name in placeholders(step.command):
            if name in _MISSING and not getattr(self.source, name):
                return _MISSING[name]
            if name.startswith("prism.") and not (made := self._made_by_prism(name)).ok:
                return f"{{{name}}}: {made.reason}"
            if name.startswith("steps."):
                needed = self._by_id[name.removeprefix("steps.")]
                wanted = (variant,) if step.runs == needed.runs == "variant" else self._variants_of(needed)
                if any(self._outcomes[needed.id, one] != "done" for one in wanted):
                    return f"it needs the files of {needed.name}"
        return ""

    def _execute(self, step: WorkflowStep, variant: str, report: StepReport) -> None:
        report.status = "failed"
        argv = arguments(step.command, self._values(step, variant))
        if not argv:
            report.reason = "the command is empty"
            return
        report.reason = self._missing_destination(argv)
        if report.reason:
            return
        self._argv = tuple(argv)
        self.say(f"$ {shlex.join(argv)}")
        result = self.runner.step(
            Step(
                self._folder(step, variant),
                self._argv,
                timeout=max(1, min(step.timeout_seconds, int(self._deadline - time.monotonic()))),
                in_project=step.in_project,
                folder=self.source.relative if step.in_project else "",
                env=self.source.environment,
            )
        )
        if log := _COLOURS.sub("", result.log).rstrip():
            self.say(log)
        report.elapsed_ms, report.reason = result.elapsed_ms, _explained(result.reason, self._argv[0])
        if result.ok:
            self._keep(step, variant, result, report)

    def _folder(self, step: WorkflowStep, variant: str) -> str:
        return f"{step.id}/{self.folders[variant]}" if step.runs == "variant" else step.id

    def _values(self, step: WorkflowStep, variant: str) -> dict[str, str]:
        source = self.source
        # A command that writes next to the project gets a copy, and names the files in it.
        root = OUT_DIR if step.in_project else PROJECT_DIR
        project_dir = f"{root}/{source.relative}".rstrip("/")
        values = {
            **self.texts,
            "variant": variant,
            "project_dir": project_dir,
            "files": FILES_DIR,
            "out": project_dir if step.in_project else OUT_DIR,
            **{name: f"{root}/{getattr(source, name)}" for name in ("board", "schematic", "project", "jobset")},
        }
        for name in placeholders(step.command):
            if name.startswith("steps."):
                needed = self._by_id[name.removeprefix("steps.")]
                together = needed.runs == "variant" and step.runs != "variant"
                values[name] = f"{STEPS_DIR}/{needed.id if together else self._folder(needed, variant)}"
            elif name.startswith("prism."):
                folder = f"{STEPS_DIR}/{_PRISM_FOLDER}/{name.removeprefix('prism.')}"
                values[name] = f"{folder}/{builtin.prism_file(name)}".rstrip("/")
        return values

    def _made_by_prism(self, name: str) -> StepResult:
        """Prism's own export: the release's, or one made the first time a step asks for it."""

        if name not in self._prism and self.prism_files is not None:
            made = self.prism_files[name]
            self._prism[name] = (
                StepResult(ok=False, reason=made)
                if isinstance(made, str)
                else self.runner.give(f"{_PRISM_FOLDER}/{name.removeprefix('prism.')}", made)
            )
        elif name not in self._prism:
            step = builtin.prism_step(name)
            missing = next((_MISSING[key] for key in placeholders(step.command) if not getattr(self.source, key, "x")), "")
            self._prism[name] = (
                StepResult(ok=False, reason=missing)
                if missing
                else self.runner.step(
                    Step(
                        f"{_PRISM_FOLDER}/{name.removeprefix('prism.')}",
                        tuple(arguments(step.command, self._values(step, ""))),
                        timeout=max(1, min(step.timeout_seconds, int(self._deadline - time.monotonic()))),
                        env=self.source.environment,
                    )
                )
            )
            self.say(f"== Prism's {step.name}: {self._prism[name].reason or 'done'}")
        return self._prism[name]

    def _missing_destination(self, argv: Sequence[str]) -> str:
        """KiCad says only ``exit code 6`` for a jobset's destination that isn't there."""

        jobset = self.source.destinations
        if jobset is None or not {"jobset", "run"} <= set(argv[:3]):
            return ""
        wanted = next((after for word, after in zip(argv, argv[1:]) if word == "--output"), None)
        if wanted is None or any(wanted in (found.id, found.name) for found in jobset.destinations):
            return ""
        return f"{jobset.file} has no destination {wanted}"

    # -- its files -----------------------------------------------------------

    def _keep(self, step: WorkflowStep, variant: str, result: StepResult, report: StepReport) -> None:
        prefix = f"{self.source.relative}/" if step.in_project and self.source.relative else ""
        made = {path.removeprefix(prefix): path for path in result.files if path.startswith(prefix)}
        unused = set(made)
        found: dict[tuple[str, str], WorkflowKeep] = {}
        texts = {**self.texts, "variant": variant}
        names = {key: _UNSAFE.sub("-", text) for key, text in texts.items()}
        for keep in step.keep:
            pattern = keep_pattern(fill(keep.files, texts))
            to = fill(keep.to, names)
            if step.runs == "variant" and variant and "variant" not in placeholders(keep.to):
                to = f"{self.folders[variant]}/{to}"  # Otherwise each variant would replace the one before.
            matches = [(path, match) for path in made if (match := pattern.fullmatch(path))]
            if not matches:
                missing = f"no file matches {fill(keep.files, texts)}"
                if not keep.replaces or len(step.keep) == 1:
                    report.reason = missing
                    return
                # A release has Prism's own file instead, and says so. The other files are still good.
                report.notes.append(missing)
            unused -= {path for path, _match in matches}
            for path, match in matches:
                # The first row that keeps a file in a place says what it is.
                found.setdefault((made[path], f"{to}{match[1]}" if not to or to.endswith("/") else to), keep)
        if self.room is not None:
            self.room -= sum((result.folder / path).stat().st_size for path, _target in found)
            if self.room < 0:
                self.room, report.reason = 0, "the release has no room left for files of workflows"
                return
        report.status = "done"
        report.notes += [note.removeprefix(prefix) for note in result.notes]
        for (path, target), keep in found.items():
            self._keep_file(step, variant, result.folder / path, target, keep, report)
        report.notes += [f"{path}: not kept" for path in sorted(unused)]
        if len(report.notes) > MAX_NOTES:
            report.notes[MAX_NOTES:] = [f"and {len(report.notes) - MAX_NOTES} more"]

    def _keep_file(
        self, step: WorkflowStep, variant: str, made: Path, target: str, keep: WorkflowKeep, report: StepReport
    ) -> None:
        path = safe_path(target)
        if not path:
            report.notes.append(f"{target}: a name that can't go in the project, left out")
            return
        if taken_by := self._name_taken(path):
            report.notes.append(f"{path}: left out, {taken_by} already made it")
            return
        self._taken[path.casefold()] = step.name
        self._folders.update(dict.fromkeys(_folders_of(path.casefold()), step.name))
        kept = self.out / path
        kept.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(made, kept)
        with kept.open("rb") as content:
            digest = hashlib.file_digest(content, "sha256").hexdigest()
        size = kept.stat().st_size
        self.report.files.append(KeptFile(path, step.id, variant, keep.domain, keep.replaces, keep.attach, size, digest))
        report.files += 1

    def _name_taken(self, path: str) -> str:
        """Who made a file with this name, also when one of the two is a folder for the other."""

        name = path.casefold()
        above = (self._taken.get(folder) for folder in _folders_of(name))
        return self._taken.get(name) or self._folders.get(name) or next(filter(None, above), "")

    def _compare_variants(self, step: WorkflowStep, reports: Sequence[StepReport]) -> None:
        if len(reports) < 2 or any(report.status != "done" for report in reports):
            return
        made = {
            variant: sorted(file.sha256 for file in self.report.files if (file.step, file.variant) == (step.id, variant))
            for variant in self._variants_of(step)
        }
        if any(made.values()) and all(files == made[reports[0].variant] for files in made.values()):
            reports[-1].notes.append("the files are the same for every variant")
            last = self._shown[step.id, reports[-1].variant]
            last["log"] = f"{last['log']}\n   {reports[-1].notes[-1]}".lstrip("\n")
            self._say(f"   {reports[-1].notes[-1]}")


def changed_files(first: Report, second: Report) -> list[str]:
    """The files that two runs of the same workflow don't agree on."""

    before, after = ({file.path: file.sha256 for file in report.files} for report in (first, second))
    return sorted(path for path in before.keys() | after.keys() if before.get(path) != after.get(path))
