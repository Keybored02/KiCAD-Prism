"""The open issues of a repository kept for Review (CONTRACTS D10)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.api.project_trackers import RepositoryIssues, UpdateProjectTrackerRequest  # noqa: E402
from app.services.trackers import repository_issues  # noqa: E402
from app.services.trackers.composition import get_tracker_runtime  # noqa: E402
from app.services.trackers.connector_service import ConnectorService  # noqa: E402
from app.services.trackers.contracts import Destination, RemoteAssignee  # noqa: E402
from app.services.trackers.inbox_store import InboxStore  # noqa: E402
from app.services.trackers.publication_policy import PublicationPolicyService  # noqa: E402
from app.services.trackers.scheduler import schedule_due_tracker_jobs  # noqa: E402
from app.services.trackers.store import TrackerStore  # noqa: E402
from support.postgres import requires_scratch_postgres, tracker_schema  # noqa: E402
from tracker_fault_harness import (  # noqa: E402
    CONNECTOR,
    CONTAINER,
    PROJECT_ID,
    PT_ID,
    REPO,
    FakeJobs,
    StatefulFakeForge,
    install_fake_provider,
    seed_comment_row,
    seed_destination,
)


class OptionTests(unittest.TestCase):
    def test_the_label_is_kept_only_for_the_mode_that_uses_it(self) -> None:
        self.assertEqual(repository_issues.normalize_option({"mode": "all", "label": "x"}), ("all", ""))
        self.assertEqual(repository_issues.normalize_option({"mode": "label", "label": " board:a "}), ("label", "board:a"))

    def test_the_label_is_required_for_the_mode_that_uses_it(self) -> None:
        with self.assertRaises(ValueError):
            repository_issues.normalize_option({"mode": "label", "label": " "})
        with self.assertRaises(ValueError):
            repository_issues.normalize_option({"mode": "some"})

    def test_a_request_may_leave_the_option_out(self) -> None:
        body = UpdateProjectTrackerRequest.model_validate({
            "connectorId": "cn_gh1",
            "destination": {"containerKind": "repo", "containerPath": REPO, "remoteContainerId": CONTAINER},
        })
        self.assertIsNone(body.reviewIssues)


@requires_scratch_postgres("tracker persistence tests")
class RepositoryIssuesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.scratch = tracker_schema(self, "repoissues")
        self.conn = self.scratch.conn
        self.forge = StatefulFakeForge()
        seed_destination(TrackerStore(self.conn), self.conn)
        self.conn.commit()
        self.enterContext(install_fake_provider(self.forge, self.scratch.connection))
        connectors = ConnectorService(
            connect=self.scratch.connection,
            container_observer=lambda _connector, **found: {
                "visibility": "private",
                "containerPath": found["container_path"],
                "remoteContainerId": found["remote_container_id"],
            },
            workspace_schema=self.scratch.name,
        )
        self.enterContext(patch.object(connectors, "require_issue_capable"))
        self.policy = PublicationPolicyService(
            connect=self.scratch.connection, connector_service=connectors, workspace_schema=self.scratch.name,
        )

    def _issue(self, number: int, **fields):
        return self.forge.seed_issue(external_id=str(9000 + number), number=number, title=f"Issue {number}", **fields)

    def _save(self, review=None, *, project: str = PROJECT_ID, path: str = REPO, container: str = CONTAINER) -> dict:
        return self.policy.update_settings(
            project,
            actor_user_id="u_admin",
            connector_id=CONNECTOR,
            destination={"containerKind": "repo", "containerPath": path, "remoteContainerId": container},
            review_issues=review,
        )

    def _poll(self):
        result = get_tracker_runtime().run_poll(self.conn, connector_id=CONNECTOR, remote_container_id=CONTAINER)
        self.conn.commit()
        return result

    def _rows(self, table: str) -> list[dict]:
        self.conn.rollback()
        rows = self.conn.execute(f"SELECT * FROM {table}").fetchall()
        self.conn.rollback()  # NOW() is the start of the transaction
        return rows

    def _kept(self) -> list[int]:
        return sorted(row["number"] for row in self._rows("repository_issues"))

    def _scans(self) -> int:
        return sum(entry["action"] == "open_issue_page" for entry in self.forge.traces)

    def _hint(self, delivery: str, number: int) -> None:
        InboxStore(self.conn).enqueue(connector_id=CONNECTOR, delivery_id=delivery, hints=[
            {"objectKind": "issue", "remoteContainerId": CONTAINER, "externalId": str(9000 + number)},
        ])
        self.conn.commit()

    def test_nothing_is_read_or_kept_until_a_project_asks(self) -> None:
        self._issue(1)
        self.assertEqual(self._save()["reviewIssues"], {"mode": "off", "label": None})
        self._poll()
        get_tracker_runtime().run_sweep(self.conn, connector_id=CONNECTOR, remote_container_id=CONTAINER)
        self.conn.commit()
        self.assertEqual(self._scans(), 0)
        self.assertEqual(self._rows("repository_issue_lists"), [])

    def test_turning_it_on_keeps_the_open_issues(self) -> None:
        issue = self._issue(1, labels=["bug"])
        self.forge._store_issue(issue.model_copy(update={
            "assignees": [RemoteAssignee(id="5", login="ana")], "createdAt": "2026-09-19T08:00:00Z",
        }))
        self._issue(2, state="closed")
        self.assertEqual(self._save({"mode": "all"})["reviewIssues"], {"mode": "all", "label": None})
        self._poll()
        (row,) = self._rows("repository_issues")
        self.assertEqual((row["number"], row["title"], row["labels"], row["assignees"]), (1, "Issue 1", ["bug"], ["ana"]))
        self.assertEqual(row["url"], issue.url)
        self.assertEqual(row["created_at"].isoformat()[:10], "2026-09-19")
        (listed,) = self._rows("repository_issue_lists")
        self.assertIsNotNone(listed["read_at"])
        self.assertIsNone(listed["read_after"])
        # Nothing changed on the host: the list is not read again.
        self._poll()
        self.assertEqual(self._scans(), 1)

    def test_the_scheduler_reads_a_new_list_without_waiting_for_the_next_poll(self) -> None:
        def polls() -> int:
            jobs = FakeJobs()
            schedule_due_tracker_jobs(
                job_service=jobs, connect=self.scratch.connection, comments_schema=self.scratch.name,
                workspace_schema=self.scratch.name, force=True,
            )
            return sum(job["kind"] == "tracker_poll" for job in jobs.rows)

        polls()
        self.conn.execute("UPDATE sync_checkpoints SET next_run_at = NOW() + INTERVAL '1 hour'")
        self.conn.commit()
        self.assertEqual(polls(), 0)
        self._save({"mode": "all"})
        self.assertEqual(polls(), 1)
        self._poll()
        self.conn.execute("UPDATE sync_checkpoints SET next_run_at = NOW() + INTERVAL '1 hour'")
        self.conn.commit()
        self.assertEqual(polls(), 0)

    def test_a_change_on_the_host_reads_the_list_again(self) -> None:
        issue = self._issue(1)
        self._save({"mode": "all"})
        self._poll()
        self.forge._store_issue(issue.model_copy(update={"state": "closed"}))
        self._issue(2)
        self._hint("d1", 1)
        get_tracker_runtime().apply_pending_hints(self.conn, connector_id=CONNECTOR, remote_container_id=CONTAINER)
        self.conn.commit()
        self._poll()
        self.assertEqual(self._kept(), [2])

    def test_a_sweep_drops_an_issue_that_left_without_a_word(self) -> None:
        self.forge_issue = self._issue(1)
        self._issue(2)
        self._save({"mode": "all"})
        self._poll()
        self.forge._forget_issue(self.forge_issue)
        get_tracker_runtime().run_sweep(self.conn, connector_id=CONNECTOR, remote_container_id=CONTAINER)
        self.conn.commit()
        self.assertEqual(self._kept(), [2])

    def test_only_issues_with_the_label_are_kept(self) -> None:
        self._issue(1, labels=["Board:Power"])
        self._issue(2, labels=["firmware"])
        self._save({"mode": "label", "label": "board:power"})
        self._poll()
        self.assertEqual(self._kept(), [1])
        # Another board of the same repository adds its own to the shared list.
        self._save({"mode": "label", "label": "firmware"}, project="prj_b")
        self._poll()
        self.assertEqual(self._kept(), [1, 2])

    def test_turning_it_off_removes_the_issues(self) -> None:
        self._issue(1)
        self._save({"mode": "all"})
        self._save({"mode": "all"}, project="prj_b")
        self._poll()
        self._save({"mode": "off"}, project="prj_b")
        self.assertEqual(self._kept(), [1])
        self._save({"mode": "off"})
        self.assertEqual(self._rows("repository_issue_lists"), [])
        self.assertEqual(self._kept(), [])

    def test_the_option_stays_on_other_changes_and_goes_with_the_repository(self) -> None:
        self._save({"mode": "all"})
        self.assertEqual(self._save()["reviewIssues"]["mode"], "all")
        self.assertEqual(self._save(path="acme/other", container="111")["reviewIssues"]["mode"], "off")
        self.assertEqual(self._rows("repository_issue_lists"), [])

    def test_a_repository_without_its_id_is_not_listed_yet(self) -> None:
        self._save({"mode": "all"}, path="acme/other", container="pending:acme/other")
        self.assertEqual(self._rows("repository_issue_lists"), [])

    def test_a_failed_read_keeps_the_last_list_and_waits(self) -> None:
        self._issue(1)
        self._save({"mode": "all"})
        self._poll()
        self._issue(2)
        self._hint("d1", 2)
        self.forge.auth_lost = True
        repository_issues.note_pending_changes(self.conn, connector_id=CONNECTOR, container_id=CONTAINER)
        dest = Destination(connectorId=CONNECTOR, containerKind="repo", containerPath=REPO, remoteContainerId=CONTAINER, generation=2)
        self.assertIsNone(repository_issues.refresh_list(self.conn, dest, self.forge))
        self.conn.commit()
        self.assertEqual(self._kept(), [1])
        (listed,) = self._rows("repository_issue_lists")
        self.assertEqual(listed["last_error"]["class"], "auth_lost")
        scans = self._scans()
        self.assertIsNone(repository_issues.refresh_list(self.conn, dest, self.forge))
        self.assertEqual(self._scans(), scans)

    def _listed(self, project: str = PROJECT_ID) -> dict:
        return self.policy.repository_issues(project, comments_schema=self.scratch.name)

    def test_a_project_lists_its_issues_but_not_those_of_its_threads(self) -> None:
        self._issue(1)
        linked = self._issue(2)
        self.assertEqual((self._listed()["mode"], self._listed()["issues"]), ("off", []))
        self._save({"mode": "all"})
        self._save({"mode": "all"}, project="prj_b")
        self.assertIsNone(self._listed()["readAt"])
        self._poll()
        seed_comment_row(self.conn, comment_id="c_1")
        TrackerStore(self.conn).insert_thread(
            thread_id="tt_1", comment_id="c_1", project_tracker_id=PT_ID, destination_generation=2,
            connector_id=CONNECTOR, remote_container_id=CONTAINER, external_id=linked.externalId, link_state="linked",
        )
        self.conn.commit()
        listed = self._listed()
        self.assertEqual((listed["mode"], listed["provider"], listed["error"]), ("all", "github", None))
        self.assertEqual([issue["number"] for issue in listed["issues"]], [1])
        self.assertIsNotNone(RepositoryIssues.model_validate(listed).readAt)
        # For the other project it is an issue like the rest.
        self.assertEqual(len(self._listed("prj_b")["issues"]), 2)

    def test_a_project_lists_only_the_issues_with_its_label(self) -> None:
        self._issue(1, labels=["Board:Power"])
        self._issue(2, labels=["firmware"])
        self._save({"mode": "label", "label": "board:power"})
        self._save({"mode": "all"}, project="prj_b")
        self._poll()
        self.assertEqual([issue["number"] for issue in self._listed()["issues"]], [1])

    def test_a_long_list_is_cut_and_says_so(self) -> None:
        for number in range(1, 5):
            self._issue(number)
        self._save({"mode": "all"})
        with patch.object(repository_issues, "MAX_ISSUES", 3):
            self._poll()
        self.assertEqual(len(self._kept()), 3)
        (listed,) = self._rows("repository_issue_lists")
        self.assertTrue(listed["truncated"])


if __name__ == "__main__":
    unittest.main()
