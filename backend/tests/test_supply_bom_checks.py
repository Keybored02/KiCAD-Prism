"""Saved checks of BOM files: what is kept, checking again, what changed, and which figures may stay.

Needs ``PRISM_DATABASE_URL``. Requests go through the real router into a disposable schema.
"""

from __future__ import annotations

import csv
import io
import json
import os
import sys
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from supply_api_helpers import request as _request  # noqa: E402

POSTGRES_URL = os.environ.get("PRISM_DATABASE_URL", "").strip()
SEED = "seed@example.com"
NOW = datetime(2026, 3, 1, 12, 0, tzinfo=timezone.utc)
BASE = "/api/supply/bom/checks"


@unittest.skipUnless(POSTGRES_URL, "PRISM_DATABASE_URL is required for supply API tests")
class SavedBomCheckTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        from fastapi import FastAPI

        from app.api import supply_bom_checks, supply_connectors
        from app.core.errors import install_error_handlers
        from app.core.security import AuthenticatedUser
        from app.services.supply import bom_checks, oneoff, parts
        from app.services.supply.store import SupplyStore

        cls.checks, cls.oneoff, cls.parts = bom_checks, oneoff, parts
        cls.users = {
            role: AuthenticatedUser(email=f"{role}@example.com", name=role.title(), role=role) for role in ("viewer", "qa", "designer", "admin")
        }
        cls.store = type("TestSupplyStore", (SupplyStore,), {"schema": f"supply_bomcheck_test_{uuid.uuid4().hex[:8]}"})()
        cls.store.initialize()
        cls.app = FastAPI()
        install_error_handlers(cls.app)
        cls.app.include_router(supply_bom_checks.router)
        cls.patcher = mock.patch.object(supply_connectors, "service", mock.Mock(store=cls.store))
        cls.patcher.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.patcher.stop()
        from support.postgres import APPLICATION_URL, drop_schema

        drop_schema(cls.store.schema, url=APPLICATION_URL)

    def setUp(self) -> None:
        self.at(NOW)
        with self.store.connection() as conn:
            for table in ("supply_bom_checks", "supply_read_requests", "supply_listings", "supply_parts", "supply_manufacturer_aliases",
                          "supply_manufacturers", "supply_connectors", "supply_audit_events"):
                conn.execute(f"DELETE FROM {table}")
            conn.execute("INSERT INTO supply_connectors (id, provider, display_name, enabled) VALUES ('open', 'csv', 'Our quotes', TRUE), ('strict', 'mouser', 'Mouser', TRUE)")

    # --- helpers ----------------------------------------------------------

    def at(self, moment: datetime) -> None:
        """Move the service's clock, and the one parts are assessed at."""

        for target in ("app.services.supply.clock.now", "app.services.supply.parts_view._now"):
            patcher = mock.patch(target, return_value=moment)
            patcher.start()
            self.addCleanup(patcher.stop)

    def call(self, method: str, path: str = "", body=None, *, role: str = "designer", status: int = 200, query: str = ""):
        response = _request(self.app, method, BASE + path, user=self.users[role], body=body, query=query)
        self.assertEqual(response.status, status, response.text)
        return response.json

    def part(self, mpn: str, maker: str = "Acme") -> str:
        with self.store.connection() as conn:
            return self.parts.ensure_part(conn, maker, mpn, SEED).id

    def offer(self, part_id: str, *, stock: int = 100, price: str = "0.50", connector: str = "open", at: datetime = NOW, lifecycle: str = "active", lead: int | None = None) -> None:
        sku = f"{connector}-{part_id}"
        with self.store.connection() as conn:
            conn.execute(
                "INSERT INTO supply_listings (id, connector_id, sku, part_id, raw_mpn, raw_manufacturer, match_state) VALUES (%s, %s, %s, %s, 'x', 'x', 'exact') "
                "ON CONFLICT DO NOTHING", (sku, connector, sku, part_id))
            conn.execute("DELETE FROM supply_offers WHERE listing_id = %s", (sku,))
            conn.execute(
                "INSERT INTO supply_offers (listing_id, fetched_at, stock, price_breaks, currency, lifecycle, lead_time_days) VALUES (%s, %s, %s, %s::jsonb, 'EUR', %s, %s)",
                (sku, at, stock, json.dumps([[1, price]]), lifecycle, lead))

    @staticmethod
    def line(mpn: str, quantity: int = 1, maker: str = "Acme", **more) -> dict:
        return {"key": f"{maker}|{mpn}".lower(), "manufacturer": maker, "mpn": mpn, "quantity": quantity, "references": ["R1 R2"], **more}

    def save(self, *lines: dict, build: int = 1, name: str = "Quote 12", role: str = "designer") -> dict:
        return self.call("POST", "", {"name": name, "file_name": "quote.csv", "build_quantity": build, "lines": list(lines)}, role=role, status=201)

    def finish(self) -> None:
        """The worker ends every open request, as it does once each distributor answered."""

        with self.store.connection() as conn:
            conn.execute("UPDATE supply_read_request_work SET state = 'done'")
            self.oneoff.settle_unrunnable(conn)

    # --- saving -----------------------------------------------------------

    def test_a_saved_check_opens_a_week_later_with_that_days_figures(self) -> None:
        part_id = self.part("R-1")
        self.offer(part_id, stock=100, price="0.50")
        made = self.save(self.line("R-1", 2), build=10)
        self.assertTrue(made["reading"]["settled"])
        self.at(NOW + timedelta(days=7))
        self.offer(part_id, stock=3, price="0.90", at=NOW + timedelta(days=7))

        found = self.call("GET", f"/{made['id']}", role="qa")
        entry = found["reading"]["lookup"]["lines"]["acme|r-1"]
        self.assertEqual((entry["stock"], entry["buy"]["unit_price"], entry["need"], entry["short"]), (100, "0.5", 20, False))
        self.assertEqual((found["reading"]["checked_at"], found["reading"]["checked_by_name"]), (NOW.isoformat(), "Designer"))
        self.assertEqual(found["lines"][0]["references"], ["R1 R2"])
        self.assertEqual((found["reading"]["changes"], found["reading"]["compared_to"]), ({}, None))

    def test_a_deleted_part_keeps_its_figures_and_loses_its_link(self) -> None:
        part_id = self.part("R-1")
        self.offer(part_id)
        made = self.save(self.line("R-1"))
        self.assertEqual(made["reading"]["lookup"]["lines"]["acme|r-1"]["part_id"], part_id)
        with self.store.connection() as conn:
            conn.execute("DELETE FROM supply_listings")
            conn.execute("DELETE FROM supply_parts")
        entry = self.call("GET", f"/{made['id']}")["reading"]["lookup"]["lines"]["acme|r-1"]
        self.assertEqual((entry["part_id"], entry["stock"]), (None, 100))

    def test_the_list_has_each_checks_totals_the_last_one_first(self) -> None:
        self.offer(self.part("R-1"), stock=1)
        self.save(self.line("R-1", 5), name="Old")
        self.at(NOW + timedelta(hours=1))
        self.save(self.line("R-1"), self.line("R-9"), name="New")
        items = self.call("GET")["items"]
        self.assertEqual([(item["name"], item["line_count"], item["rollup"]["short"], item["rollup"]["unchecked"], item["running"]) for item in items],
                         [("New", 2, 0, 1, False), ("Old", 1, 1, 0, False)])
        self.assertEqual([sum(item["statuses"].values()) for item in items], [2, 1])
        self.assertEqual(items[0]["statuses"]["unknown"], 1)
        self.assertNotIn("created_by", items[0])

    def test_what_cannot_be_saved_is_refused(self) -> None:
        for body, status in (
            ({"name": "  ", "build_quantity": 1, "lines": [self.line("R-1")]}, 400),
            ({"name": "a", "build_quantity": 1, "lines": [self.line("R-1"), self.line("R-1")]}, 400),
            ({"name": "a", "build_quantity": 1, "lines": []}, 422),
            ({"name": "a", "build_quantity": 0, "lines": [self.line("R-1")]}, 422),
        ):
            with self.subTest(body=body):
                self.call("POST", "", body, status=status)
        self.assertEqual(self.call("GET")["items"], [])

    def test_a_damaged_cell_does_not_stop_the_save(self) -> None:
        made = self.save(self.line("R-1", references=["R1\x00 R2"]))
        self.assertEqual(made["lines"][0]["references"], ["R1 R2"])

    # --- checking again ---------------------------------------------------

    def test_again_asks_once_waits_for_the_answer_and_says_what_changed(self) -> None:
        part_id = self.part("R-1")
        self.offer(part_id, stock=100, price="0.50", lead=7)
        made = self.save(self.line("R-1", 10), self.line("R-2"))
        later = NOW + timedelta(days=7)
        self.at(later)

        running = self.call("POST", f"/{made['id']}/again", status=201)
        self.assertEqual((running["reading"]["settled"], running["reading"]["progress"]["total"], running["reading"]["changes"]), (False, 2, {}))
        self.assertTrue(self.call("GET")["items"][0]["running"])
        self.call("POST", f"/{made['id']}/again", status=409)

        self.offer(part_id, stock=4, price="0.75", at=later, lead=70)
        self.finish()
        found = self.call("GET", f"/{made['id']}")
        self.assertEqual((found["reading"]["settled"], len(found["readings"]), found["reading"]["compared_to"]), (True, 2, NOW.isoformat()))
        changes = {change["what"]: (change["before"], change["after"]) for change in found["reading"]["changes"]["acme|r-1"]}
        self.assertEqual((changes["short"], changes["price"], changes["lead_time"]), (("100", "4"), ("0.5", "0.75"), ("7", "70")))
        self.assertNotIn("acme|r-2", found["reading"]["changes"])

        first = self.call("GET", f"/{made['id']}", query=f"reading={made['reading']['id']}")
        self.assertEqual(first["reading"]["lookup"]["lines"]["acme|r-1"]["stock"], 100)

    def test_again_does_not_ask_for_what_was_read_today(self) -> None:
        self.offer(self.part("R-1"))
        made = self.save(self.line("R-1"))
        self.at(NOW + timedelta(hours=2))
        found = self.call("POST", f"/{made['id']}/again", status=201)
        self.assertEqual((found["reading"]["settled"], len(found["readings"])), (True, 2))
        with self.store.connection() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM supply_read_requests").fetchone()["n"], 0)

    def test_a_check_saved_while_its_parts_are_read_takes_the_result(self) -> None:
        with self.store.connection() as conn:
            self.oneoff.request(conn, "bom", [("Acme", "R-1")], "designer@example.com")
        made = self.save(self.line("R-1"))
        self.assertFalse(made["reading"]["settled"])
        self.offer(self.part("R-1"), stock=42)
        self.finish()
        found = self.call("GET", f"/{made['id']}")
        self.assertEqual((found["reading"]["settled"], found["reading"]["lookup"]["lines"]["acme|r-1"]["stock"]), (True, 42))

    def test_a_reading_that_cannot_be_settled_waits_and_never_stops_the_request(self) -> None:
        made = self.save(self.line("R-1"))
        self.at(NOW + timedelta(minutes=5))
        self.call("POST", f"/{made['id']}/again", status=201)
        with mock.patch.object(self.checks, "_answer", side_effect=RuntimeError("no catalog")), self.assertLogs(self.checks.logger, "WARNING"):
            self.finish()
        self.assertEqual(self.call("GET", f"/{made['id']}")["reading"]["progress"]["state"], "done")
        self.finish()
        self.assertTrue(self.call("GET", f"/{made['id']}")["reading"]["settled"])

    def test_only_the_last_readings_are_kept(self) -> None:
        self.offer(self.part("R-1"))
        made = self.save(self.line("R-1"))
        for hour in range(1, self.checks.MAX_READINGS + 3):
            self.at(NOW + timedelta(hours=hour))
            self.call("POST", f"/{made['id']}/again", status=201)
        found = self.call("GET", f"/{made['id']}")
        self.assertEqual(len(found["readings"]), self.checks.MAX_READINGS)
        self.assertNotIn(made["reading"]["id"], [item["id"] for item in found["readings"]])
        self.call("GET", f"/{made['id']}", query=f"reading={made['reading']['id']}", status=404)

    # --- what may be kept -------------------------------------------------

    def test_figures_a_distributor_does_not_let_prism_keep_go_after_a_day(self) -> None:
        strict, free = self.part("R-1"), self.part("R-2")
        self.offer(strict, connector="strict", lifecycle="nrnd")
        self.offer(free)
        made = self.save(self.line("R-1"), self.line("R-2"))
        self.assertEqual(made["reading"]["lookup"]["lines"]["acme|r-1"]["stock"], 100)
        self.at(NOW + timedelta(hours=25))

        def check() -> None:
            answer = self.call("GET", f"/{made['id']}")["reading"]["lookup"]
            gone, kept = answer["lines"]["acme|r-1"], answer["lines"]["acme|r-2"]
            self.assertEqual((gone["not_kept"], gone["stock"], gone["buy"], gone["lifecycle"], gone["short"]), (True, None, None, "nrnd", False))
            self.assertEqual((kept.get("not_kept"), kept["stock"]), (None, 100))
            self.assertEqual(answer["rollup"]["priced"], 2)

        check()
        with self.store.connection() as conn:
            self.assertEqual(self.checks.drop_unkept(conn, NOW + timedelta(hours=25)), 1)
            self.assertEqual(self.checks.drop_unkept(conn, NOW + timedelta(hours=26)), 0)
            stored = conn.execute("SELECT answer FROM supply_bom_check_readings").fetchone()["answer"]
        self.assertIsNone(stored["lines"]["acme|r-1"]["stock"])
        check()

    def test_figures_stay_with_the_distributors_leave_or_while_the_part_is_followed(self) -> None:
        for name, statement in (
            ("leave", "UPDATE supply_connectors SET keep_unused = TRUE WHERE id = 'strict'"),
            ("followed", "INSERT INTO supply_part_tiers (part_id, tier, rate) SELECT id, 1, 'daily' FROM supply_parts"),
        ):
            with self.subTest(name):
                self.setUp()
                self.offer(self.part("R-1"), connector="strict")
                made = self.save(self.line("R-1"))
                with self.store.connection() as conn:
                    conn.execute(statement)
                self.at(NOW + timedelta(days=7))
                self.assertEqual(self.call("GET", f"/{made['id']}")["reading"]["lookup"]["lines"]["acme|r-1"]["stock"], 100)

    def test_a_price_that_was_not_kept_is_not_compared(self) -> None:
        part_id = self.part("R-1")
        self.offer(part_id, connector="strict", price="0.50")
        made = self.save(self.line("R-1"))
        later = NOW + timedelta(days=2)
        self.at(later)
        self.offer(part_id, connector="strict", price="0.80", lifecycle="obsolete", at=later)
        found = self.call("POST", f"/{made['id']}/again", status=201)
        self.assertTrue(found["reading"]["settled"])
        self.assertEqual({change["what"] for change in found["reading"]["changes"]["acme|r-1"]} - {"status"}, {"lifecycle"})

    # --- export -----------------------------------------------------------

    def export(self, check_id: str, query: str, *, role: str = "qa", status: int = 200):
        response = _request(self.app, "GET", f"{BASE}/{check_id}/export", user=self.users[role], query=query)
        self.assertEqual(response.status, status, response.text)
        return response

    def test_a_check_exports_as_csv_with_the_day_each_line_was_read(self) -> None:
        self.offer(self.part("R-1"), stock=5, price="0.50", lead=14)
        made = self.save(self.line("R-1", 10, references=["R1", "=HYPERLINK(1)"]), self.line("=2+2"), name="Offerta\r\ncittà")
        response = self.export(made["id"], "format=csv")
        self.assertIn("Offerta%20citt%C3%A0%202026-03-01.csv", response.headers["content-disposition"])
        table = list(csv.DictReader(io.StringIO(response.text.lstrip("\ufeff"))))
        self.assertEqual({key: table[0][key] for key in ("Reference", "Needed", "Stock", "Unit price", "Currency", "Extended", "Distributor", "Lead time (days)", "Read at (UTC)", "Note")}, {
            "Reference": "R1 =HYPERLINK(1)", "Needed": "10", "Stock": "5", "Unit price": "0.5", "Currency": "EUR", "Extended": "5.0", "Distributor": "Our quotes",
            "Lead time (days)": "14", "Read at (UTC)": "2026-03-01 12:00", "Note": "Short for this build"})
        self.assertEqual((table[1]["Manufacturer Part Number"], table[1]["Read at (UTC)"], table[1]["Note"]), ("'=2+2", "", "Unchecked"))

    def test_a_check_exports_as_a_workbook_with_numbers_and_no_formula(self) -> None:
        from openpyxl import load_workbook

        from app.services.supply import bom_check_export

        self.offer(self.part("R-1"), stock=100, price="0.50")
        made = self.save(self.line("R-1", 10), self.line("=2+2"))
        book = load_workbook(io.BytesIO(bom_check_export.as_xlsx(made)))
        head, first, second = book["Lines"].iter_rows()
        self.assertEqual(tuple(cell.value for cell in head), bom_check_export.COLUMNS)
        by_name = {cell.value: index for index, cell in enumerate(head)}
        self.assertEqual([first[by_name[name]].value for name in ("Stock", "Unit price", "Extended")], [100, 0.5, 5])
        self.assertEqual((second[by_name["Manufacturer Part Number"]].value, second[by_name["Manufacturer Part Number"]].data_type), ("=2+2", "s"))
        about = {row[0].value: row[1].value for row in book["Check"].iter_rows()}
        self.assertEqual((about["Name"], about["Checked at (UTC)"], about["Lines priced"], about["Cost"]), ("Quote 12", "2026-03-01 12:00", 1, 5))

    def test_an_export_holds_no_figure_that_may_not_be_kept(self) -> None:
        self.offer(self.part("R-1"), connector="strict")
        made = self.save(self.line("R-1"))
        self.at(NOW + timedelta(days=2))
        (row,) = csv.DictReader(io.StringIO(self.export(made["id"], "format=csv").text.lstrip("\ufeff")))
        self.assertEqual((row["Stock"], row["Unit price"], row["Note"]), ("", "", "Stock and price not kept"))

    def test_an_export_is_of_a_finished_reading_and_for_who_reads_supply(self) -> None:
        made = self.save(self.line("R-1"))
        self.at(NOW + timedelta(days=2))
        self.call("POST", f"/{made['id']}/again", status=201)
        self.export(made["id"], "format=xlsx", status=409)
        self.export(made["id"], f"format=xlsx&reading={made['reading']['id']}")
        self.export(made["id"], "format=pdf", status=422)
        self.export(made["id"], "format=csv", role="viewer", status=403)

    # --- who may ----------------------------------------------------------

    def test_its_author_or_an_administrator_deletes_a_check(self) -> None:
        made = self.save(self.line("R-1"))
        self.assertTrue(made["can_delete"])
        self.assertFalse(self.call("GET", f"/{made['id']}", role="qa")["can_delete"])
        self.call("DELETE", f"/{made['id']}", role="qa", status=403)
        self.call("DELETE", f"/{made['id']}", role="admin", status=204)
        self.call("GET", f"/{made['id']}", status=404)
        with self.store.connection() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM supply_bom_check_readings").fetchone()["n"], 0)
            actions = [row["action"] for row in conn.execute("SELECT action FROM supply_audit_events ORDER BY action").fetchall()]
        self.assertEqual(actions, ["bom_check.delete", "bom_check.save"])

    def test_who_cannot_read_supply_sees_no_check(self) -> None:
        self.call("GET", "", role="viewer", status=403)
        self.call("POST", "", {"name": "a", "build_quantity": 1, "lines": [self.line("R-1")]}, role="viewer", status=403)


if __name__ == "__main__":
    unittest.main()
