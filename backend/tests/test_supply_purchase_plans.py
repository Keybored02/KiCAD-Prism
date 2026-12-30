"""Which distributors to buy a build from. The project's plans need ``PRISM_DATABASE_URL``."""

from __future__ import annotations

import csv
import io
import itertools
import json
import os
import random
import sys
import unittest
import uuid
import zipfile
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from app.services.supply import purchase_plans  # noqa: E402
from app.services.supply.pricing import Quote  # noqa: E402
from app.services.supply.purchase_plans import Delivery, Plan  # noqa: E402
from supply_api_helpers import request as _request  # noqa: E402

POSTGRES_URL = os.environ.get("PRISM_DATABASE_URL", "").strip()
NOW = datetime.now(timezone.utc)


def quote(distributor: str, cost, covers: bool = True) -> Quote:
    price = Decimal(str(cost))
    return Quote(price=price, native=price, currency="EUR", quantity=1, within=True, holds=True, covers=covers, lead_days=None, connector_id=distributor, offer={})


def offers(**parts) -> dict[str, dict[str, Quote]]:
    return {part: {name: quote(name, cost) for name, cost in costs.items()} for part, costs in parts.items()}


def total(plan: Plan, delivery: dict[str, Delivery]) -> Decimal:
    return sum((spent + (delivery[name].of(spent) if name in delivery else 0) for name, spent in plan.goods().items()), Decimal(0))


def bought_at(plan: Plan) -> dict[str, str]:
    return {part: chosen.connector_id for part, chosen in plan.picks.items()}


def every_way(given: dict[str, dict[str, Quote]], delivery: dict[str, Delivery]) -> Decimal:
    """The lowest total of every way to buy the parts, one distributor for each."""

    return min(total(Plan(dict(zip(given, picks))), delivery) for picks in itertools.product(*(costs.values() for costs in given.values())))


