"""A project's Git tags name the Release Studio build they were published from."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.api import projects as projects_api
from app.core.security import AuthenticatedUser, require_viewer
from app.services import forge_publish_service, git_service, release_tag_builds
from app.services.forge_publish_service import ForgePublishError, GitHubForge, GitLabForge
from app.services.workspace_schema_migrations import WORKSPACE_LEDGER
from release_publish_fakes import GITHUB_TARGET, FakeForge
from support.postgres import requires_scratch_postgres, scratch_schema, seed_project, seed_repository

VIEWER = AuthenticatedUser(email="viewer@example.com", name="Viewer", role="viewer")
PUBLISHED = datetime(2026, 5, 4, 10, 0, tzinfo=timezone.utc)
SHA = "a" * 40


@requires_scratch_postgres("the builds behind Git tags")
class ReleaseTagBuildTests(unittest.TestCase):
    def setUp(self) -> None:
        self.scratch = scratch_schema(self, "release_tags", ledgers=(WORKSPACE_LEDGER,))
        self.conn = self.scratch.conn
        seed_repository(self.conn, "repo")
        for project in ("board", "sibling"):
            seed_project(self.conn, project, "repo")
        self.enterContext(patch.object(release_tag_builds, "connect", self.scratch.connection))
        self.forge = FakeForge()
        self.enterContext(patch.object(forge_publish_service, "forge_for", self.forge))
        release_tag_builds._forge_answers.clear()
        self.addCleanup(release_tag_builds._forge_answers.clear)

    def publish(self, tag: str, commit: str = SHA, project: str = "board") -> str:
        build = f"build-{project}-{tag}"
        self.conn.execute(
            """
            INSERT INTO ws_release_candidates(
                id, project_id, repository_id, config_key, commit_sha,
                technical_config_digest, input_closure_digest, toolchain_digest, generator_build, build_key
            ) VALUES (%s, %s, 'repo', 'default', %s, 't', 'c', 'k', 'g', %s)
            """,
            (f"candidate-{build}", project, commit, build),
        )
        self.conn.execute(
            "INSERT INTO ws_release_builds(id, candidate_id, status, dossier_digest) VALUES (%s, %s, 'succeeded', 'files')",
            (build, f"candidate-{build}"),
        )
        self.conn.execute(
            """
            INSERT INTO ws_release_publish_records(
                id, project_id, build_id, tag, commit_sha, dossier_digest, published_by, forge_url, created_at
            ) VALUES (%s, %s, %s, %s, %s, 'files', 'qa@example.com', 'https://github.com/x/y/releases/tag/' || %s, %s)
            """,
            (f"publish-{build}", project, build, tag, commit, tag, PUBLISHED),
        )
        self.conn.commit()
        return build

    def decide(self, build: str, slot: str, decision: str, minutes: int, digest: str = "files") -> None:
        self.conn.execute(
            """
            INSERT INTO ws_release_review_decisions(id, project_id, build_id, slot, actor, decision, dossier_digest, created_at)
            VALUES (%s, 'board', %s, %s, %s, %s, %s, %s)
            """,
            (f"{build}-{slot}-{minutes}", build, slot, f"{slot}-{minutes}@example.com", decision, digest,
             PUBLISHED - timedelta(minutes=minutes)),
        )
        self.conn.commit()

    def builds(self, *tags: tuple[str, str], project: str = "board") -> list[dict | None]:
        rows = [{"tag": tag, "full_hash": commit} for tag, commit in tags]
        found = release_tag_builds.with_builds(project, rows)
        self.assertEqual([{"tag": row["tag"], "full_hash": row["full_hash"]} for row in found], rows)
        # The rows come from a cache other projects read too.
        self.assertNotIn("build", rows[0] if rows else {})
        return [row["build"] for row in found]

    def test_a_published_tag_has_its_build_and_approvals(self) -> None:
        build = self.publish("v1.0")
        self.decide(build, "designer", "approved", 30)
        self.decide(build, "qa", "approved", 20)

        found, by_hand = self.builds(("v1.0", SHA), ("made-by-hand", SHA))

        self.assertIsNone(by_hand)
        self.assertEqual(found, {
            "build_id": build,
            "published_by": "qa@example.com",
            "published_at": PUBLISHED.isoformat(),
            "forge_url": "https://github.com/x/y/releases/tag/v1.0",
            "approvals": [
                {"slot": "designer", "actor": "designer-30@example.com", "approved_at": (PUBLISHED - timedelta(minutes=30)).isoformat()},
                {"slot": "qa", "actor": "qa-20@example.com", "approved_at": (PUBLISHED - timedelta(minutes=20)).isoformat()},
            ],
        })

    def test_only_the_last_approval_of_the_published_files_counts(self) -> None:
        build = self.publish("v1.0")
        self.decide(build, "designer", "approved", 50)
        self.decide(build, "designer", "withdrawn", 40)
        self.decide(build, "designer", "approved", 30)
        self.decide(build, "qa", "approved", 20)
        self.decide(build, "qa", "withdrawn", 10)
        other = self.publish("v2.0")
        self.decide(other, "designer", "approved", 5, digest="other files")

        first, second = self.builds(("v1.0", SHA), ("v2.0", SHA))

        self.assertEqual([row["actor"] for row in first["approvals"]], ["designer-30@example.com"])
        self.assertEqual(second["approvals"], [])

    def test_a_moved_tag_and_a_tag_of_another_project_have_no_build(self) -> None:
        self.publish("v1.0")
        self.publish("sibling-v1.0", project="sibling")
        self.assertEqual(self.builds(("v1.0", "b" * 40), ("sibling-v1.0", SHA)), [None, None])
        self.assertEqual(self.builds(), [])

    def test_published_tags_are_told_apart_by_project(self) -> None:
        seed_repository(self.conn, "elsewhere")
        seed_project(self.conn, "stranger", "elsewhere")
        self.publish("v1.0")
        self.publish("sibling-v1.0", project="sibling")
        self.publish("v7.0", project="stranger")

        tags = release_tag_builds.published_tags("board")
        self.assertEqual(tags, git_service.PublishedTags({"v1.0": SHA}, frozenset({"sibling-v1.0"})))
        self.assertEqual(release_tag_builds.published_tags("unknown"), git_service.PublishedTags())

    def test_the_next_tag_starts_like_the_last_or_with_the_project_name(self) -> None:
        def prefix(name: str = "PSU board", shares: bool = True) -> str:
            return release_tag_builds.tag_prefix("board", name, shares_repository=shares)

        self.assertEqual(prefix(), "PSU-board-")
        self.assertEqual(prefix(shares=False), "")
        self.assertEqual(prefix("  "), "")
        for tag, expected in (
            ("psu-v1.0", "psu-"), ("psu-v1.1-rc1", "psu-"), ("C100.03-2", "C100.03-"),
            ("v1.2", ""), ("v1.2-rc1", ""), ("1.2-3", ""), ("first", ""),
        ):
            with self.subTest(tag=tag):
                self.conn.execute("DELETE FROM ws_release_publish_records")
                self.conn.commit()
                self.publish(tag)
                self.assertEqual(prefix(), expected)

    def forge_states(self) -> dict[str, tuple[str, str]]:
        rows = release_tag_builds.forge_releases("board", "https://github.com/x/y.git")
        return {row["tag"]: (row["state"], row["url"]) for row in rows}

    def test_a_release_deleted_on_the_forge_is_told_from_one_that_is_there(self) -> None:
        self.assertEqual(self.forge_states(), {})
        self.assertEqual(self.forge.calls, [])

        self.publish("v1.0")
        self.publish("v2.0")
        self.forge.releases_by_tag["v2.0"] = {"url": "https://github.com/new-owner/y/releases/tag/v2.0"}
        self.assertEqual(self.forge_states(), {
            "v1.0": ("deleted", ""),
            "v2.0": ("present", "https://github.com/new-owner/y/releases/tag/v2.0"),
        })

    def test_the_answer_is_kept_until_the_next_publish(self) -> None:
        self.publish("v1.0")
        self.forge.releases_by_tag["v1.0"] = {"url": "one"}
        self.forge_states()
        self.forge_states()
        self.assertEqual(self.forge.calls, ["release_urls"])

        self.publish("v2.0")
        self.forge.releases_by_tag["v2.0"] = {"url": "two"}
        self.assertEqual(self.forge_states(), {"v1.0": ("present", "one"), "v2.0": ("present", "two")})

    def test_a_forge_that_cannot_tell_deletes_nothing(self) -> None:
        self.publish("v1.0")
        with patch.object(forge_publish_service, "forge_for", side_effect=ForgePublishError("No token", status_code=409)) as asked:
            expected = {"v1.0": ("unknown", "https://github.com/x/y/releases/tag/v1.0")}
            self.assertEqual(self.forge_states(), expected)
            self.assertEqual(self.forge_states(), expected)
        # A forge that is down is not asked again by every page that opens.
        asked.assert_called_once()

    def test_the_forge_route_is_for_viewers_of_the_project(self) -> None:
        self.publish("v1.0")
        app = FastAPI()
        app.include_router(projects_api.router, prefix="/api/projects")
        app.dependency_overrides[require_viewer] = lambda: VIEWER
        client = TestClient(app)
        with patch.object(projects_api, "authorized_project", return_value={"repo_url": "https://github.com/x/y.git"}) as authorized:
            response = client.get("/api/projects/board/releases/forge")
        authorized.assert_called_once_with(VIEWER, "board")
        self.assertEqual(response.json(), {"releases": [{"tag": "v1.0", "state": "deleted", "url": ""}]})
        with patch.object(projects_api, "authorized_project", side_effect=HTTPException(404, "Project not found")):
            self.assertEqual(client.get("/api/projects/board/releases/forge").status_code, 404)

    def test_the_route_answers_a_viewer_with_the_builds(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            def git(*args: str) -> str:
                return subprocess.run(
                    ["git", "-C", folder, "-c", "user.name=T", "-c", "user.email=t@example.com", *args],
                    capture_output=True, text=True, check=True,
                ).stdout.strip()

            git("init", "-b", "main")
            Path(folder, "board.kicad_pro").write_text("{}", encoding="utf-8")
            git("add", ".")
            git("commit", "-m", "Board")
            git("tag", "v0.9")
            git("tag", "-a", "v1.0", "-m", "Release")
            build = self.publish("v1.0", git("rev-parse", "HEAD"))

            app = FastAPI()
            app.include_router(projects_api.router, prefix="/api/projects")
            app.dependency_overrides[require_viewer] = lambda: VIEWER
            project = SimpleNamespace(id="board", path=folder)
            with (
                patch.object(projects_api, "get_project_for_role_or_404", return_value=project),
                patch.object(projects_api.project_outputs, "repo_context", return_value=(folder, None)),
                patch.object(git_service.git_read_cache, "get", return_value=None),
                patch.object(git_service.git_read_cache, "put"),
            ):
                body = TestClient(app).get("/api/projects/board/releases").json()

        self.assertEqual(body["total"], 2)
        found = {row["tag"]: row["build"] for row in body["releases"]}
        self.assertIsNone(found["v0.9"])
        self.assertEqual(found["v1.0"]["build_id"], build)
        self.assertEqual(found["v1.0"]["published_at"], "2026-05-04T10:00:00+00:00")


class ForgeReleaseUrlTests(unittest.TestCase):
    """The pages of a forge's release list, with the HTTP answers written out."""

    def ask(self, forge, pages: list[tuple[int, object]], *tags: str) -> tuple[dict[str, str], list[int]]:
        read: list[int] = []

        def answer(_method, _url, *, params, timeout, **_rest):
            self.assertLessEqual(timeout, 10)
            read.append(params["page"])
            status, body = pages[params["page"] - 1]
            return SimpleNamespace(status_code=status, content=b"x", json=lambda: body, text="", reason="")

        with patch.object(forge_publish_service.requests, "request", side_effect=answer):
            return forge.release_urls(tags), read

    @staticmethod
    def github(*tags: str) -> list[dict[str, str]]:
        return [{"tag_name": tag, "html_url": f"https://github.com/{tag}"} for tag in tags]

    def test_pages_are_read_until_every_tag_is_found(self) -> None:
        forge = GitHubForge(GITHUB_TARGET, {})
        first = (200, self.github("v9", *(f"n{index}" for index in range(99))))
        second = (200, self.github("v1", *(f"o{index}" for index in range(99))))

        self.assertEqual(self.ask(forge, [first, second], "v9"), ({"v9": "https://github.com/v9"}, [1]))
        self.assertEqual(self.ask(forge, [first, second, (200, [])], "v1"), ({"v1": "https://github.com/v1"}, [1, 2]))
        self.assertEqual(self.ask(forge, [first, second, (200, [])], "gone"), ({}, [1, 2, 3]))

    def test_gitlab_links_are_read(self) -> None:
        page = [{"tag_name": "v1", "_links": {"self": "https://gitlab.com/x/y/-/releases/v1"}}]
        self.assertEqual(
            self.ask(GitLabForge(GITHUB_TARGET, {}), [(200, page)], "v1", "v2")[0],
            {"v1": "https://gitlab.com/x/y/-/releases/v1"},
        )

    def test_a_list_that_cannot_be_read_to_the_end_is_an_error(self) -> None:
        full = (200, self.github(*(f"n{index}" for index in range(100))))
        for pages in ([(404, {})], [(403, {})], [(301, {})], [(500, {})], [(200, {"message": "no"})], [full, (502, {})], [full] * 10):
            with self.subTest(pages=len(pages), status=pages[-1][0]), self.assertRaises(ForgePublishError):
                self.ask(GitHubForge(GITHUB_TARGET, {}), pages, "v1")


if __name__ == "__main__":
    unittest.main()
