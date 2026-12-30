"""What Prism may delete to free space, and what it must never touch: published, signed off and latest builds."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.errors import Conflict, NotFound  # noqa: E402
from app.core.security import AuthenticatedUser  # noqa: E402
from app.services import derived_assets, job_artifact_records, server_storage  # noqa: E402
from app.services import release_studio_service as releases  # noqa: E402
from app.services.plugins import store as plugins  # noqa: E402
from app.services.release_studio_publish_service import ReleasePublisher  # noqa: E402
from app.services.workspace_schema_migrations import WORKSPACE_LEDGER  # noqa: E402
from support.postgres import requires_scratch_postgres, scratch_schema, seed_job, seed_project, seed_repository  # noqa: E402
from supply_api_helpers import request  # noqa: E402

ADMIN = AuthenticatedUser(email="ada@example.org", name="Ada", role="admin", auth_type="session", scopes=["*"])
NOTHING = {"count": 0, "bytes": 0}


@requires_scratch_postgres("the storage tests")
class StorageCase(unittest.TestCase):
    def setUp(self) -> None:
        scratch = scratch_schema(self, "storage", ledgers=(WORKSPACE_LEDGER,))
        self.db, self.conn = scratch.connection, scratch.conn
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(mock.patch.object(derived_assets, "derived_root", lambda: self.root / "derived"))
        self.enterContext(mock.patch.object(plugins, "folder", lambda: self.root / "plugins"))
        for module in (server_storage, releases, plugins):
            self.enterContext(mock.patch.object(module, "connect", self.db))
        seed_repository(self.conn, "r")
        for project in ("one", "two"):
            seed_project(self.conn, project, "r")
        self.conn.commit()

    def run_sql(self, sql: str, *values: object) -> list[dict]:
        with self.db() as conn:
            found = conn.execute(sql, values)
            return found.fetchall() if found.description else []

    def build(self, name: str, days: int, *, status: str = "succeeded", project: str = "one", files: str = "", **document: object) -> str:
        """A build that ended ``days`` ago, with a dossier and evidence of 100 bytes each. ``files`` shares another's."""

        files = files or name
        for kind in ("dossier", "evidence"):
            self.run_sql(
                """
                INSERT INTO ws_artifacts (id, kind, artifact_key, digest, object_path, size_bytes, last_accessed_at)
                VALUES (%s, %s, %s, %s, %s, 100, now() - make_interval(days => %s)) ON CONFLICT DO NOTHING
                """,
                f"{files}-{kind}", kind, files, f"{files}-{kind}", f"/objects/{files}-{kind}", days,
            )
            self.run_sql(
                "INSERT INTO ws_artifact_release_pins VALUES (%s, 'build', %s) ON CONFLICT DO NOTHING", f"{files}-{kind}", name
            )
        self.run_sql(
            """
            INSERT INTO ws_release_candidates (id, project_id, repository_id, config_key, commit_sha, variant, technical_config_digest,
                   input_closure_digest, toolchain_digest, generator_build, build_key, status, configuration_snapshot_captured,
                   configuration_document)
            VALUES (%s, %s, 'r', 'release', 'c', '', 't', 'i', 't', 'g', %s, 'built', TRUE, %s)
            """,
            f"c-{name}", project, name, json.dumps({"workflows": {"chosen": [document]}} if document else {}),
        )
        self.run_sql(
            """
            INSERT INTO ws_release_builds (id, candidate_id, attempt, status, dossier_digest, dossier_artifact_id, evidence_artifact_id,
                   completed_at, created_at)
            VALUES (%s, %s, 1, %s, 'd', %s, %s, now() - make_interval(days => %s), now() - make_interval(days => %s))
            """,
            name, f"c-{name}", status, f"{files}-dossier", f"{files}-evidence", days, days,
        )
        return name

    def sign(self, build: str, decision: str, slot: str = "designer") -> None:
        self.run_sql(
            "INSERT INTO ws_release_review_decisions (id, project_id, build_id, slot, actor, decision, dossier_digest)"
            " VALUES (gen_random_uuid()::text, 'one', %s, %s, 'ada', %s, 'd')",
            build, slot, decision,
        )

    def publish(self, build: str) -> None:
        self.run_sql(
            "INSERT INTO ws_release_publish_records (id, project_id, build_id, tag, commit_sha, dossier_digest, published_by)"
            " VALUES (%s, 'one', %s, %s, 'c', 'd', 'ada')",
            build, build, build,
        )

    def without_files(self) -> set[str]:
        return {row["id"] for row in self.run_sql("SELECT id FROM ws_release_builds") if releases.get_build(row["id"])["files_removed_at"]}

    def clean(self, days: int = 30) -> dict[str, int]:
        server_storage.set_delete_after_days(days, by="ada")
        return server_storage.delete_old_files()