class PlanTests(unittest.TestCase):
    def test_delivery_can_make_a_dearer_offer_the_cheaper_way_to_buy(self) -> None:
        given = offers(r1={"a": "1.00", "b": "1.50"}, r2={"a": "3.00", "b": "2.00"})
        alone = purchase_plans.work_out(given, {}, {})
        self.assertEqual(bought_at(alone.lowest_total), {"r1": "a", "r2": "b"}, "delivery costs nothing: each part at its cheapest")
        together = purchase_plans.work_out(given, {"a": Delivery(Decimal(5)), "b": Delivery(Decimal(5))}, {})
        self.assertEqual(bought_at(together.lowest_total), {"r1": "b", "r2": "b"})

    def test_a_part_is_moved_to_reach_free_delivery(self) -> None:
        given = offers(r1={"a": "9.00"}, r2={"a": "1.50", "b": "1.00"}, r3={"b": "20.00"})
        delivery = {"a": Delivery(Decimal(8), Decimal(10)), "b": Delivery(Decimal(8), Decimal(15))}
        self.assertEqual(bought_at(purchase_plans.work_out(given, delivery, {}).lowest_total), {"r1": "a", "r2": "a", "r3": "b"})

    def test_the_fewest_distributors_and_what_fewer_would_lack(self) -> None:
        given = offers(r1={"a": "1", "b": "2", "c": "9"}, r2={"b": "1", "c": "9"}, r3={"a": "1", "c": "9"}, r4={"b": "1"})
        plans = purchase_plans.work_out(given, {}, {})
        self.assertEqual(bought_at(plans.fewest), {"r1": "a", "r2": "b", "r3": "a", "r4": "b"}, "a and b are cheaper than b and c")
        (one,) = plans.fewer
        self.assertEqual(bought_at(one), {"r1": "b", "r2": "b", "r4": "b"}, "three parts at b cost less than three at c")

    def test_the_preferred_plan_follows_the_order_of_each_part(self) -> None:
        given = offers(r1={"a": "1", "b": "2"}, r2={"a": "1", "c": "3"}, r3={"a": "4", "c": "3"})
        plans = purchase_plans.work_out(given, {}, {"r1": ["b", "a"], "r2": ["b", "c"], "r3": ["b"]})
        self.assertEqual(bought_at(plans.preferred), {"r1": "b", "r2": "c", "r3": "c"}, "the first that has it, else the cheapest")
        self.assertIsNone(purchase_plans.work_out(given, {}, {"r1": []}).preferred)

    def test_only_offers_whose_stock_covers_the_order_count(self) -> None:
        self.assertEqual(purchase_plans.cheapest_by_distributor([quote("a", 1, covers=False), quote("a", 3), quote("a", 2), quote("b", 1, covers=False)]), {"a": quote("a", 2)})
        self.assertIsNone(purchase_plans.work_out({}, {}, {}))

    def test_past_the_limit_the_distributors_with_the_most_parts_are_tried(self) -> None:
        names = [f"d{index:02}" for index in range(purchase_plans.MAX_DISTRIBUTORS + 1)]
        plans = purchase_plans.work_out(offers(r1={name: 1 for name in names}, r2={name: 1 for name in names[1:]}), {}, {})
        self.assertEqual(plans.left_out, ["d00"])

    def test_the_lowest_total_is_the_one_a_full_search_finds(self) -> None:
        pick, missed = random.Random(5), 0
        for case in range(120):
            names = ["a", "b", "c"]
            given = {
                f"r{part}": {name: quote(name, Decimal(pick.randint(20, 1500)) / 100) for name in names if pick.random() < 0.7} or {"a": quote("a", 1)}
                for part in range(pick.randint(2, 6))
            }
            # Every other case has free delivery limits, where moving a part can pay and a rare combination is missed.
            delivery = {name: Delivery(Decimal(pick.randint(2, 12)), Decimal(pick.randint(5, 40)) if case % 2 else None) for name in names}
            found, best = total(purchase_plans.work_out(given, delivery, {}).lowest_total, delivery), every_way(given, delivery)
            if case % 2:
                missed += found > best
                self.assertLessEqual(found, best * Decimal("1.05"))
            else:
                self.assertEqual(found, best)
        self.assertLessEqual(missed, 1)


