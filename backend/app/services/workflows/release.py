"""The workflows a release includes.

``choose`` keeps each one as it is when the build is requested, so a later
change doesn't reach the build. ``run_all`` runs them after Prism's own files,
with the same steps as the Workflows page. A step that fails, or a runner that
isn't there, ends in the dossier and in the build's warnings. It doesn't stop
the build.
"""

from __future__ import annotations

import json
import logging
import shutil
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from functools import partial
from pathlib import Path
from typing import Any

from app.core.errors import Invalid
from app.release_studio.bundle_design import BundleDesign
from app.release_studio.canonical import AS_IS, canonicalize
from app.release_studio.dossier import canonicalizer_for
from app.release_studio.pipeline import PipelineJobSpec, PipelineStepSpec
from app.release_studio.source import DEFAULT_VARIANT
from app.release_studio.steps import StepOutput, StepSpec
from app.services import project_service
from app.services.job_runtime import JobCancelled, LostJobLease, PermanentJobError
from app.services.output_runner.client import OutputRunner, RunnerUnavailable, configured_limits
from app.services.output_runner.handover import DoesNotFit
from app.services.workflows import builtin, jobs, store
from app.services.workflows.definition import WorkflowDefinition, check, check_turned_off, check_values
from app.services.workflows.run import Report, StepReport, WorkflowRun, folder_names, planned, title
from app.services.workflows.source import Source, stage

logger = logging.getLogger(__name__)

#: Where their files are in the dossier, in one folder for each workflow.
FOLDER = "outputs"
MEMBER_KIND = "workflow_output"
#: The release's own files, by the name a command uses for them.
_PRISM_FILES = {"prism.gerbers": "gerbers", "prism.drill": "drill", "prism.bom": "bom", "prism.positions": "positions"}
#: Shows the state of a workflow's steps, in order, by the job's id.
Show = Callable[[str, Sequence[Mapping[str, Any]]], None]


