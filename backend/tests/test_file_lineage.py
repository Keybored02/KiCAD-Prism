"""A file's history survives renames, moves, merges and deletions, and says when a link is a guess."""

from __future__ import annotations

import random
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.services import file_lineage
from app.services.file_lineage import FileLink, read_file_lineage, read_former_names
from support.repo import commit_all, git, init_repo, write_files


def body(seed: int, lines: int = 60) -> str:
    source = random.Random(seed)
    return "".join(f"line {source.randrange(10**9)}\n" for _ in range(lines))


class FileLineageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))) / "repo"
        self.minute = 0
        init_repo(self.repo, {"README": "x\n"})

    def commit(self, files: dict[str, str] | None = None, *, move: dict[str, str] | None = None,
               delete: tuple[str, ...] = ()) -> str:
        """Move, delete, then write, in one commit."""

        for old, new in (move or {}).items():
            (self.repo / new).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / old).rename(self.repo / new)
        for path in delete:
            (self.repo / path).unlink()
        write_files(self.repo, files or {})
        self.minute += 1
        return commit_all(self.repo, "change", date=f"2026-01-01T00:{self.minute:02}:00Z")

    def assert_history(self, path: str, expected: list[tuple[str, str]], reasons: list[str]) -> None:
        """``expected`` is oldest first."""

        found = read_file_lineage(self.repo, git(self.repo, "rev-parse", "HEAD"), path)
        self.assertEqual(list(found.commits), expected[::-1])
        self.assertEqual([link.reason for link in found.links], reasons[::-1])

    # Every file at once, for the search.

    def former(self) -> dict[str, list[str]]:
        return read_former_names(self.repo, git(self.repo, "rev-parse", "HEAD"))

    def test_the_former_names_of_all_files(self) -> None:
        self.commit({"a.pdf": body(1), "notes": body(2)})
        self.commit(move={"a.pdf": "b.pdf"})
        self.commit(move={"b.pdf": "docs/c.pdf", "notes": "notes.md"})
        self.assertEqual(self.former(), {"docs/c.pdf": ["b.pdf", "a.pdf"], "notes.md": ["notes"]})

    def test_a_former_name_that_another_file_took(self) -> None:
        self.commit({"a": body(1)})
        self.commit(move={"a": "b"})
        self.commit({"a": body(2)})
        self.commit(move={"a": "c"})
        self.assertEqual(self.former(), {"c": ["a"], "b": ["a"]})

    def test_a_former_name_from_before_the_kicad_6_migration(self) -> None:
        self.commit({"old.sch": body(1)})
        self.commit(move={"old.sch": "top.sch"})
        self.commit({"top.kicad_sch": body(2)}, delete=("top.sch",))
        self.commit(move={"top.kicad_sch": "main.kicad_sch"})
        self.assertEqual(self.former()["main.kicad_sch"], ["top.kicad_sch", "old.sch"])

    def test_a_partial_clone_answers_with_the_files_moved_as_they_were(self) -> None:
        self.commit({"a": body(1), "b": body(2)})
        self.commit(move={"a": "a2"})
        self.commit({"b2": body(2) + "more\n"}, move={"b": "b2"})
        git(self.repo, "config", "uploadpack.allowFilter", "true")
        clone = self.repo.parent / "partial"
        git(self.repo, "clone", "-q", "--filter=blob:none", "--no-checkout", self.repo.as_uri(), str(clone))
        self.assertEqual(read_former_names(clone, git(clone, "rev-parse", "HEAD")), {"a2": ["a"]})

    # Git finds the older name.

    def test_a_rename_into_another_folder(self) -> None:
        first = self.commit({"a.pdf": body(1)})
        second = self.commit(move={"a.pdf": "docs/b.pdf"})
        self.assert_history("docs/b.pdf", [(first, "a.pdf"), (second, "docs/b.pdf")], ["renamed"])
        links = read_file_lineage(self.repo, second, "docs/b.pdf").links
        self.assertEqual(links, (FileLink(second, "a.pdf", "docs/b.pdf", "renamed"),))

    def test_a_rename_with_an_edit(self) -> None:
        first = self.commit({"a": body(1)})
        second = self.commit({"b": body(1) + body(2, 15)}, move={"a": "b"})
        self.assert_history("b", [(first, "a"), (second, "b")], ["renamed"])

    def test_several_renames_in_a_row(self) -> None:
        first = self.commit({"a": body(1)})
        second = self.commit(move={"a": "b"})
        third = self.commit(move={"b": "d/c"})
        self.assert_history("d/c", [(first, "a"), (second, "b"), (third, "d/c")], ["renamed", "renamed"])

    def test_a_folder_rename(self) -> None:
        first = self.commit({"hw/x.kicad_sch": body(1), "hw/y": body(2)})
        second = self.commit({"hw/x.kicad_sch": body(1) + "z\n"})
        third = self.commit(move={"hw": "board"})
        self.assert_history(
            "board/x.kicad_sch",
            [(first, "hw/x.kicad_sch"), (second, "hw/x.kicad_sch"), (third, "board/x.kicad_sch")],
            ["renamed"],
        )

    def test_identical_files_moved_together_keep_their_own_history(self) -> None:
        first = self.commit({"p/fp-lib-table": body(1), "q/fp-lib-table": body(1)})
        second = self.commit(move={"p": "p2", "q": "q2"})
        self.assert_history("q2/fp-lib-table", [(first, "q/fp-lib-table"), (second, "q2/fp-lib-table")], ["renamed"])

    def test_a_rename_on_a_branch_keeps_the_edits_made_on_the_other(self) -> None:
        first = self.commit({"a": body(1)})
        git(self.repo, "switch", "-qc", "feature")
        renamed = self.commit(move={"a": "b"})
        git(self.repo, "switch", "-q", "main")
        edited = self.commit({"a": body(1) + "on main\n"})
        git(self.repo, "merge", "-q", "--no-ff", "-m", "merge", "feature", date="2026-01-01T00:30:00Z")
        self.minute = 30
        last = self.commit({"b": body(1) + "on main\nafter\n"})
        found = read_file_lineage(self.repo, last, "b")
        # The merge itself changed nothing.
        self.assertEqual(dict(found.commits), {first: "a", renamed: "b", edited: "a", last: "b"})
        self.assertEqual({link.reason for link in found.links}, {"renamed"})

    # Names used more than once.

    def test_a_file_is_not_given_the_history_of_an_earlier_one_with_its_name(self) -> None:
        first = self.commit({"a": body(1)})
        second = self.commit(move={"a": "b"})
        third = self.commit({"a": body(9)})
        fourth = self.commit({"a": body(9) + "q\n"})
        self.assert_history("b", [(first, "a"), (second, "b")], ["renamed"])
        self.assert_history("a", [(third, "a"), (fourth, "a")], [])

    def test_two_files_that_swap_names(self) -> None:
        first = self.commit({"a": body(1), "b": body(2)})
        second = self.commit({"a": body(2), "b": body(1)})
        self.assert_history("b", [(first, "b"), (second, "b")], [])

    def test_a_copy_starts_at_the_copy(self) -> None:
        self.commit({"a": body(1)})
        copied = self.commit({"b": body(1)})
        self.assert_history("b", [(copied, "b")], [])

    # Deleted, then added again.

    def test_a_file_restored_under_its_name(self) -> None:
        first = self.commit({"a": body(1)})
        gone = self.commit(delete=("a",))
        self.commit({"z": "1\n"})
        back = self.commit({"a": body(5)})
        self.assert_history("a", [(first, "a"), (gone, "a"), (back, "a")], ["restored"])

    def test_a_file_restored_under_another_name(self) -> None:
        first = self.commit({"a": body(1)})
        gone = self.commit(delete=("a",))
        back = self.commit({"b": body(1)})
        self.assert_history("b", [(first, "a"), (gone, "a"), (back, "b")], ["same_content"])

    def test_empty_files_are_not_the_same_file(self) -> None:
        self.commit({"a.txt": ""})
        self.commit(delete=("a.txt",))
        added = self.commit({"b.txt": ""})
        self.assert_history("b.txt", [(added, "b.txt")], [])

    # What Git cannot see.

    def test_the_kicad_5_name_of_a_project_file(self) -> None:
        first = self.commit({"top.pro": body(1), "other.pro": body(2)})
        second = self.commit({"top.kicad_pro": body(3)})
        self.assert_history("top.kicad_pro", [(first, "top.pro"), (second, "top.kicad_pro")], ["kicad5"])

    def test_a_rename_with_a_full_rewrite_is_a_guess(self) -> None:
        first = self.commit({"a": body(1)})
        second = self.commit({"b": body(3)}, delete=("a",))
        self.assert_history("b", [(first, "a"), (second, "b")], ["probable"])

    def test_two_files_renamed_and_rewritten_together(self) -> None:
        first = self.commit({"doc/power.pdf": body(1), "doc/layout.pdf": body(2)})
        second = self.commit({"doc/power_v2.pdf": body(7), "doc/layout_v2.pdf": body(8)},
                             delete=("doc/power.pdf", "doc/layout.pdf"))
        self.assert_history("doc/power_v2.pdf", [(first, "doc/power.pdf"), (second, "doc/power_v2.pdf")], ["probable"])

    def test_a_whole_project_renamed_and_rewritten(self) -> None:
        suffixes = (".kicad_pro", ".kicad_sch", ".kicad_pcb")
        first = self.commit({f"hw/{name}{suffix}": body(index) for index, suffix in enumerate(suffixes)
                             for name in ("old", "newer")})
        second = self.commit({f"board/new{suffix}": body(10 + index) for index, suffix in enumerate(suffixes)},
                             delete=tuple(f"hw/old{suffix}" for suffix in suffixes))
        self.assert_history(
            "board/new.kicad_pcb", [(first, "hw/old.kicad_pcb"), (second, "board/new.kicad_pcb")], ["probable"]
        )

    def test_a_file_git_already_paired_is_not_offered_as_a_guess(self) -> None:
        self.commit({"a.pdf": body(1)})
        second = self.commit({"new.pdf": body(5)}, move={"a.pdf": "kept.pdf"})
        self.assert_history("new.pdf", [(second, "new.pdf")], [])

    def test_a_new_file_has_no_link(self) -> None:
        self.commit({"a.pdf": body(1), "b.pdf": body(2)})
        added = self.commit({"notes.md": body(3)}, delete=("a.pdf",))
        self.assert_history("notes.md", [(added, "notes.md")], [])

    # Names and cache.

    def test_a_name_is_never_a_pattern_or_an_option(self) -> None:
        self.commit({"a1.txt": body(1)})
        added = self.commit({"[a]1.txt": body(2), "-n é.txt": body(3)})
        self.assert_history("[a]1.txt", [(added, "[a]1.txt")], [])
        self.assert_history("-n é.txt", [(added, "-n é.txt")], [])

    def test_a_name_the_repository_never_had(self) -> None:
        self.assert_history("nothing.txt", [], [])

    def test_a_commit_is_read_once(self) -> None:
        self.commit({"a": body(1)})
        tip = self.commit(move={"a": "b"})
        store: dict[str, object] = {}

        class Cache:
            unwrap = staticmethod(lambda value: value)
            get = staticmethod(lambda *key: store.get(repr(key)))
            put = staticmethod(lambda *key: store.update({repr(key[:-1]): key[-1]}))

        with patch.object(file_lineage, "git_read_cache", Cache):
            first = file_lineage.file_lineage(self.repo, "repo", tip, "b")
            with patch.object(file_lineage, "git", side_effect=AssertionError("read Git again")):
                self.assertEqual(file_lineage.file_lineage(self.repo, "repo", tip, "b"), first)
        self.assertEqual(len(first.commits), 2)


if __name__ == "__main__":
    unittest.main()
