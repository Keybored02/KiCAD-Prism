"""Which distributors to buy a build from, counting what each one charges to deliver.

A costing prices each line alone, and the cheapest offer on every line can mean nine deliveries. This looks at the lines together:

* ``lowest_total``: the parts and their delivery cost the least.
* ``fewest``: the fewest distributors that have every part any of them has, and the cheapest of those.
* ``preferred``: each part at the first preferred distributor that has it.

Every set of distributors is tried, with each part at the cheapest of the set, so the result is exact when delivery has one cost.
With a free delivery limit, parts are also moved to a distributor that is short of its limit when that costs less. That step takes
the best parts one at a time: it can miss a combination, but never costs more than not moving.

Only offers whose stock covers the order count. It calculates and never orders: no cart, no call to a distributor.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Iterator, Mapping, Sequence

from app.services.supply.pricing import Quote

# Each distributor more doubles the sets to try. Prism reads nine, and this many take about a second for 300 parts.
MAX_DISTRIBUTORS = 11
# Whole numbers add up faster than decimals, and exactly.
_SCALE = 10**6
# More than any build costs: a part a set of distributors does not have.
_MISSING = 10**24


@dataclass(frozen=True, slots=True)
class Delivery:
    """What a distributor charges to deliver, and the cost of the parts from which it is free. In the plans' currency."""

    cost: Decimal
    free_from: Decimal | None = None

    def of(self, goods: Decimal) -> Decimal:
        return Decimal(0) if self.free_from is not None and goods >= self.free_from else self.cost


@dataclass(frozen=True, slots=True)
class Plan:
    """The quote to buy each part with, by part id. A part none of the plan's distributors has is left out."""

    picks: Mapping[str, Quote]

    def goods(self) -> dict[str, Decimal]:
        """What the parts cost at each distributor of the plan."""

        spent: dict[str, Decimal] = {}
        for quote in self.picks.values():
            spent[quote.connector_id] = spent.get(quote.connector_id, Decimal(0)) + quote.cost
        return spent


@dataclass(frozen=True, slots=True)
class Plans:
    lowest_total: Plan
    fewest: Plan
    preferred: Plan | None  # None when no distributor is preferred
    fewer: list[Plan]  # the best plan at one distributor, at two and so on, up to one below ``fewest``: each lacks some parts
    left_out: list[str]  # distributors past ``MAX_DISTRIBUTORS``, which no plan looks at


def cheapest_by_distributor(quotes: Sequence[Quote]) -> dict[str, Quote]:
    """The cheapest quote of each distributor whose stock covers the order; the first on a tie."""

    best: dict[str, Quote] = {}
    for quote in quotes:
        if quote.covers and (quote.connector_id not in best or quote.cost < best[quote.connector_id].cost):
            best[quote.connector_id] = quote
    return best


class _Table:
    """The cost of each part at each distributor in whole numbers, by their positions."""

    def __init__(self, parts: Sequence[str], distributors: Sequence[str], offers: Mapping[str, Mapping[str, Quote]], delivery: Mapping[str, Delivery]) -> None:
        self.parts, self.distributors, self.offers = parts, distributors, offers
        self.costs = [
            [_whole(offers[part][name].cost) if name in offers[part] else _MISSING for part in parts] for name in distributors
        ]
        self.fees = [_whole(delivery[name].cost) if name in delivery else 0 for name in distributors]
        self.free_from = [
            _whole(delivery[name].free_from) if name in delivery and delivery[name].free_from is not None else None for name in distributors
        ]

    def sets(self) -> Iterator[tuple[int, list[int], list[int]]]:
        """Every set of distributors but the empty one: its size, the least each part costs there, and where."""

        def grow(position: int, size: int, costs: list[int], where: list[int]) -> Iterator[tuple[int, list[int], list[int]]]:
            if position == len(self.distributors):
                if size:
                    yield size, costs, where
                return
            yield from grow(position + 1, size, costs, where)
            column = self.costs[position]
            yield from grow(
                position + 1, size + 1, [min(pair) for pair in zip(costs, column)],
                [position if here < cost else held for here, cost, held in zip(column, costs, where)],
            )

        yield from grow(0, 0, [_MISSING] * len(self.parts), [-1] * len(self.parts))

    def total(self, where: Sequence[int]) -> int:
        """What the parts cost at the distributors they are at, with delivery."""

        return sum(goods + self._fee(at, goods) for at, goods in self._goods(where).items())

    def _goods(self, where: Sequence[int]) -> dict[int, int]:
        spent: dict[int, int] = {}
        for part, at in enumerate(where):
            if at >= 0:
                spent[at] = spent.get(at, 0) + self.costs[at][part]
        return spent

    def _fee(self, at: int, goods: int) -> int:
        limit = self.free_from[at]
        return 0 if limit is not None and goods >= limit else self.fees[at]

    def reach_free_delivery(self, where: list[int], total: int) -> tuple[list[int], int]:
        """Move parts to a distributor that is short of its free delivery limit, while that makes the whole cost less."""

        for at in sorted(self._goods(where)):
            goods = self._goods(where).get(at, 0)
            if self._fee(at, goods) == 0 or self.free_from[at] is None:
                continue
            moved = self._filled(where, at, self.free_from[at] - goods)
            if moved is not None and (cost := self.total(moved)) < total:
                where, total = moved, cost
        return where, total

    def _filled(self, where: list[int], at: int, short: int) -> list[int] | None:
        """``where`` with parts moved to ``at`` that cost ``short`` more there together. The parts that add the least for what they
        bring are taken first; after each one, the cheapest single part that is enough to finish is tried."""

        column = self.costs[at]
        others = [part for part, held in enumerate(where) if held not in (at, -1) and 0 < column[part] < _MISSING]
        extra = {part: column[part] - self.costs[where[part]][part] for part in others}
        others.sort(key=lambda part: extra[part] / column[part])
        added, best, least = 0, None, self.fees[at]  # moving more than delivery costs never pays
        for taken, part in enumerate(others):
            enough = [other for other in others[taken:] if column[other] >= short]
            last = min(enough, key=lambda other: extra[other], default=None)
            if last is not None and added + extra[last] < least:
                best, least = [*others[:taken], last], added + extra[last]
            added, short = added + extra[part], short - column[part]
            if added >= least or short <= 0:
                break
        if best is None:
            return None
        moved = list(where)
        for part in best:
            moved[part] = at
        return moved

    def plan(self, where: Sequence[int]) -> Plan:
        return Plan({part: self.offers[part][self.distributors[at]] for part, at in zip(self.parts, where) if at >= 0})


