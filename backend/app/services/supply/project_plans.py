"""The purchase plans of a project's BOM for a build (``purchase_plans``), from the stored lines and offers. Calls no distributor."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Mapping

from app.services.supply import bom_lookup, fx, pricing, project_supply, purchase_plans, usage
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


def for_project(
    conn, project_id: str, variant: str = "", build_quantity: int | None = None, attrition_percent: float | None | str = project_supply.DEFAULT,
) -> dict[str, Any] | None:
    """The plans and the lines no plan can buy, or None when the project's BOM has not been read. The build and the spares are the
    project's own unless asked otherwise, as on its Supply page."""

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
    found = purchase_plans.work_out(offered, delivery, preferred)

    def shown(plan: purchase_plans.Plan | None) -> dict[str, Any] | None:
        return None if plan is None else _plan(plan, list(offered), loaded, needs, delivery)

    return {
        "variant": variant, "build_quantity": build_quantity, "attrition_percent": percent, "currency": prices.base_currency,
        "rates_day": loaded.rates.day.isoformat() if loaded.rates and loaded.rates.day else None,
        "lowest_total": shown(found.lowest_total) if found else None,
        "fewest": shown(found.fewest) if found else None,
        "preferred": shown(found.preferred) if found else None,
        "fewer": [shown(plan) for plan in found.fewer] if found else [],
        "not_bought": [
            {"key": line.key, "manufacturer": line.manufacturer, "mpn": line.mpn, "reason": reason}
            for line in loaded.lines if (reason := _reason(loaded.resolved[line.key][1], without))
        ],
        "without_rate": sorted(unrated),
        "left_out": found.left_out if found else [],
    }


def _reason(part_id: str | None, without: Mapping[str, str]) -> str | None:
    """Why no plan buys a line; None when they can."""

    return without.get(part_id) if part_id else NOT_TRACKED
