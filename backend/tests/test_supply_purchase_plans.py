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
    def test_nothing_is_suggested_when_buying_each_part_at_its_cheapest_costs_the_least(self) -> None:
        plans = purchase_plans.work_out(offers(r1={"a": "1.00", "b": "1.50"}, r2={"a": "3.00", "b": "2.00"}), {})
        self.assertEqual(bought_at(plans.current), {"r1": "a", "r2": "b"})
        self.assertEqual((plans.cheapest, plans.fewer_deliveries), (None, None))

    def test_a_dearer_offer_can_be_the_cheaper_way_to_buy_once_delivery_counts(self) -> None:
        given = offers(r1={"a": "1.00", "b": "1.50"}, r2={"a": "3.00", "b": "2.00"})
        plans = purchase_plans.work_out(given, {"a": Delivery(Decimal(5)), "b": Delivery(Decimal(5))})
        self.assertEqual(bought_at(plans.current), {"r1": "a", "r2": "b"}, "what the costing buys")
        self.assertEqual(bought_at(plans.cheapest), {"r1": "b", "r2": "b"})
        self.assertIsNone(plans.fewer_deliveries, "the cheapest already has one delivery")

    def test_fewer_deliveries_is_there_only_while_it_still_saves(self) -> None:
        # Now: a, b and c for 3.00 and three deliveries of 2.00. Two distributors save 1.90, one saves 1.00.
        given = offers(r1={"a": "1.00", "c": "2.00"}, r2={"b": "1.00", "c": "1.10"}, r3={"c": "1.00"})
        delivery = {name: Delivery(Decimal(2)) for name in "abc"}
        plans = purchase_plans.work_out(given, delivery)
        self.assertEqual(bought_at(plans.cheapest), {"r1": "c", "r2": "c", "r3": "c"})
        dearer = purchase_plans.work_out({**given, "r1": {"a": quote("a", "1.00"), "c": quote("c", "4.50")}}, delivery)
        self.assertEqual(bought_at(dearer.cheapest), {"r1": "a", "r2": "c", "r3": "c"})
        self.assertEqual(bought_at(dearer.fewer_deliveries), {"r1": "c", "r2": "c", "r3": "c"}, "8.60 now 9.00")
        too_dear = purchase_plans.work_out({**given, "r1": {"a": quote("a", "1.00"), "c": quote("c", "4.90")}}, delivery)
        self.assertIsNone(too_dear.fewer_deliveries)

    def test_a_part_is_moved_to_reach_free_delivery(self) -> None:
        given = offers(r1={"a": "9.00"}, r2={"a": "1.50", "b": "1.00"}, r3={"b": "20.00"})
        delivery = {"a": Delivery(Decimal(8), Decimal(10)), "b": Delivery(Decimal(8), Decimal(15))}
        self.assertEqual(bought_at(purchase_plans.work_out(given, delivery).cheapest), {"r1": "a", "r2": "a", "r3": "b"})

    def test_only_offers_whose_stock_covers_the_order_count(self) -> None:
        self.assertEqual(purchase_plans.cheapest_by_distributor([quote("a", 1, covers=False), quote("a", 3), quote("a", 2), quote("b", 1, covers=False)]), {"a": quote("a", 2)})
        self.assertIsNone(purchase_plans.work_out({}, {}))

    def test_past_the_limit_the_distributors_with_the_most_parts_are_tried(self) -> None:
        names = [f"d{index:02}" for index in range(purchase_plans.MAX_DISTRIBUTORS + 1)]
        plans = purchase_plans.work_out(offers(r1={name: 1 for name in names}, r2={name: 1 for name in names[1:]}), {})
        self.assertEqual(plans.left_out, ["d00"])

    def test_the_cheapest_is_the_one_a_full_search_finds(self) -> None:
        pick, missed = random.Random(5), 0
        for case in range(120):
            names = ["a", "b", "c"]
            given = {
                f"r{part}": {name: quote(name, Decimal(pick.randint(20, 1500)) / 100) for name in names if pick.random() < 0.7} or {"a": quote("a", 1)}
                for part in range(pick.randint(2, 6))
            }
            # Every other case has free delivery limits, where moving a part can pay and a rare combination is missed.
            delivery = {name: Delivery(Decimal(pick.randint(2, 12)), Decimal(pick.randint(5, 40)) if case % 2 else None) for name in names}
            plans = purchase_plans.work_out(given, delivery)
            found, best = total(plans.cheapest or plans.current, delivery), every_way(given, delivery)
            if plans.fewer_deliveries:
                self.assertLess(total(plans.fewer_deliveries, delivery), total(plans.current, delivery))
                self.assertLess(len(plans.fewer_deliveries.goods()), len(plans.cheapest.goods()))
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
        cls.connectors = connectors = ConnectorService(cls.store, keyring_factory=lambda: ring, allow_dev=lambda: True)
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

    def delivery(self, connector: str, cost: str | None, free_from: str | None = None, currency: str = "EUR") -> None:
        self.connectors.update(connector, actor="seed@example.com", delivery_cost=cost, delivery_free_from=free_from, currency=currency)
        self.addCleanup(self.connectors.update, connector, actor="seed@example.com", delivery_cost=None, delivery_free_from=None)

    def track(self, project: str, **choice) -> None:
        from app.services.supply import tracking

        with self.store.connection() as conn:
            tracking.track_project(conn, project, [""], "seed@example.com", **choice)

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
        self.delivery(self.first, "10", "30")
        self.delivery(self.second, "3")
        found = self.plans("plan_a").json
        now, cheapest = found["current"], found["cheapest"]
        # Now: 9.00 at the second and 12 pieces of the other for 18.00, with both deliveries. The first alone costs 1.00 more and saves 3.00.
        self.assertEqual((now["goods"], now["delivery"], now["total"]), ("27.00", "13.00", "40.00"))
        self.assertEqual((cheapest["goods"], cheapest["delivery"], cheapest["total"]), ("28.00", "10.00", "38.00"))
        (only,) = cheapest["distributors"]
        self.assertEqual((only["connector_name"], only["parts"], only["to_free_delivery"]), ("First", 2, "2.00"))
        self.assertEqual((cheapest["extra_pieces"], cheapest["extra_cost"]), (2, "3.00"), "12 are bought for the price break, 10 are needed")
        self.assertEqual({row["mpn"]: row["reason"] for row in found["not_bought"]}, {"PLAN-3": "no_stock", "PLAN-4": "no_price", "PLAN-9": "not_tracked"})
        self.assertEqual((found["without_rate"], found["fewer_deliveries"], found["build_quantity"], found["spares"]), (["XYZ"], None, 10, "0"))
        self.assertEqual(self.plans("plan_a", "build_quantity=10&spares=auto:2:10").json["current"]["lines"][0]["need"], 11)

        self.delivery(self.second, None)
        self.assertEqual({row["delivery"] for row in self.plans("plan_a").json["current"]["distributors"]}, {"10.00", None}, "no cost is set, so it is not known")

    def test_a_projects_distributors_and_a_parts_preferred_one_hold_in_every_plan(self) -> None:
        from app.services.supply import parts, preferences, project_supply

        self.offer("OWN-1", self.first, [[1, "1.00"]], stock=30)
        self.offer("OWN-1", self.second, [[1, "0.10"]], stock=70)
        self.bom("plan_own", "OWN-1")
        self.track("plan_own", connector_ids=[self.first])
        found = self.plans("plan_own").json
        self.assertEqual([row["connector_name"] for row in found["current"]["distributors"]], ["First"], "the project does not buy from the second")
        with self.store.connection() as conn:
            page = project_supply.overview(conn, "plan_own", build_quantity=10)
        self.assertEqual((page["parts"][0]["stock"], page["rollup"]["can_build"], page["parts"][0]["unit_price"]), (30, 30, "1"), "nor counts its stock")

        self.track("plan_own")
        self.assertEqual([row["connector_name"] for row in self.plans("plan_own").json["current"]["distributors"]], ["Second"])
        with self.store.connection() as conn:
            preferences.set_preferred(conn, parts.find_part(conn, "Acme", "OWN-1").id, self.first, "seed@example.com")
        self.delivery(self.first, "50")
        found = self.plans("plan_own").json
        self.assertEqual(([row["connector_name"] for row in found["current"]["distributors"]], found["cheapest"]), (["First"], None))
        self.assertEqual([row["connector_name"] for row in self.plans("plan_own", "build_quantity=40").json["current"]["distributors"]], ["Second"], "it has 30")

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
        self.delivery(self.first, "10")
        files = self.plan_files("plan_files", "current", "build_quantity=5")
        self.assertEqual(sorted(files), ["by-distributor/First.csv", "by-distributor/No distributor.csv", "by-distributor/Second.csv", "plan.csv"])
        rows = [dict(zip(files["plan.csv"][0], row)) for row in files["plan.csv"][1:4]]
        self.assertEqual(
            [(row["Part number"], row["For the build"], row["To buy"], row["Distributor"], row["Cost for the build"]) for row in rows],
            [("FILE-1", "10", "12", "First", "9.6"), ("FILE-2", "10", "10", "Second", "20"), ("FILE-9", "5", "", "", "")])
        ends = {row[0]: row[-1] for row in files["plan.csv"][5:]}
        self.assertEqual((ends["Parts"], ends["Delivery, First"], ends["Delivery, Second"], ends["Total"]), ("29.60", "10.00", "not set", "39.60"))
        self.assertEqual(files["by-distributor/First.csv"][3][-1], "9.6")

        self.assertEqual((self.plan_files("plan_files", "cheapest"), self.plan_files("plan_files", "lowest_total"), self.plan_files("plan_none", "current")), ({}, {}, {}))

    def test_a_project_without_a_bom_and_a_viewer_get_no_plans(self) -> None:
        self.assertEqual(self.plans("plan_none").status, 404)
        self.assertEqual(self.plans("plan_none", query="spares=lots").status, 422)
        self.assertEqual(self.plans("plan_none", role="viewer").status, 403)

    def test_a_distributors_delivery_is_in_its_own_currency(self) -> None:
        from app.services.supply import fx
        from app.services.supply.connectors import ConnectorError

        self.offer("FX-1", self.first, [[1, "1.00"]])
        self.bom("plan_fx", "FX-1")
        self.delivery(self.first, "7.50", "50", currency="USD")
        self.addCleanup(self.connectors.update, self.first, actor="seed@example.com", currency="EUR")
        kept = self.connectors.get(self.first)
        self.assertEqual((kept["delivery_cost"], kept["delivery_free_from"]), ("7.5", "50"))
        self.assertIsNone(self.plans("plan_fx").json["current"]["distributors"][0]["delivery"], "no rate for it")
        with self.store.connection() as conn:
            fx.enter_manually(conn, NOW.date(), {"USD": "1.25"}, "seed@example.com")
        self.assertEqual(self.plans("plan_fx").json["current"]["delivery"], "6.00")
        for wrong in ("-1", "x", "NaN", 7, "100001"):
            with self.subTest(wrong), self.assertRaises(ConnectorError):
                self.connectors.update(self.first, actor="seed@example.com", delivery_cost=wrong)

    def test_the_workspaces_spares_move_to_the_projects_that_had_none(self) -> None:
        from app.services.supply.schema import add_delivery_and_project_spares

        for project in ("spares_a", "spares_b", "spares_c"):
            self.bom(project, "FX-1")
            self.track(project)
        with self.store.connection() as conn:
            conn.execute("UPDATE supply_tracked_projects SET spares = '5' WHERE project_id = 'spares_b'")
            conn.execute("UPDATE supply_tracked_projects SET spares = 'auto' WHERE project_id = 'spares_c'")
            setting = {"spares_mode": "flat", "spares_percent": 10, "spares_small_passives": 3, "spares_others": 1}
            conn.execute("INSERT INTO supply_settings (key, value, updated_by) VALUES ('spares', %s::jsonb, 'x')", (json.dumps(setting),))
            for _run in range(2):
                add_delivery_and_project_spares(conn)
            kept = {row["project_id"]: row["spares"] for row in conn.execute("SELECT project_id, spares FROM supply_tracked_projects WHERE project_id LIKE 'spares%%'").fetchall()}
        self.assertEqual(kept, {"spares_a": "10", "spares_b": "5", "spares_c": "auto:3:1"})


if __name__ == "__main__":
    unittest.main()