class BuildTests(StorageCase):
    def test_nothing_is_deleted_until_an_administrator_says_so(self) -> None:
        self.build("old", 400)
        self.build("latest", 300)
        self.assertEqual(server_storage.delete_old_files(), {})
        self.clean()
        server_storage.set_delete_after_days(None, by="ada")
        self.assertIsNone(server_storage.delete_after_days())
        self.build("older", 500)
        self.assertEqual(server_storage.delete_old_files(), {})
        self.assertEqual(self.without_files(), {"old"})

    def test_published_signed_and_latest_builds_are_never_touched(self) -> None:
        for name in ("published", "signed", "signed by qa", "withdrawn", "rebuilt", "never used", "failed", "recent"):
            self.build(name, 10 if name == "recent" else 100, status="failed" if name == "failed" else "succeeded")
        self.build("running", 100, status="running")
        self.build("other project", 200, project="two")
        self.publish("published")
        self.sign("signed", "approved")
        self.sign("signed by qa", "approved", "qa")
        for decision in ("approved", "withdrawn"):
            self.sign("withdrawn", decision)
        self.build("same files", 1, files="rebuilt")

        gone = {"withdrawn", "never used", "failed"}
        self.assertEqual(server_storage.old(30)["builds"], {"count": 3, "bytes": 600})
        self.assertEqual(self.clean()["release_builds_emptied"], 3)
        self.assertEqual(self.without_files(), gone)
        self.assertEqual(server_storage.old(30)["builds"], NOTHING)
        self.assertEqual(self.clean()["release_builds_emptied"], 0)
        # Down to a day only the recent one is left to delete.
        self.clean(5)
        self.assertEqual(self.without_files(), {*gone, "recent"})

        kept = job_artifact_records.referenced_object_paths(self.conn)
        for name in ("published", "signed", "rebuilt", "other project", "never used"):
            self.assertEqual(f"/objects/{name}-dossier" in kept, name not in gone, name)

    def test_the_latest_of_each_project_stays_also_when_everything_is_old(self) -> None:
        self.build("first", 300)
        self.build("second", 200)
        self.build("then it failed", 100, status="failed")
        self.build("elsewhere", 400, project="two")
        self.clean(1)
        self.assertEqual(self.without_files(), {"first", "then it failed"})

    def test_the_build_stays_in_the_history_and_says_so(self) -> None:
        self.build("old", 100)
        self.build("latest", 90)
        member = derived_assets.release_member_path("one", "old", "a" * 64)
        member.parent.mkdir(parents=True)
        member.write_bytes(b"cached")
        self.clean()
        self.assertFalse(member.exists())
        self.assertEqual({one["id"]: bool(one["files_removed_at"]) for one in releases.list_builds("c-old")}, {"old": True})
        self.assertTrue(releases.latest_build("c-old")["files_removed_at"])
        [event] = self.run_sql("SELECT * FROM ws_release_audit_events WHERE event_type = 'build.files_removed'")
        self.assertEqual((event["subject_id"], event["details"]), ("old", {"after_days": 30}))

        publisher = ReleasePublisher(configuration=lambda _project, _candidate: {"vendors": ["jlcpcb"], "revision": "v1"})
        with mock.patch.object(publisher, "_live_release", return_value=None):
            detail = publisher.detail("one", {}, "old", ADMIN)
        self.assertEqual(detail["approvals"]["blocked_reason"], releases.FILES_REMOVED)
        self.assertFalse(detail["approvals"]["can_approve_designer"] or detail["approvals"]["can_publish"])
        with self.assertRaises(NotFound) as refused:
            publisher.archives.artifact_bytes("old-dossier")
        self.assertEqual(str(refused.exception), releases.FILES_REMOVED)
        with self.assertRaises(Conflict):
            publisher.decide("one", "old", slot="designer", decision="approved", note="", actor=ADMIN)

    def test_building_it_again_brings_the_files_back(self) -> None:
        self.build("old", 100)
        self.build("latest", 90)
        self.clean()
        artifact = {"kind": "dossier", "artifact_key": "old", "digest": "old-dossier", "object_path": "/objects/new"}
        with self.db() as conn:
            seed_job(conn, "j", "k", "running")
            self.assertEqual(job_artifact_records.register_artifacts(conn, [artifact], job_id="j", fence=1), ["old-dossier"])
            self.assertIn("/objects/new", job_artifact_records.referenced_object_paths(conn))


