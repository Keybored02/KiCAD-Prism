"""Checks of a BOM file that were saved: the lines read from it, and what each check of them found.

The file is never stored. A check keeps its lines and up to ``MAX_READINGS`` readings; a reading is the answer of
``bom_lookup`` on that day, so it opens later with that day's figures. Checking again asks the distributors, once, about
the lines nobody has read within ``FRESH`` (``oneoff``) and adds a reading. That reading is open until the request ends:
the worker settles it in the same transaction, before the parts the request read are deleted.

A distributor whose terms limit storage has its prices and stock kept only for parts in use (``retention``). The same goes
for a saved reading: ``READ_WINDOW`` after they were read, those lines lose their figures and say so (``not_kept``). The
status, the lifecycle and the totals stay.
"""

from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any, Callable, Mapping, Sequence

from app.services.supply import bom_lookup, clock, retention
from app.services.supply.audit import actor_text, write_audit
from app.services.supply.errors import Clash, Denied, Missing, Refused

logger = logging.getLogger(__name__)

MAX_CHECKS = 500
MAX_READINGS = 10
MAX_NAME = 120
MAX_REFERENCE_CHARS = 2_000_000
# "Check again" does not spend a call on a part read this recently.
FRESH = timedelta(hours=24)
# A quoted lead time moves by days on its own; a week is worth saying.
LEAD_DAYS = 7
# The figures a distributor's terms can forbid keeping.
_FIGURES = ("stock", "usable", "buy", "lead_time_days", "preferred")


class CheckNotFound(Missing):
    """No saved check with this id."""


class CheckRefused(Refused):
    """The change does not apply. The message is safe to show."""

    code = "invalid_bom_check"


class CheckRunning(Clash):
    """The last check of this BOM has not ended."""


def _clean(text: str) -> str:
    # PostgreSQL text and JSON hold no NUL, which a damaged CSV can carry.
    return text.replace("\x00", "").strip()


def _bom_lines(lines: Sequence[Mapping[str, Any]]) -> list[bom_lookup.BomLine]:
    return [bom_lookup.BomLine(line["key"], line["manufacturer"], line["mpn"], line["quantity"], lcsc=line["lcsc"]) for line in lines]


def _answer(conn, lines: Sequence[Mapping[str, Any]], build_quantity: int) -> dict[str, Any]:
    from app.services.supply import catalog_read

    found = bom_lookup.lookup(conn, _bom_lines(lines), build_quantity, 0, identities=catalog_read.identities, in_library=catalog_read.in_library)
    return {**found, "build_quantity": build_quantity, "attrition_percent": 0.0}


def _parts_of(entry: Mapping[str, Any]) -> list[str]:
    """The parts a line's figures come from: its own and the alternates counted with it."""

    return [part_id for part_id in (entry.get("part_id"), *(item["part_id"] for item in entry.get("alternates") or ())) if part_id]


def _sources(conn, answer: Mapping[str, Any]) -> dict[str, list[str]]:
    """The connectors each line's stock and prices were read from, by line key."""

    parts = {key: _parts_of(entry) for key, entry in answer["lines"].items()}
    wanted = sorted({part_id for ids in parts.values() for part_id in ids})
    rows = conn.execute(
        "SELECT l.part_id, l.connector_id FROM supply_listings l JOIN supply_offers o ON o.listing_id = l.id "
        "WHERE l.part_id = ANY(%s) GROUP BY l.part_id, l.connector_id", (wanted,),
    ).fetchall()
    by_part: dict[str, set[str]] = {}
    for row in rows:
        by_part.setdefault(row["part_id"], set()).add(row["connector_id"])
    found = {key: sorted(set().union(*(by_part.get(part_id, set()) for part_id in ids))) for key, ids in parts.items()}
    return {key: ids for key, ids in found.items() if ids}


# --- readings ------------------------------------------------------------------------


