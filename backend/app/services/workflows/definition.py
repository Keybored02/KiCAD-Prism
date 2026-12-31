"""What a workflow contains, and the checks made when it is saved.

The models describe the shape. ``check`` finds what they can't: a placeholder
nobody fills, a step that comes later, a file kept outside the output folder.
It raises ``Invalid`` with the step or option at fault, so an editor can point
at it.
"""

from __future__ import annotations

import math
import re
import shlex
from collections.abc import Callable, Iterable, Mapping
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import Invalid

SCHEMA = "prism.workflow/1"
DEFAULT_TIMEOUT_SECONDS = 120
MAX_TIMEOUT_SECONDS = 3600

#: The project's files, the folders a command works with, and the exports made with Prism's own settings.
SOURCES = frozenset(
    {
        "board",
        "schematic",
        "project",
        "project_dir",
        "jobset",
        "files",
        "out",
        "prism.gerbers",
        "prism.drill",
        "prism.bom",
        "prism.positions",
    }
)
#: Facts about the run. These may also name the files that are kept.
FACTS = frozenset({"variant", "revision", "date", "commit", "name"})

#: ``{name}``, but not ``${name}``, which belongs to KiCad and to the shell. ``{{name}}`` is the text ``{name}``.
_PLACEHOLDER = re.compile(r"\{\{[A-Za-z][\w.-]*\}\}|(?<!\$)\{([A-Za-z][\w.-]*)\}")
_FILE_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9 ._()+-]{0,127}")
_UNSAFE = re.compile(r'[\x00-\x1f\\:*?"<>|]')

#: Names a folder of the run and appears in commands, so it stays plain.
Identifier = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")]
Label = Annotated[str, Field(min_length=1, max_length=120, pattern=r"\S")]
Number = int | Annotated[float, Field(allow_inf_nan=False)]
OptionValue = bool | Number | str


class _Model(BaseModel):
    # An unknown field is refused: a file from a newer Prism must not lose a part of itself silently.
    model_config = ConfigDict(extra="forbid")


class TextOption(_Model):
    type: Literal["text"]
    label: Label
    default: str = Field("", max_length=500)


class NumberOption(_Model):
    type: Literal["number"]
    label: Label
    minimum: Number | None = None
    maximum: Number | None = None
    default: Number


class WorkflowChoice(_Model):
    label: Label
    value: str = Field(max_length=500)


class ChoiceOption(_Model):
    type: Literal["choice"]
    label: Label
    choices: list[WorkflowChoice] = Field(min_length=1, max_length=50)
    default: str = Field(max_length=500)


class SwitchOption(_Model):
    type: Literal["switch"]
    label: Label
    #: The text the command gets when the switch is on, such as ``--no-tracks``.
    value: str = Field(min_length=1, max_length=500)
    default: bool = False


Option = Annotated[TextOption | NumberOption | ChoiceOption | SwitchOption, Field(discriminator="type")]


class WorkflowKeep(_Model):
    """Files to keep. ``*`` stays in one folder, ``**`` goes into the folders below."""

    files: str = Field(min_length=1, max_length=300)
    #: Inside the folder of ``save_to``. With a ``/`` at the end it is a folder, otherwise the file's new name.
    to: str = Field("", max_length=300)
    domain: Literal["bare_board", "assembly", "documentation"] = "documentation"
    #: In a release, these are the files Prism would export itself. They take their place, and ``domain`` is Prism's.
    replaces: Literal["", "gerbers", "drill", "bom", "positions"] = ""
    #: A published release has them on their own too, beside its zip.
    attach: bool = False


class WorkflowStep(_Model):
    id: Identifier
    name: Label
    command: str = Field(min_length=1, max_length=4000)
    keep: list[WorkflowKeep] = Field(default_factory=list, max_length=20)
    runs: Literal["once", "variant"] = "once"
    #: Start in a copy of the project, for a command that writes next to it.
    in_project: bool = False
    #: Whoever starts the workflow may turn the step off.
    optional: bool = False
    timeout_seconds: int = Field(DEFAULT_TIMEOUT_SECONDS, ge=1, le=MAX_TIMEOUT_SECONDS)


