"""The purchase plans of a project's BOM for a build (``purchase_plans``), from the stored lines and offers. Calls no distributor."""

from __future__ import annotations

import io
import zipfile
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any, Mapping

from app.services.supply import bom_lookup, fx, pricing, project_supply, purchase_plans, usage
from app.services.supply.csv_cells import safe_cell
from app.services.supply.errors import Missing
from app.services.supply.providers import registry
from app.services.supply.settings import DeliveryCharge

NOT_TRACKED, NO_PRICE, NO_STOCK = "not_tracked", "no_price", "no_stock"


def _money(amount: Decimal) -> str:
    return format(amount.quantize(Decimal("0.01")), "f")


def _delivery(charges: Mapping[str, DeliveryCharge], currency: str, rates: fx.Rates | None) -> dict[str, purchase_plans.Delivery]:
    """The delivery charges in the plans' currency. One whose currency has no rate is left out, as if it was not set."""

    known = {}
    for name, charge in charges.items():
        rate = Decimal(1) if charge.currency == currency else rates.convert(Decimal(1), charge.currency, currency) if rates else None
        if rate is not None:
            known[name] = purchase_plans.Delivery(charge.cost * rate, None if charge.free_from is None else charge.free_from * rate)
    return known


def _distributor(name: str, quotes: list[pricing.Quote], delivery: purchase_plans.Delivery | None) -> dict[str, Any]:
    goods = sum((quote.cost for quote in quotes), Decimal(0))
    charged = delivery.of(goods) if delivery else None
    return {
        "connector_id": name, "connector_name": quotes[0].offer["connector_name"], "provider": quotes[0].offer["provider"],
        "parts": len(quotes), "goods": _money(goods), "delivery": None if charged is None else _money(charged),
        "to_free_delivery": _money(delivery.free_from - goods) if charged and delivery and delivery.free_from is not None else None,
    }


def _plan(
    plan: purchase_plans.Plan, offered: list[str], loaded: bom_lookup.Loaded, needs: Mapping[str, int], delivery: Mapping[str, purchase_plans.Delivery],
) -> dict[str, Any]:
    """A plan as the API gives it. ``offered`` is every part some distributor has."""

    goods = plan.goods()
    charged = sum((delivery[name].of(spent) for name, spent in goods.items() if name in delivery), Decimal(0))
    bought = sum(goods.values(), Decimal(0))
    quotes = list(plan.picks.values())
    reads = [quote.offer["fetched_at"] for quote in quotes if isinstance(quote.offer.get("fetched_at"), datetime)]
    return {
        "total": _money(bought + charged), "goods": _money(bought), "delivery": _money(charged),
        "distributors": [
            _distributor(name, [quote for quote in quotes if quote.connector_id == name], delivery.get(name))
            for name in sorted(goods, key=lambda name: (-goods[name], name))
        ],
        "lines": [
            {
                "key": loaded.first_line[part], "part_id": quote.offer["part_id"], "connector_id": quote.connector_id, "sku": quote.offer["sku"],
                "packaging": quote.offer["packaging"], "need": needs[part], "quantity": quote.quantity,
                "unit_price": format(quote.native.normalize(), "f"), "currency": quote.currency, "cost": _money(quote.cost),
            }
            for part, quote in plan.picks.items()
        ],
        "extra_pieces": sum(quote.quantity - needs[part] for part, quote in plan.picks.items()),
        "extra_cost": _money(sum((quote.price * (quote.quantity - needs[part]) for part, quote in plan.picks.items()), Decimal(0))),
        "missing": [loaded.first_line[part] for part in offered if part not in plan.picks],
        "oldest_read": min(reads).isoformat() if reads else None,
        "test_data": any(registry.is_simulated(quote.offer["provider"]) for quote in quotes),
    }


@dataclass(frozen=True)
class _Worked:
    """What a build's plans are worked out from, and the plans."""

    rows: list[dict[str, Any]]
    loaded: bom_lookup.Loaded
    build_quantity: int
    percent: float | None
    needs: Mapping[str, int]
    delivery: Mapping[str, purchase_plans.Delivery]
    offered: list[str]
    without: Mapping[str, str]  # the parts no plan can buy, and why
    unrated: list[str]
    plans: purchase_plans.Plans | None


def _work_out(conn, project_id: str, variant: str, build_quantity: int | None, attrition_percent: float | None | str) -> _Worked | None:
    rows = usage.project_rows(conn, project_id, variant)
    if not rows:
        return None
    _tracked, build_quantity, percent = project_supply.build_of(conn, project_id, build_quantity, attrition_percent)
    loaded = bom_lookup.load(conn, [project_supply.bom_line(row) for row in rows], **bom_lookup.library_readers(conn))
    prices = loaded.settings.pricing
    needs = bom_lookup.needs_of(loaded, build_quantity, percent)
    delivery = _delivery(prices.delivery, prices.base_currency, loaded.rates)

    offered: dict[str, dict[str, pricing.Quote]] = {}
    without: dict[str, str] = {}
    unrated: set[str] = set()
    for part, need in needs.items():
        offers = bom_lookup.offers_of(loaded, part)
        unrated.update(pricing.unrated(offers, prices.base_currency, loaded.rates))
        quotes, larger = bom_lookup.ways_to_buy(offers, need, prices.base_currency, loaded.rates)
        cheapest = purchase_plans.cheapest_by_distributor([*quotes, *larger])
        if cheapest:
            offered[part] = cheapest
        else:
            without[part] = NO_STOCK if quotes else NO_PRICE
    preferred = {part: bom_lookup.preferred_order(part, loaded.preferred_of, loaded.settings) for part in offered}
    return _Worked(
        rows=rows, loaded=loaded, build_quantity=build_quantity, percent=percent, needs=needs, delivery=delivery, offered=list(offered),
        without=without, unrated=sorted(unrated), plans=purchase_plans.work_out(offered, delivery, preferred),
    )