def _store_reading(conn, reading_id: str, answer: Mapping[str, Any]) -> None:
    conn.execute(
        "UPDATE supply_bom_check_readings SET answer = %s::jsonb, sources = %s::jsonb, checked_at = %s, settled = TRUE WHERE id = %s",
        (json.dumps(answer), json.dumps(_sources(conn, answer)), clock.now(), reading_id),
    )


def _add_reading(conn, check: Mapping[str, Any], answer: Mapping[str, Any], actor: str, actor_name: str, request_id: str) -> str:
    reading_id = uuid.uuid4().hex
    conn.execute(
        "INSERT INTO supply_bom_check_readings (id, check_id, checked_at, checked_by, checked_by_name, request_id, settled, answer, sources) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb)",
        (reading_id, check["id"], clock.now(), actor, actor_name.strip()[:120], request_id, not request_id, json.dumps(answer),
         json.dumps(_sources(conn, answer))),
    )
    conn.execute(
        "DELETE FROM supply_bom_check_readings WHERE check_id = %(c)s AND id NOT IN "
        "(SELECT id FROM supply_bom_check_readings WHERE check_id = %(c)s ORDER BY settled, checked_at DESC, id DESC LIMIT %(keep)s)",
        {"c": check["id"], "keep": MAX_READINGS},
    )
    return reading_id


def settle_finished(conn) -> int:
    """Give each open reading whose request has ended what the lookup answers now. One that fails is logged and tried again
    at the next pass; it never undoes the caller's work. Returns how many were settled."""

    rows = conn.execute(
        "SELECT r.id, c.lines, c.build_quantity FROM supply_bom_check_readings r JOIN supply_bom_checks c ON c.id = r.check_id "
        "WHERE NOT r.settled AND NOT EXISTS (SELECT 1 FROM supply_read_requests q WHERE q.id = r.request_id AND q.finished_at IS NULL) "
        "FOR UPDATE OF r SKIP LOCKED"
    ).fetchall()
    settled = 0
    for row in rows:
        try:
            with conn.transaction():
                _store_reading(conn, row["id"], _answer(conn, row["lines"], row["build_quantity"]))
            settled += 1
        except Exception:  # noqa: BLE001 - the request itself worked; the reading waits for the next pass
            logger.warning("Saved BOM check reading %s not settled", row["id"], exc_info=True)
    return settled


def _without_unkept(conn, answers: Sequence[tuple[dict[str, Any], Mapping[str, Sequence[str]], datetime]], now: datetime) -> list[bool]:
    """Take out of these (answer, sources, checked at) the figures that may no longer be kept. Returns which ones changed."""

    due: list[tuple[int, dict[str, Any], Sequence[str]]] = []
    for index, (answer, sources, checked_at) in enumerate(answers):
        for key, connectors in sources.items():
            entry = answer["lines"].get(key)
            if entry is None or entry.get("not_kept"):
                continue
            read_at = datetime.fromisoformat(entry["fetched_at"]) if entry.get("fetched_at") else checked_at
            if now - min(read_at, checked_at) >= retention.READ_WINDOW:
                due.append((index, entry, connectors))
    changed = [False] * len(answers)
    if not due:
        return changed
    unkept = retention.unkept_connectors(conn)
    present = {row["id"] for row in conn.execute("SELECT id FROM supply_connectors").fetchall()}
    in_use = retention.in_use(conn, {part_id for _index, entry, _connectors in due for part_id in _parts_of(entry)})
    for index, entry, connectors in due:
        # A connector that is gone cannot say its distributor allows it.
        limited = any(connector in unkept or connector not in present for connector in connectors)
        if limited and not all(part_id in in_use for part_id in _parts_of(entry)):
            entry.update(dict.fromkeys(_FIGURES), not_kept=True)
            entry["alternates"] = [{**item, "stock": None} for item in entry.get("alternates") or ()]
            changed[index] = True
    return changed


