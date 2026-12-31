"""Spares: the pieces a costing orders on top of what the boards use. A project sets its own.

One percent for every part, or by package: small passives are lost on the pick-and-place machine and in handling, while a fine-pitch IC
is not placed from a loose reel, so it gets none by default. The class of a part comes from the footprint's name on its BOM line
(``R_0603_1608Metric``, ``C_0402``); a line without one is an other part.

As text (a query, a stored project): a percent, ``auto`` for by package at the usual percents, or ``auto:2:0.5`` for small passives and
other parts at their own.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

NONE = 0.0
_SIZE = re.compile(r"(?<!\d)(01005|0201|0402|0603)(?!\d)")
_PASSIVE_PREFIX = re.compile(r"^(r|c|l|fb|led|d|resistor|capacitor|inductor|ferrite)[_\- ]", re.IGNORECASE)
_WRONG = 'Spares are "auto" (by package), "auto:2:0" (small passives and other parts) or a percent from 0 to 100.'


@dataclass(frozen=True, slots=True)
class ByPackage:
    """Spares by package: a percent for small passives and one for the rest."""

    small_passives: float = 2.0
    others: float = 0.0


Spares = float | ByPackage


def is_small_passive(footprint: str) -> bool:
    """A resistor, capacitor, inductor, ferrite, diode or LED in a 01005 to 0603 package."""

    name = footprint.strip().rsplit(":", 1)[-1]
    return bool(_PASSIVE_PREFIX.match(name) and _SIZE.search(name))


def percent_for(spares: Spares, footprint: str) -> float:
    if isinstance(spares, ByPackage):
        return spares.small_passives if is_small_passive(footprint) else spares.others
    return spares


def _percent(text: str) -> float:
    try:
        percent = float(text)
    except ValueError as exc:
        raise ValueError(_WRONG) from exc
    if not 0 <= percent <= 100:
        raise ValueError(_WRONG)
    return percent


def parse(text: str) -> Spares:
    """The spares a text asks for; none for an empty one."""

    text = text.strip().lower()
    if not text:
        return NONE
    kind, *percents = text.split(":")
    if kind != "auto":
        return _percent(text)
    if not percents:
        return ByPackage()
    if len(percents) != 2:
        raise ValueError(_WRONG)
    return ByPackage(*(_percent(percent) for percent in percents))


def to_text(spares: Spares) -> str:
    if not isinstance(spares, ByPackage):
        return format(spares, "g")
    return "auto" if spares == ByPackage() else f"auto:{spares.small_passives:g}:{spares.others:g}"


def flat_percent(spares: Spares) -> float | None:
    """The one percent of every part; None when they are by package."""

    return None if isinstance(spares, ByPackage) else spares