def for_project(
    conn, project_id: str, variant: str = "", build_quantity: int | None = None, attrition_percent: float | None | str = project_supply.DEFAULT,
) -> dict[str, Any] | None:
    """The plans and the lines no plan can buy, or None when the project's BOM has not been read. The build and the spares are the
    project's own unless asked otherwise, as on its Supply page."""

    worked = _work_out(conn, project_id, variant, build_quantity, attrition_percent)
    if worked is None:
        return None
    loaded, found = worked.loaded, worked.plans

    def shown(plan: purchase_plans.Plan | None) -> dict[str, Any] | None:
        return None if plan is None else _plan(plan, worked.offered, loaded, worked.needs, worked.delivery)

    return {
        "variant": variant, "build_quantity": worked.build_quantity, "attrition_percent": worked.percent, "currency": loaded.settings.pricing.base_currency,
        "rates_day": loaded.rates.day.isoformat() if loaded.rates and loaded.rates.day else None,
        "lowest_total": shown(found.lowest_total) if found else None,
        "fewest": shown(found.fewest) if found else None,
        "preferred": shown(found.preferred) if found else None,
        "fewer": [shown(plan) for plan in found.fewer] if found else [],
        "not_bought": [
            {"key": line.key, "manufacturer": line.manufacturer, "mpn": line.mpn, "reason": reason}
            for line in loaded.lines if (reason := _reason(loaded.resolved[line.key][1], worked.without))
        ],
        "without_rate": worked.unrated,
        "left_out": found.left_out if found else [],
    }


def _reason(part_id: str | None, without: Mapping[str, str]) -> str | None:
    """Why no plan buys a line; None when they can."""

    return without.get(part_id) if part_id else NOT_TRACKED


class NoSuchPlan(Missing):
    """The BOM has not been read, or the build has no such plan."""

    default_detail = "This project has no such plan"


def _named(plans: purchase_plans.Plans | None, name: str) -> purchase_plans.Plan:
    """A plan by the name a request gives it: one of the three, or the number of distributors of one of ``fewer``."""

    if plans is None:
        raise NoSuchPlan(name)
    named = {"lowest_total": plans.lowest_total, "fewest": plans.fewest, "preferred": plans.preferred}
    found = named.get(name) or {str(len(plan.goods())): plan for plan in plans.fewer}.get(name)
    if found is None:
        raise NoSuchPlan(name)
    return found


def plan_zip(
    conn, project_id: str, name: str, variant: str = "", build_quantity: int | None = None, attrition_percent: float | None | str = project_supply.DEFAULT,
) -> tuple[int, bytes]:
    """The boards and a plan as a zip: the whole BOM, and a file for each distributor, in the costing's columns. The lines the plan does
    not buy have a file of their own too."""

    worked = _work_out(conn, project_id, variant, build_quantity, attrition_percent)
    if worked is None:
        raise NoSuchPlan(name)
    plan, loaded = _named(worked.plans, name), worked.loaded
    result = bom_lookup.price(conn, loaded, worked.build_quantity, worked.percent)
    for line in loaded.lines:
        part, entry = loaded.resolved[line.key][1], result["lines"][line.key]
        if part not in plan.picks:
            entry.update(buy=None, bought_with=None)
        elif not entry["bought_with"]:
            entry["buy"] = _buy(plan.picks[part])

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        lines = [project_supply.cost_line(row, result["lines"][row["key"]]) for row in worked.rows]
        archive.writestr("plan.csv", project_supply.csv_text(lines, _footer(worked, plan)))
        for vendor, text in project_supply.vendor_csvs(worked.rows, result).items():
            archive.writestr(f"by-distributor/{project_supply.file_name(vendor)}.csv", text)
    return worked.build_quantity, out.getvalue()


def _buy(quote: pricing.Quote) -> dict[str, Any]:
    offer = quote.offer
    return {
        "connector_name": offer["connector_name"], "sku": offer["sku"], "quantity": quote.quantity, "unit_price": format(quote.native.normalize(), "f"),
        "currency": quote.currency, "extended": format((quote.native * quote.quantity).quantize(Decimal("0.0001")).normalize(), "f"),
    }


def _footer(worked: _Worked, plan: purchase_plans.Plan) -> list[list[Any]]:
    """What the plan adds up to, under its lines: the parts, each delivery, the total."""

    shown = _plan(plan, worked.offered, worked.loaded, worked.needs, worked.delivery)
    currency = worked.loaded.settings.pricing.base_currency
    rates, converted = worked.loaded.rates, any(quote.currency != currency for quote in plan.picks.values())
    rows = [("Parts", shown["goods"])]
    rows += [(f"Delivery, {item['connector_name']}", item["delivery"] or "not set") for item in shown["distributors"]]
    rows.append(("Total", shown["total"]))
    blank = [""] * (len(project_supply.COST_HEADER) - 3)
    return [
        *([safe_cell(label), *blank, currency, amount] for label, amount in rows),
        ["Prices are list prices without VAT and duties." + (f" Converted at the rates of {rates.day.isoformat()}." if converted and rates and rates.day else "")],
    ]