def drop_unkept(conn, now: datetime) -> int:
    """Remove from every saved reading the figures that may no longer be kept. Returns how many readings changed."""

    changed = 0
    ids = [row["id"] for row in conn.execute(
        "SELECT id FROM supply_bom_check_readings WHERE settled AND checked_at < %s AND sources <> '{}'::jsonb ORDER BY id", (now - retention.READ_WINDOW,),
    ).fetchall()]
    for reading_id in ids:
        row = conn.execute("SELECT answer, sources, checked_at FROM supply_bom_check_readings WHERE id = %s FOR UPDATE", (reading_id,)).fetchone()
        if row is None:
            continue
        if _without_unkept(conn, [(row["answer"], row["sources"], row["checked_at"])], now)[0]:
            conn.execute("UPDATE supply_bom_check_readings SET answer = %s::jsonb WHERE id = %s", (json.dumps(row["answer"]), reading_id))
            changed += 1
    return changed


# --- what changed --------------------------------------------------------------------


def _standing(entry: Mapping[str, Any]) -> str:
    if entry.get("problem"):
        return str(entry["problem"])
    return "found" if entry.get("state") == "tracked" and entry.get("fetched_at") else "unchecked"


def _line_changes(before: Mapping[str, Any], after: Mapping[str, Any]) -> list[dict[str, Any]]:
    """What a person would look at again: each as the value it had and the one it has. Only figures both readings hold are compared."""

    was, now = _standing(before), _standing(after)
    if was != now:
        return [{"what": "found", "before": was, "after": now}]
    changes: list[dict[str, Any]] = []
    for what, unknown in (("status", "unknown"), ("lifecycle", "unknown")):
        old, new = before.get(what) or unknown, after.get(what) or unknown
        if old != new and unknown not in (old, new):
            changes.append({"what": what, "before": old, "after": new})
    if None not in (before.get("usable"), after.get("usable")) and bool(before.get("short")) != bool(after.get("short")):
        changes.append({"what": "short" if after.get("short") else "covered", "before": str(before["usable"]), "after": str(after["usable"])})
    old_buy, new_buy = before.get("buy"), after.get("buy")
    if old_buy and new_buy and old_buy["currency"] == new_buy["currency"] and Decimal(old_buy["unit_price"]) != Decimal(new_buy["unit_price"]):
        changes.append({"what": "price", "before": old_buy["unit_price"], "after": new_buy["unit_price"], "currency": new_buy["currency"]})
    leads = before.get("lead_time_days"), after.get("lead_time_days")
    if None not in leads and abs(leads[0] - leads[1]) >= LEAD_DAYS:
        changes.append({"what": "lead_time", "before": str(leads[0]), "after": str(leads[1])})
    return changes


# --- checks --------------------------------------------------------------------------


def _summary(row: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"], "name": row["name"], "file_name": row["file_name"], "build_quantity": row["build_quantity"], "line_count": row["line_count"],
        "created_by_name": row["created_by_name"] or row["created_by"], "created_at": row["created_at"].isoformat(),
    }


def saved(conn) -> list[dict[str, Any]]:
    """Every saved check with the totals of its last settled reading, the one checked last first."""

    rows = conn.execute(
        """
        SELECT c.id, c.name, c.file_name, c.build_quantity, c.line_count, c.created_by, c.created_by_name, c.created_at,
               r.checked_at, r.rollup, r.statuses, EXISTS (SELECT 1 FROM supply_bom_check_readings o WHERE o.check_id = c.id AND NOT o.settled) AS running
        FROM supply_bom_checks c
        LEFT JOIN LATERAL (
            SELECT checked_at, answer -> 'rollup' AS rollup,
                   (SELECT jsonb_object_agg(status, n) FROM (
                       SELECT COALESCE(line.value ->> 'status', 'unknown') AS status, COUNT(*) AS n
                       FROM jsonb_each(answer -> 'lines') AS line GROUP BY 1) AS counted) AS statuses
            FROM supply_bom_check_readings WHERE check_id = c.id ORDER BY settled DESC, checked_at DESC LIMIT 1) r ON TRUE
        ORDER BY r.checked_at DESC NULLS LAST, c.id
        """
    ).fetchall()
    return [
        {**_summary(row), "checked_at": row["checked_at"].isoformat() if row["checked_at"] else None, "running": row["running"], "rollup": row["rollup"],
         "statuses": row["statuses"] or {}}
        for row in rows
    ]