def choose(project: Mapping[str, Any], wanted: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Everything the build needs of the workflows someone chose, or ``Invalid``."""

    chosen: list[dict[str, Any]] = []
    for choice in wanted:
        workflow = choice["workflow"]
        if workflow in builtin.BUILTINS:
            raise Invalid(
                f"{builtin.BUILTINS[workflow].name} can't be in a release, which already exports those files its own way"
            )
        if any(workflow == other["workflow"] for other in chosen):
            raise Invalid("A workflow can be in a release only once")
        view = store.get(project, workflow)
        definition = view["definition"]
        store.check_files(definition)
        check_turned_off(definition, choice["turned_off"])
        chosen.append(
            {
                "workflow": workflow,
                "version": view["version"],
                "definition": definition.model_dump(mode="json"),
                "options": check_values(definition, {**view["settings"]["options"], **choice["options"]}),
                "variants": list(dict.fromkeys(choice["variants"])),
                "turned_off": sorted(set(choice["turned_off"])),
            }
        )
    return chosen


@dataclass(frozen=True, slots=True)
class Included:
    """One workflow of a build. Its steps are named here, before any of them runs."""

    number: int
    choice: Mapping[str, Any]
    definition: WorkflowDefinition
    folder: str
    variants: tuple[str, ...]

    @property
    def job(self) -> str:
        return f"workflow-{self.number}"

    @property
    def pipeline(self) -> PipelineJobSpec:
        """How the build shows it while it runs."""

        return PipelineJobSpec(
            self.job, self.definition.name, tuple(PipelineStepSpec(step_id, name) for step_id, name in self.steps)
        )

    @property
    def steps(self) -> list[tuple[str, str]]:
        """The id and title of each step in the build. The log's address allows only these characters."""

        return [
            (f"{self.job}-{number}-{step.id}", title(step, variant))
            for number, (step, variant) in enumerate(planned(self.definition, self.variants), 1)
        ]


def included(config: Mapping[str, Any], variant: str) -> tuple[Included, ...]:
    """The build's workflows. A step that runs for each variant uses the release's, unless others were chosen."""

    # A release without a variant is called "default". For a command, it has no name.
    variant = "" if variant.casefold() == DEFAULT_VARIANT else variant
    chosen = (config.get("workflows") or {}).get("chosen") or []
    definitions = [check(WorkflowDefinition.model_validate(choice["definition"])) for choice in chosen]
    folders = folder_names([str(number) for number in range(len(chosen))], [one.name for one in definitions])
    return tuple(
        Included(number, choice, definition, folder, tuple(choice["variants"]) or (variant,))
        for number, (choice, definition, folder) in enumerate(zip(chosen, definitions, folders.values()), 1)
    )


@dataclass(slots=True)
class Outcome:
    """What the workflows add to a build."""

    outputs: list[StepOutput] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    evidence: dict[str, bytes] = field(default_factory=dict)
    #: For the dossier's manifest: which workflows, and how each step ended.
    record: list[dict[str, Any]] = field(default_factory=list)


@dataclass(slots=True)
class _Build:
    """The parts of a build its workflows read."""

    candidate: Mapping[str, Any]
    config: Mapping[str, Any]
    design: BundleDesign
    by_step: Mapping[str, StepOutput]
    staging: Path
    output_root: Path

    @property
    def commit(self) -> str:
        return str(self.candidate["commit_sha"])

    @property
    def project(self) -> Any:
        return project_service.get_project_by_id(self.candidate["project_id"])


def run_all(
    workflows: Sequence[Included],
    *,
    candidate: Mapping[str, Any],
    config: Mapping[str, Any],
    design: BundleDesign,
    by_step: Mapping[str, StepOutput],
    staging: Path,
    output_root: Path,
    cancel: Callable[[], None],
    show: Show,
) -> Outcome:
    """Run the workflows one after the other. ``show`` gets the state of a workflow's steps, in order."""

    build = _Build(candidate, config, design, by_step, staging, output_root)
    outcome, source, problem = Outcome(), None, ""
    prism: dict[str, Path | str] = {}
    room = configured_limits().step_bytes
    if workflows:
        source, problem = _attempt(lambda: _source(build))
    if source is not None:
        prism, problem = _attempt(lambda: _prism_files(build))
    for workflow in workflows:
        if source is None or problem:
            run, reason = None, problem
        else:
            run, reason = _attempt(partial(_run, build, workflow, outcome, source, prism, room, cancel, show))
        report = run.report if run is not None else _all_failed(workflow, reason)
        room -= sum(file.size for file in report.files)
        if run is None:
            show(workflow.job, [{"status": "failure", "message": reason}] * len(workflow.steps))
            outcome.warnings.append(f"{workflow.definition.name}: {reason}")
        _add(outcome, workflow, report, run, output_root)
    return outcome


def _run(
    build: _Build,
    workflow: Included,
    outcome: Outcome,
    source: Source,
    prism: Mapping[str, Path | str],
    room: int,
    cancel: Callable[[], None],
    show: Show,
) -> WorkflowRun:
    jobs.check_variants(build.project, build.commit, workflow.choice["variants"])
    files = _own_files(build, workflow, outcome)
    with OutputRunner().workflow(source.root, files=files, cancel=cancel) as runner:
        run = WorkflowRun(
            workflow.definition,
            source,
            runner,
            build.output_root / FOLDER / workflow.folder,
            options=workflow.choice["options"],
            variants=workflow.variants,
            turned_off=workflow.choice["turned_off"],
            prism_files=prism,
            room=room,
            say=lambda line: print(line, flush=True),
            progress=lambda _message, _done: show(workflow.job, run.shown),
        )
        run()
    return run


def _attempt[T](action: Callable[[], T]) -> tuple[T | None, str]:
    """What ``action`` gives, or why it couldn't."""

    try:
        return action(), ""
    except (JobCancelled, LostJobLease):
        raise
    except RunnerUnavailable as error:
        return None, f"{error} An administrator turns it on by adding workflows to COMPOSE_PROFILES."
    except (DoesNotFit, PermanentJobError, Invalid) as error:
        return None, str(error)
    except Exception:  # noqa: BLE001 - a workflow never stops a release
        logger.exception("A release's workflow stopped")
        return None, "Prism couldn't run it. The worker's log has the error"


def _source(build: _Build) -> Source:
    config = build.config
    source = stage(
        build.project,
        build.commit,
        build.staging / "project",
        board=str(config.get("board") or ""),
        schematic=str(config.get("schematic") or ""),
    )
    # One release, one board: a panel has the zones of the release's own Gerbers.
    board = build.design.stage_board(
        str(config.get("board") or ""), str(build.candidate.get("project_relpath") or ""), build.staging / "board"
    )
    shutil.copyfile(board, source.root / source.board)
    facts = {"revision": config.get("revision"), "date": config.get("release_date")}
    return replace(source, facts={**source.facts, **{name: str(value) for name, value in facts.items() if value}})


def _prism_files(build: _Build) -> dict[str, Path | str]:
    """The release's own Gerbers, drill files, BOM and positions, with the bytes that are released.

    A text instead of a folder says why there are none.
    """

    found: dict[str, Path | str] = {}
    for name, step in _PRISM_FILES.items():
        output = build.by_step.get(step)
        if output is None or not output.ran or not output.files:
            found[name] = (output.skipped_reason if output else "") or "this release doesn't have them"
            continue
        folder = build.staging / "prism" / step
        base = output.root / output.spec.output_name
        for file in output.files:
            # A command names a single file as Prism's own workflows do.
            path = file.relative_to(base).as_posix() if output.spec.output_kind == "dir" else builtin.prism_file(name)
            target = folder / path
            target.parent.mkdir(parents=True, exist_ok=True)
            canonicalizer = canonicalizer_for(file.name, output.spec.canonicalizer)
            target.write_bytes(canonicalize(canonicalizer, file.read_bytes()))
        found[name] = folder
    return found


def _own_files(build: _Build, workflow: Included, outcome: Outcome) -> Path:
    """The files uploaded with the workflow. The build's evidence keeps them, with the workflow."""

    exported = store.exported(workflow.definition)
    folder = build.staging / "files" / str(workflow.number)
    folder.mkdir(parents=True)
    for file in workflow.definition.files:
        (folder / file.name).write_bytes(store.file_content(workflow.definition, file.sha256)[1])
    outcome.evidence[f"workflows/{workflow.folder}/workflow.json"] = json.dumps(
        {**exported, "workflow": workflow.definition.model_dump(mode="json")}, indent=2, ensure_ascii=False
    ).encode()
    return folder


def _all_failed(workflow: Included, reason: str) -> Report:
    steps = planned(workflow.definition, workflow.variants)
    return Report([StepReport(step.id, step.name, variant, "failed", reason) for step, variant in steps])


def _add(outcome: Outcome, workflow: Included, report: Report, run: WorkflowRun | None, output_root: Path) -> None:
    """The workflow's steps and files, as outputs of the build."""

    record = []
    for (step_id, name), step in zip(workflow.steps, report.steps, strict=True):
        files = [file for file in report.files if (file.step, file.variant) == (step.id, step.variant)]
        command, log = run.transcripts.get((step.id, step.variant), ((), "")) if run is not None else ((), "")
        left_out = step.status in ("skipped", "off")
        prefix = f"{FOLDER}/{workflow.folder}"
        outcome.outputs.append(
            StepOutput(
                step_id=step_id,
                step_type="workflow_step",
                normalized_argv=command,
                returncode=0 if step.status != "failed" else 1,
                files=tuple(output_root / prefix / file.path for file in files),
                root=output_root,
                spec=StepSpec(
                    step_id=step_id,
                    step_type="workflow_step",
                    argv=(),
                    source="board",
                    output_kind="dir",
                    output_name=prefix,
                    member_kind=MEMBER_KIND,
                    canonicalizer=AS_IS,
                    domains=("documentation",),
                ),
                stdout=log,
                stderr="" if left_out else step.reason,
                skipped_reason=step.reason if left_out else "",
                elapsed_ms=step.elapsed_ms,
                file_domains={f"{prefix}/{file.path}": (file.domain,) for file in files},
            )
        )
        if step.status != "done" and run is not None:
            how = {"failed": "failed", "skipped": "was skipped", "off": "was turned off"}[step.status]
            why = "" if step.status == "off" else f": {step.reason}"
            outcome.warnings.append(f"{workflow.definition.name}: {name} {how}{why}")
        record.append({"id": step_id, "name": name, "status": step.status, "reason": step.reason, "files": len(files)})
    outcome.record.append(
        {
            "name": workflow.definition.name,
            "workflow": workflow.choice["workflow"],
            "version": workflow.choice["version"],
            "folder": f"{FOLDER}/{workflow.folder}",
            "steps": record,
            # Some commands write new IDs each time. Another build may give other files.
            "repeatable": "unknown",
        }
    )