class WorkflowFile(_Model):
    """A file uploaded with the workflow. ``{files}`` is the folder that holds them."""

    name: str
    #: Empty, or of no file that Prism has, when the workflow was imported without it.
    sha256: str = Field("", pattern=r"^([0-9a-f]{64})?$")


class WorkflowDefinition(_Model):
    model_config = ConfigDict(extra="forbid", populate_by_name=True, serialize_by_alias=True)

    schema_name: Literal["prism.workflow/1"] = Field(SCHEMA, alias="schema")
    name: Label
    description: str = Field("", max_length=2000)
    #: One of the names the browser has a picture for. Empty is the one of ``save_to``.
    icon: str = Field("", pattern=r"^[a-z0-9-]{0,40}$")
    #: The project's design or manufacturing outputs folder, or ``assets/renders``.
    save_to: Literal["design", "manufacturing", "renders"] = "manufacturing"
    options: dict[Identifier, Option] = Field(default_factory=dict, max_length=30)
    steps: list[WorkflowStep] = Field(min_length=1, max_length=30)
    files: list[WorkflowFile] = Field(default_factory=list, max_length=50)


def placeholders(text: str) -> list[str]:
    """The placeholders of ``text``, in order."""

    return [match[1] for match in _PLACEHOLDER.finditer(text) if match[1]]


def fill(text: str, values: Mapping[str, str]) -> str:
    """``text`` with its placeholders replaced."""

    return _PLACEHOLDER.sub(lambda match: values[match[1]] if match[1] else match[0][1:-1], text)


def arguments(command: str, values: Mapping[str, str]) -> list[str]:
    """The command's arguments. A value can't add one, and one that is only empty placeholders is dropped."""

    filled = ((word, fill(word, values)) for word in shlex.split(command))
    return [text for word, text in filled if text or not placeholders(word)]


def check(definition: WorkflowDefinition) -> WorkflowDefinition:
    """``definition`` with its name trimmed, or ``Invalid``."""

    if _has_nul(definition.model_dump()):
        raise Invalid("The workflow has a character that can't be used")
    _unique((step.id for step in definition.steps), "Two steps have the id {}")
    _unique((file.name for file in definition.files), "Two files are named {}")
    for file in definition.files:
        check_file_name(file.name)
    for key, option in definition.options.items():
        _check_option(key, option)
    options = {f"option.{key}" for key in definition.options}
    earlier: set[str] = set()
    for step in definition.steps:
        _check_step(step, options, earlier)
        earlier.add(f"steps.{step.id}")
    return definition.model_copy(update={"name": definition.name.strip()})


def check_file_name(name: str) -> str:
    if not _FILE_NAME.fullmatch(name):
        raise Invalid(f"{name!r} can't be a file name here: use letters, digits, spaces and . _ - ( ) +")
    return name


def check_values(definition: WorkflowDefinition, values: Mapping[str, Any]) -> dict[str, OptionValue]:
    """The values a project gives to options, or ``Invalid`` for the first that doesn't fit."""

    for key, value in values.items():
        option = definition.options.get(key)
        if option is None:
            raise Invalid(f"The workflow has no option {key}", option=key)
        if problem := _value_problem(option, value):
            raise Invalid(f"{option.label}: {problem}", option=key)
    return dict(values)


def check_turned_off(definition: WorkflowDefinition, turned_off: Iterable[str]) -> None:
    optional = {step.id for step in definition.steps if step.optional}
    if wrong := next((step for step in turned_off if step not in optional), None):
        raise Invalid(f"The step {wrong} can't be turned off")


def usable_values(definition: WorkflowDefinition, values: Mapping[str, Any]) -> dict[str, OptionValue]:
    """Without the values that stopped fitting when the workflow changed."""

    options = definition.options
    return {key: value for key, value in values.items() if key in options and not _value_problem(options[key], value)}