def _check(conn, check_id: str, *, lock: bool = False) -> dict[str, Any]:
    row = conn.execute(f"SELECT * FROM supply_bom_checks WHERE id = %s{' FOR UPDATE' if lock else ''}", (check_id,)).fetchone()
    if row is None:
        raise CheckNotFound(check_id)
    return row


def get(conn, check_id: str, reading_id: str | None = None) -> dict[str, Any]:
    """A saved check with its readings, and one of them in full: the asked one, or the last. ``changes`` compares it with the
    settled reading before it."""

    from app.services.supply import oneoff

    check = _check(conn, check_id)
    readings = conn.execute(
        "SELECT id, checked_at, checked_by_name, checked_by, request_id, settled FROM supply_bom_check_readings WHERE check_id = %s "
        "ORDER BY settled, checked_at DESC, id DESC", (check_id,),
    ).fetchall()
    index = next((at for at, row in enumerate(readings) if row["id"] == reading_id), None) if reading_id else 0
    if index is None or not readings:
        raise CheckNotFound(reading_id or check_id)
    shown = readings[index]
    earlier = next((row for row in readings[index + 1:] if row["settled"]), None) if shown["settled"] else None
    stored = {
        row["id"]: row for row in conn.execute(
            "SELECT id, answer, sources, checked_at FROM supply_bom_check_readings WHERE id = ANY(%s)",
            ([shown["id"], *([earlier["id"]] if earlier else [])],),
        ).fetchall()
    }
    # The rule holds from the moment it applies, not from the next run of the task that deletes.
    _without_unkept(conn, [(row["answer"], row["sources"], row["checked_at"]) for row in stored.values()], clock.now())
    answer = stored[shown["id"]]["answer"]
    changes: dict[str, list[dict[str, Any]]] = {}
    if earlier:
        before = stored[earlier["id"]]["answer"]["lines"]
        changes = {key: found for key, entry in answer["lines"].items() if key in before and (found := _line_changes(before[key], entry))}
    _forget_deleted_parts(conn, answer)
    progress = None
    if not shown["settled"]:
        try:
            progress = oneoff.progress(conn, shown["request_id"])
        except KeyError:
            progress = None
    return {
        **_summary(check),
        "created_by": check["created_by"],
        "lines": check["lines"],
        "readings": [_reading(row) for row in readings],
        "reading": {**_reading(shown), "progress": progress, "lookup": answer, "changes": changes, "compared_to": earlier["checked_at"].isoformat() if earlier else None},
    }


def _reading(row: Mapping[str, Any]) -> dict[str, Any]:
    return {"id": row["id"], "checked_at": row["checked_at"].isoformat(), "checked_by_name": row["checked_by_name"] or row["checked_by"], "settled": row["settled"]}


def _forget_deleted_parts(conn, answer: dict[str, Any]) -> None:
    """A part only a one-off check named is deleted after a while (``oneoff.expire``): its line must not link to it."""

    named = sorted({part_id for entry in answer["lines"].values() for part_id in _parts_of(entry)})
    alive = {row["id"] for row in conn.execute("SELECT id FROM supply_parts WHERE id = ANY(%s)", (named,)).fetchall()}
    for entry in answer["lines"].values():
        if entry.get("part_id") not in alive:
            entry["part_id"] = None
        if entry.get("alternates"):
            entry["alternates"] = [item for item in entry["alternates"] if item["part_id"] in alive]