class UnusedTests(StorageCase):
    def file(self, path: Path, days: int) -> Path:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x" * 10)
        os.utime(path, (time.time() - days * 86400,) * 2)
        return path

    def plugin(self, name: str, *versions: tuple[str, int], removed: int | None = None, source: dict | None = None) -> None:
        """``versions`` are digests and the days since they were installed. The last one is in use."""

        self.run_sql(
            "INSERT INTO ws_plugins (id, name, source, digest, removed_at) VALUES (%s, %s, %s, %s, now() - make_interval(days => %s))",
            name, name, json.dumps(source or {"kind": "pypi", "package": name}), versions[-1][0], removed,
        )
        for digest, days in versions:
            self.run_sql(
                "INSERT INTO ws_plugin_versions (plugin_id, digest, version, files, commands, about, installed_at)"
                " VALUES (%s, %s, '1', %s, '{}', '{}', now() - make_interval(days => %s))",
                name, digest, json.dumps([{"sha256": f"sha-{digest}"}]), days,
            )
            self.file(plugins.installed_file(name, digest), days)

    def left(self) -> set[str]:
        return {path.stem for path in plugins.kept_files()}

    def test_plugin_versions_that_nothing_uses_go(self) -> None:
        self.plugin("kikit", ("a", 400), ("b", 300), ("c", 200), ("d", 100))
        self.plugin("new", ("e", 20), ("f", 15), ("g", 10))
        self.plugin("removed", ("h", 300), ("i", 200), removed=100)
        self.plugin("just removed", ("j", 300), removed=1)
        self.build("published", 100, plugins=[{"id": "kikit", "digest": "a"}])
        self.publish("published")
        self.build("old", 100, plugins=[{"id": "kikit", "digest": "b"}])
        self.build("latest", 90)

        # The files of the old build go first, then the version that only it used.
        self.assertEqual(server_storage.old(30)["plugins"], {"count": 2, "bytes": 20})
        self.assertEqual(self.clean()["plugin_files_deleted"], 3)
        self.assertEqual(self.left(), {"a", "c", "d", "e", "f", "g", "j"})
        self.assertEqual([(one["digest"], one["ready"]) for one in plugins.versions("kikit")], [("d", True), ("c", True), ("b", False), ("a", True)])

    def test_an_uploaded_file_stays_with_its_version(self) -> None:
        self.plugin("mine", ("a", 300), ("b", 200), ("c", 100), source={"kind": "upload", "sha256": "sha-c", "file": "mine.zip"})
        for one in ("sha-a", "sha-b", "sha-c", "never installed"):
            self.file(plugins.upload_file(one), 100)
        self.file(plugins.upload_file("just uploaded"), 0)
        self.clean()
        self.assertEqual(self.left(), {"b", "c", "sha-b", "sha-c", "just uploaded"})

    def test_files_of_workflows_go_when_the_workflow_is_removed(self) -> None:
        for name, removed in (("in use", None), ("removed", 100), ("just removed", 1), ("in a build", 100)):
            self.run_sql(
                "INSERT INTO ws_workflows (id, project_id, name, version, removed_at) VALUES (%s, 'one', %s, 1, now() - make_interval(days => %s))",
                name, name, removed,
            )
            definition = {"files": [{"name": "a.json", "sha256": name}]}
            self.run_sql("INSERT INTO ws_workflow_versions (workflow_id, version, definition) VALUES (%s, 1, %s)", name, json.dumps(definition))
            self.run_sql("INSERT INTO ws_workflow_files VALUES (%s, %s, now() - interval '200 days')", name, b"1234")
        self.build("latest", 100, definition={"files": [{"name": "a.json", "sha256": "in a build"}]})
        self.assertEqual(server_storage.old(30)["files"], {"count": 1, "bytes": 4})
        self.assertEqual(self.clean()["workflow_files_deleted"], 1)
        self.assertEqual({row["sha256"] for row in self.run_sql("SELECT sha256 FROM ws_workflow_files")}, {"in use", "just removed", "in a build"})

    def test_an_administrator_sees_how_much_first(self) -> None:
        import app.main as main

        def call(method: str, path: str = "", user=ADMIN, **options):
            return request(main.app, method, f"/api/settings/storage{path}", user=user, **options)

        self.plugin("kikit", ("a", 400), ("b", 300), ("c", 200))
        self.build("old", 100)
        self.build("latest", 90)
        self.build("same files", 80, files="latest")
        self.assertEqual(
            call("GET").json,
            {
                "used": {"builds": {"count": 3, "bytes": 400}, "runs": NOTHING, "plugins": {"count": 3, "bytes": 30}, "files": NOTHING},
                "delete_after_days": None,
            },
        )
        self.assertEqual(
            call("GET", "/old", query="days=30").json,
            {"builds": {"count": 1, "bytes": 200}, "plugins": {"count": 1, "bytes": 10}, "files": NOTHING},
        )
        self.assertEqual(call("PUT", body={"delete_after_days": 60}).json["delete_after_days"], 60)
        self.assertEqual(server_storage.delete_after_days(), 60)
        self.assertEqual(call("PUT", body={"delete_after_days": 0}).status, 422)
        self.assertEqual(call("PUT", body={}).status, 422)
        designer = SimpleNamespace(**{**vars(ADMIN), "role": "designer"})
        for method, path in (("GET", ""), ("GET", "/old"), ("PUT", "")):
            self.assertEqual(call(method, path, user=designer, query="days=1", body={"delete_after_days": 1}).status, 403)


if __name__ == "__main__":
    unittest.main()