def _has_nul(value: Any) -> bool:
    """PostgreSQL's JSON can't hold a NUL, and neither can an argument."""

    if isinstance(value, dict | list):
        return any(_has_nul(item) for item in (value.values() if isinstance(value, dict) else value))
    return isinstance(value, str) and "\x00" in value


def _unique(names: Iterable[str], message: str) -> None:
    seen: set[str] = set()
    for name in names:
        if name.casefold() in seen:
            raise Invalid(message.format(name))
        seen.add(name.casefold())


def _check_option(key: str, option: Option) -> None:
    def refuse(reason: str) -> Invalid:
        return Invalid(f"{option.label}: {reason}", option=key)

    if isinstance(option, NumberOption) and None not in (option.minimum, option.maximum):
        if option.minimum > option.maximum:
            raise refuse("the minimum is above the maximum")
    if isinstance(option, ChoiceOption) and len({choice.value for choice in option.choices}) < len(option.choices):
        raise refuse("two choices have the same value")
    if problem := _value_problem(option, option.default):
        raise refuse(f"the default doesn't fit, {problem}")


def _value_problem(option: Option, value: Any) -> str:
    if isinstance(option, SwitchOption):
        return "" if isinstance(value, bool) else "it is on or off"
    if isinstance(option, NumberOption):
        if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
            return "it must be a number"
        if option.minimum is not None and value < option.minimum:
            return f"it must be at least {option.minimum:g}"
        if option.maximum is not None and value > option.maximum:
            return f"it must be at most {option.maximum:g}"
        return ""
    if not isinstance(value, str) or len(value) > 500 or "\x00" in value:
        return "it must be text, up to 500 characters"
    if isinstance(option, ChoiceOption) and value not in {choice.value for choice in option.choices}:
        return "it must be one of the choices"
    return ""


def _check_step(step: WorkflowStep, options: set[str], earlier: set[str]) -> None:
    def refuse(field: str) -> Callable[[str], Invalid]:
        return lambda reason: Invalid(f"{step.name}: {reason}", step=step.id, field=field)

    try:
        if not shlex.split(step.command):
            raise refuse("command")("the command is empty")
    except ValueError:
        raise refuse("command")("a quote in the command is never closed") from None
    _check_placeholders(step.command, SOURCES | FACTS | options | earlier, refuse("command"))
    for keep in step.keep:
        _check_placeholders(keep.files, FACTS | options, refuse("keep"))
        _check_placeholders(keep.to, FACTS | options, refuse("keep"))
        if keep.files.startswith("/") or ".." in keep.files.split("/") or "\\" in keep.files:
            raise refuse("keep")(f"{keep.files} isn't inside the step's folder")
        _check_destination(keep.to, refuse("keep"))
        if keep.attach and keep.replaces:
            raise refuse("keep")(f"{keep.files} replaces Prism's files, so it can't be attached on its own")


def _check_placeholders(text: str, known: frozenset[str] | set[str], refuse: Callable[[str], Invalid]) -> None:
    for name in placeholders(text):
        if name in known:
            continue
        if "out" in known and name.startswith("steps."):
            raise refuse(f"{{{name}}} isn't an earlier step")
        if name in SOURCES or name.startswith("steps."):
            raise refuse(f"{{{name}}} can't be used here")
        raise refuse(f"{{{name}}} is unknown. To write it as it is, use {{{{{name}}}}}")


def _check_destination(to: str, refuse: Callable[[str], Invalid]) -> None:
    """A path that stays in the output folder and can't start a pipeline (``.github``, ``.gitlab-ci.yml``)."""

    plain = _PLACEHOLDER.sub("x", to)
    if _UNSAFE.search(plain):
        raise refuse(f"{to} has a character that can't be in a file name")
    if not plain:
        return
    for part in plain.removesuffix("/").split("/"):
        if not part.strip() or part.startswith("."):
            raise refuse(f"{to} can't be used: a folder or file name is empty or starts with a dot")