@unittest.skipUnless(POSTGRES_URL, "PRISM_DATABASE_URL is required for supply tests")
class ProjectPlanTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        from fastapi import FastAPI

        from app.api import supply_connectors, supply_release
        from app.core.errors import install_error_handlers
        from app.core.security import AuthenticatedUser
        from app.services.supply.connectors import ConnectorService
        from app.services.supply.store import SupplyStore
        from app.services.trackers.secrets import CredentialKeyring

        cls.users = {role: AuthenticatedUser(email=f"{role}@example.com", name=role, role=role) for role in ("viewer", "designer")}
        cls.store = type("TestSupplyStore", (SupplyStore,), {"schema": f"supply_plans_test_{uuid.uuid4().hex[:8]}"})()
        cls.store.initialize()
        ring = CredentialKeyring({"t": os.urandom(32)}, "t")
        connectors = ConnectorService(cls.store, keyring_factory=lambda: ring, allow_dev=lambda: True)
        cls.app = FastAPI()
        install_error_handlers(cls.app)
        cls.app.include_router(supply_release.router)
        cls.patcher = mock.patch.object(supply_connectors, "service", connectors)
        cls.patcher.start()
        cls.first = connectors.create(actor="seed@example.com", provider="fake", currency="EUR", display_name="First", interactive_reserve_pct=0)["id"]
        cls.second = connectors.create(actor="seed@example.com", provider="lcsc", display_name="Second", daily_budget=1000)["id"]
        with cls.store.connection() as conn:
            conn.execute("INSERT INTO supply_manufacturers (id, name, name_key) VALUES ('m1', 'Acme', 'acme')")

    @classmethod
    def tearDownClass(cls) -> None:
        from support.postgres import APPLICATION_URL, drop_schema

        cls.patcher.stop()
        drop_schema(cls.store.schema, url=APPLICATION_URL)

    def offer(self, mpn: str, connector: str, breaks: list, *, stock: int = 1000, currency: str = "EUR", moq: int = 1) -> None:
        from app.services.supply import parts

        listing = uuid.uuid4().hex
        with self.store.connection() as conn:
            part = parts.ensure_part(conn, "Acme", mpn, "seed@example.com")
            conn.execute(
                "INSERT INTO supply_listings (id, connector_id, sku, part_id, raw_mpn, raw_manufacturer, match_state) VALUES (%s, %s, %s, %s, 'x', 'Acme', 'exact')",
                (listing, connector, f"{mpn}-{connector[:4]}", part.id))
            conn.execute(
                "INSERT INTO supply_offers (listing_id, fetched_at, stock, moq, order_multiple, price_breaks, currency) VALUES (%s, %s, %s, %s, 1, %s::jsonb, %s)",
                (listing, NOW, stock, moq, json.dumps(breaks), currency))

    def bom(self, project: str, *mpns: str) -> None:
        from app.services.supply import usage

        parts = [
            {"reference": f"U{index}", "fields": {"Manufacturer": "Acme", "Manufacturer Part Number": mpn, "DNP": "No", "In BOM": "Yes"}}
            for index, mpn in enumerate(mpns)
        ]
        with self.store.connection() as conn:
            usage.store_project(conn, project, project, "rev1", usage.lines_from_components(parts), NOW)

    def settings(self, **pricing) -> None:
        from app.services.supply import settings

        with self.store.connection() as conn:
            settings.save_form(conn, pricing, "seed@example.com")

    def plans(self, project: str, query: str = "build_quantity=10", role: str = "designer"):
        with mock.patch("app.api.supply_release.get_project_for_role_or_404"):
            return _request(self.app, "GET", f"/api/supply/projects/{project}/purchase-plans", user=self.users[role], query=query)

    def test_a_builds_plans_with_delivery_minimum_orders_and_what_cannot_be_bought(self) -> None:
        self.offer("PLAN-1", self.first, [[1, "1.00"]])
        self.offer("PLAN-1", self.second, [[1, "0.90"]])
        self.offer("PLAN-2", self.first, [[1, "2.00"], [12, "1.50"]])
        self.offer("PLAN-3", self.first, [[1, "5.00"]], stock=4)
        self.offer("PLAN-4", self.first, [[1, "5.00"]], currency="XYZ")
        self.bom("plan_a", "PLAN-1", "PLAN-2", "PLAN-3", "PLAN-4", "PLAN-9")
        self.settings(delivery={self.first: {"cost": "10", "free_from": "30", "currency": "EUR"}, self.second: {"cost": "3.00", "free_from": None, "currency": "EUR"}})
        found = self.plans("plan_a").json
        lowest = found["lowest_total"]
        # At the first for both: 10.00 and 12 pieces of the other for 18.00, and 10.00 to deliver. The second would add 3.00 to save 1.00.
        self.assertEqual((lowest["goods"], lowest["delivery"], lowest["total"]), ("28.00", "10.00", "38.00"))
        (only,) = lowest["distributors"]
        self.assertEqual((only["connector_name"], only["parts"], only["to_free_delivery"]), ("First", 2, "2.00"))
        self.assertEqual((lowest["extra_pieces"], lowest["extra_cost"]), (2, "3.00"), "12 are bought for the price break, 10 are needed")
        self.assertEqual({row["mpn"]: row["reason"] for row in found["not_bought"]}, {"PLAN-3": "no_stock", "PLAN-4": "no_price", "PLAN-9": "not_tracked"})
        self.assertEqual((found["without_rate"], found["preferred"], found["build_quantity"]), (["XYZ"], None, 10))

        self.settings(distributor_order=[self.second])
        found = self.plans("plan_a").json
        self.assertEqual({row["connector_name"] for row in found["preferred"]["distributors"]}, {"First", "Second"})
        self.assertEqual({row["delivery"] for row in found["preferred"]["distributors"]}, {None}, "no cost is set, so it is not known")

    def plan_files(self, project: str, plan: str, query: str = "build_quantity=10") -> dict[str, list[list[str]]]:
        """The rows of each CSV in a plan's zip."""

        with mock.patch("app.api.supply_release.get_project_for_role_or_404", return_value=SimpleNamespace(name="Board: A")):
            answer = _request(self.app, "GET", f"/api/supply/projects/{project}/purchase-plans/{plan}.zip", user=self.users["designer"], query=query)
        if answer.status != 200:
            return {}
        with zipfile.ZipFile(io.BytesIO(answer.body)) as archive:
            return {name: list(csv.reader(io.StringIO(archive.read(name).decode()))) for name in archive.namelist()}

    def test_a_plans_files_say_what_to_buy_where_and_what_is_not_bought(self) -> None:
        self.offer("FILE-1", self.first, [[1, "1.00"], [12, "0.80"]])
        self.offer("FILE-2", self.second, [[1, "2.00"]])
        self.bom("plan_files", "FILE-1", "FILE-1", "FILE-2", "FILE-2", "FILE-9")
        self.settings(delivery={self.first: {"cost": "10", "free_from": None, "currency": "EUR"}})
        files = self.plan_files("plan_files", "lowest_total", "build_quantity=5")
        self.assertEqual(sorted(files), ["by-distributor/First.csv", "by-distributor/No distributor.csv", "by-distributor/Second.csv", "plan.csv"])
        rows = [dict(zip(files["plan.csv"][0], row)) for row in files["plan.csv"][1:4]]
        self.assertEqual(
            [(row["Part number"], row["For the build"], row["To buy"], row["Distributor"], row["Cost for the build"]) for row in rows],
            [("FILE-1", "10", "12", "First", "9.6"), ("FILE-2", "10", "10", "Second", "20"), ("FILE-9", "5", "", "", "")])
        ends = {row[0]: row[-1] for row in files["plan.csv"][5:]}
        self.assertEqual((ends["Parts"], ends["Delivery, First"], ends["Delivery, Second"], ends["Total"]), ("29.60", "10.00", "not set", "39.60"))
        self.assertEqual(files["by-distributor/First.csv"][3][-1], "9.6")

        # With one distributor the other's line is with those nobody has.
        alone = self.plan_files("plan_files", "1", "build_quantity=5")
        self.assertEqual(len(alone["by-distributor/No distributor.csv"]), 3, "the heading and two lines")
        self.assertEqual((self.plan_files("plan_files", "2"), self.plan_files("plan_none", "fewest")), ({}, {}))
        self.settings(delivery={})

    def test_a_project_without_a_bom_and_a_viewer_get_no_plans(self) -> None:
        self.assertEqual(self.plans("plan_none").status, 404)
        self.assertEqual(self.plans("plan_none", query="spares=lots").status, 422)
        self.assertEqual(self.plans("plan_none", role="viewer").status, 403)

    def test_delivery_costs_are_checked_and_kept(self) -> None:
        from app.services.supply import settings

        self.settings(delivery={"c1": {"cost": "7.50", "free_from": 50, "currency": "USD"}})
        with self.store.connection() as conn:
            self.assertEqual(settings.to_dto(settings.load(conn))["delivery"], {"c1": {"cost": "7.5", "free_from": "50", "currency": "USD"}})
        for wrong in ({"cost": "-1", "currency": "EUR"}, {"cost": "x", "currency": "EUR"}, {"cost": "NaN", "currency": "EUR"}, {"cost": "1", "currency": "eur"}, {"cost": True, "currency": "EUR"}):
            with self.subTest(wrong), self.assertRaises(settings.SettingsError):
                self.settings(delivery={"c1": wrong})


if __name__ == "__main__":
    unittest.main()