def create(
    conn, name: str, file_name: str, build_quantity: int, lines: Sequence[Mapping[str, Any]], actor: str, actor_name: str = "",
) -> str:
    """Save a check with what Prism holds about its lines now. When a one-off check the person started on them is still
    running, the reading stays open and takes its result. Returns the check's id."""

    actor, name = actor_text(actor), " ".join(_clean(name).split())
    if not name or len(name) > MAX_NAME:
        raise CheckRefused(f"Give the check a name of up to {MAX_NAME} characters.")
    if not lines:
        raise CheckRefused("There is no line to save.")
    kept = [
        {"key": _clean(line["key"]), "manufacturer": _clean(line["manufacturer"]), "mpn": _clean(line["mpn"]), "lcsc": line["lcsc"],
         "quantity": line["quantity"], "references": [_clean(text) for text in line["references"]]}
        for line in lines
    ]
    if len({line["key"] for line in kept}) != len(kept):
        raise CheckRefused("Two lines have the same key.")
    if sum(len(text) for line in kept for text in line["references"]) > MAX_REFERENCE_CHARS:
        raise CheckRefused("The references are too long to save.")
    if conn.execute("SELECT COUNT(*) AS n FROM supply_bom_checks").fetchone()["n"] >= MAX_CHECKS:
        raise CheckRefused(f"At most {MAX_CHECKS} checks can be saved. Delete one first.")
    check = {"id": uuid.uuid4().hex}
    conn.execute(
        "INSERT INTO supply_bom_checks (id, name, file_name, build_quantity, lines, line_count, created_by, created_by_name, created_at) "
        "VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s)",
        (check["id"], name, _clean(file_name)[:255], build_quantity, json.dumps(kept), len(kept), actor, actor_name.strip()[:120], clock.now()),
    )
    answer = _answer(conn, kept, build_quantity)
    running = conn.execute(
        "SELECT q.id FROM supply_read_requests q WHERE q.finished_at IS NULL AND q.requested_by = %s AND EXISTS "
        "(SELECT 1 FROM supply_read_request_work w WHERE w.request_id = q.id AND w.part_id = ANY(%s)) ORDER BY q.created_at DESC LIMIT 1",
        (actor, [part_id for entry in answer["lines"].values() for part_id in _parts_of(entry)]),
    ).fetchone()
    _add_reading(conn, check, answer, actor, actor_name, running["id"] if running else "")
    write_audit(conn, actor, "bom_check.save", check["id"], {"lines": len(kept)}, subject_kind="bom_check")
    return check["id"]


def again(conn, check_id: str, actor: str, actor_name: str = "") -> None:
    """Check the saved lines again. Lines nobody read within ``FRESH`` are asked at the distributors once; when there are
    none, the new reading is what Prism already holds."""

    from app.services.supply import oneoff

    actor = actor_text(actor)
    check = _check(conn, check_id, lock=True)
    if conn.execute("SELECT 1 FROM supply_bom_check_readings WHERE check_id = %s AND NOT settled", (check_id,)).fetchone():
        raise CheckRunning("The last check of this BOM is still running.")
    answer = _answer(conn, check["lines"], check["build_quantity"])
    since = clock.now() - FRESH
    ask = [
        (line["manufacturer"], line["mpn"]) for line in check["lines"]
        if line["manufacturer"] and line["mpn"] and not _read_since(answer["lines"][line["key"]], since)
    ]
    request_id = ""
    if ask:
        made = oneoff.request(conn, "bom", ask, actor)
        request_id = made["id"] if made["parts"] else ""
    _add_reading(conn, check, answer, actor, actor_name, request_id)
    write_audit(conn, actor, "bom_check.again", check_id, {"asked": len(ask)}, subject_kind="bom_check")


def _read_since(entry: Mapping[str, Any], since: datetime) -> bool:
    return bool(entry.get("watched")) or (bool(entry.get("fetched_at")) and datetime.fromisoformat(entry["fetched_at"]) >= since)


def delete(conn, check_id: str, actor: str, may_delete: Callable[[str], bool]) -> None:
    """``may_delete`` is asked with who saved the check."""

    check = _check(conn, check_id, lock=True)
    if not may_delete(check["created_by"]):
        raise Denied("Only who saved a check or an administrator can delete it.")
    conn.execute("DELETE FROM supply_bom_checks WHERE id = %s", (check_id,))
    write_audit(conn, actor, "bom_check.delete", check_id, {"name": check["name"]}, subject_kind="bom_check")