def _whole(amount: Decimal) -> int:
    return int((amount * _SCALE).to_integral_value())


def _looked_at(offers: Mapping[str, Mapping[str, Quote]]) -> tuple[list[str], list[str]]:
    """The distributors to try and those past the limit: the ones with the most parts first."""

    parts_at: dict[str, int] = {}
    for by_distributor in offers.values():
        for name in by_distributor:
            parts_at[name] = parts_at.get(name, 0) + 1
    ranked = sorted(parts_at, key=lambda name: (-parts_at[name], name))
    return ranked[:MAX_DISTRIBUTORS], ranked[MAX_DISTRIBUTORS:]


def work_out(
    offers: Mapping[str, Mapping[str, Quote]], delivery: Mapping[str, Delivery], preferred: Mapping[str, Sequence[str]],
) -> Plans | None:
    """The plans for the parts ``offers`` has: per part, the quote at each distributor (``cheapest_by_distributor``). ``preferred`` is
    the distributors a part is preferably bought at, the first one first. None when no part has a quote."""

    distributors, left_out = _looked_at(offers)
    parts = [part for part, by_distributor in offers.items() if any(name in by_distributor for name in distributors)]
    if not parts:
        return None
    table = _Table(parts, distributors, offers, delivery)
    # The best of each size: the parts it lacks, its total and where each part is bought.
    best: dict[int, tuple[int, int, list[int]]] = {}
    # The cheapest set that has every part, and its size: a larger one is only of use when it costs less.
    complete: tuple[int, int] | None = None
    for size, costs, where in table.sets():
        lacks, goods = divmod(sum(costs), _MISSING)
        if size in best and (lacks, goods) >= best[size][:2]:
            continue
        if complete is not None and size >= complete[1] and (lacks or goods >= complete[0]):
            continue
        held, total = table.reach_free_delivery(where, table.total(where))
        if size not in best or (lacks, total) < best[size][:2]:
            best[size] = (lacks, total, held)
            if not lacks and (complete is None or total < complete[0]):
                complete = (total, size)
    whole = [size for size, (lacks, _total, _where) in best.items() if not lacks]
    fewest = min(whole)
    lowest = min(whole, key=lambda size: (best[size][1], size))
    return Plans(
        lowest_total=table.plan(best[lowest][2]), fewest=table.plan(best[fewest][2]),
        preferred=_preferred(parts, offers, preferred) if any(preferred.get(part) for part in parts) else None,
        fewer=[table.plan(best[size][2]) for size in range(1, fewest)], left_out=left_out,
    )


def _preferred(parts: Sequence[str], offers: Mapping[str, Mapping[str, Quote]], preferred: Mapping[str, Sequence[str]]) -> Plan:
    picks = {}
    for part in parts:
        chosen = next((name for name in preferred.get(part, ()) if name in offers[part]), None)
        picks[part] = offers[part][chosen] if chosen else min(offers[part].values(), key=lambda quote: quote.cost)
    return Plan(picks)
