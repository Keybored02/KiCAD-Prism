"""What a caller sees of a repository outside the folder of the project they opened."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from app.api import projects as projects_api
from app.core.errors import NotFound
from app.services import project_file_history, project_files, project_revision, repository_access
from app.services.project_history_scope import ProjectHistory
from support.repo import commit_all, git, init_repo, write_files

PRO = b"{}"
FILES = {
    "README.md": b"about\n",
    "lib/parts.kicad_sym": b"(kicad_symbol_lib)\n",
    "boards/main/main.kicad_pro": PRO,
    "boards/main/main.kicad_pcb": b"(kicad_pcb)\n",
    "boards/open/open.kicad_pro": PRO,
    "boards/open/open.kicad_pcb": b"(kicad_pcb)\n",
    "boards/secret/secret.kicad_pro": PRO,
    "boards/secret/case/lid.step": b"lid\n",
    "boards/draft/draft.kicad_pro": PRO,
    "boards/draft/notes.txt": b"notes\n",
}


class Repository:
    """A repository with three projects in Prism; only an admin sees ``secret``."""

    def __init__(self, path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        self.path = path
        self.first = init_repo(path, FILES)
        self.rows = [self.row(name, f"boards/{name}", f"{name}.kicad_pro") for name in ("main", "open", "secret")]
        self.project = SimpleNamespace(id="main", path=str(path / "boards/main"))
        location = project_revision.ProjectLocation(path, "boards/main", "main.kicad_pro")
        workspace = SimpleNamespace(
            get_project_by_id=lambda project_id: next(row for row in self.rows if row["id"] == project_id),
            get_projects_by_repo=lambda _repo: self.rows,
            get_all_projects=lambda role: [row for row in self.rows if role == "admin" or row["id"] != "secret"],
        )
        cache = SimpleNamespace(get=lambda *_args: None, put=lambda *_args: None, unwrap=lambda value: value)
        outputs = project_files.project_outputs
        for target, name, value in (
            (project_files, "workspace", workspace),
            (project_files, "git_read_cache", cache),
            (project_files.project_schematics, "outside_design", lambda *_args: set()),
            (project_file_history, "workspace", workspace),
            (repository_access, "workspace", workspace),
            (outputs, "project_location", lambda _project: location),
            (outputs, "history_context", lambda _project: (str(path), ProjectHistory("boards/main", "main.kicad_pro"))),
            (outputs, "repo_context", lambda _project: (str(path), "boards/main")),
            (outputs, "path_config_at", lambda *_args: SimpleNamespace(
                documentation=None, designOutputs=None, manufacturingOutputs=None)),
        ):
            monkeypatch.setattr(target, name, value)

    def row(self, project_id: str, folder: str, file: str) -> dict[str, str]:
        return {"id": project_id, "repo_id": "repo", "relative_path": folder, "project_file_rel": file,
                "path": str(self.path / folder), "repo_clone_path": str(self.path)}

    def move(self, old: str, new: str) -> str:
        (self.path / new).parent.mkdir(parents=True, exist_ok=True)
        git(self.path, "mv", old, new)
        return commit_all(self.path, f"move {old}")

    def add(self, files: dict[str, bytes], message: str) -> str:
        write_files(self.path, files)
        return commit_all(self.path, message)

    def list(self, role: str = "viewer", around: str | None = "", commit: str = "HEAD") -> set[str]:
        return {file["path"] for file in project_files.list_files(self.project, commit, role, around)["files"]}

    def read(self, path: str, role: str = "viewer", commit: str = "HEAD") -> bytes:
        return project_files.read_file(self.project, commit, path, role, "").content

    def commits(self, folder: str, role: str = "viewer") -> list[str]:
        history = projects_api._history_of_folder(
            self.project, ProjectHistory("boards/main", "main.kicad_pro"), folder, "HEAD", role)
        page = projects_api.get_commits_page_with_head(
            str(self.path), limit=50, ref="HEAD", offset=0, include_total=False, history=history,
            etag_matches_fn=lambda _tag: False)[1]
        return [commit["message"] for commit in page["commits"]]

    def history(self, path: str, role: str = "viewer") -> project_file_history.FileHistory:
        return project_file_history.file_history(self.project, path, "HEAD", lambda _id: role == "admin", role)


@pytest.fixture
def repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Repository:
    return Repository(tmp_path.resolve() / "repo", monkeypatch)


def visible(*names: str) -> set[str]:
    return {path for path in FILES if not path.startswith("boards/") or path.split("/")[1] in names}


def test_the_project_stays_the_start(repo: Repository) -> None:
    listing = project_files.list_files(repo.project, "HEAD", "viewer")
    assert listing["folder"] == listing["project_folder"] == "boards/main"
    assert repo.list(around="boards/main") == {"main.kicad_pro", "main.kicad_pcb"}


def test_everyone_sees_the_shared_files_and_the_projects_they_can_open(repo: Repository) -> None:
    assert repo.list("viewer") == visible("main", "open")
    assert repo.list("qa") == visible("main", "open")
    # A project that is not in Prism is for those who could import it.
    assert repo.list("designer") == visible("main", "open", "draft")
    assert repo.list("admin") == set(FILES)


def test_the_listing_starts_only_from_a_folder_around_the_project(repo: Repository) -> None:
    assert repo.list(around="boards") == {path[7:] for path in visible("main", "open") if path.startswith("boards/")}
    for folder in ("boards/open", "boards/secret", "lib", "board", "..", "boards/main/x"):
        with pytest.raises(NotFound):
            repo.list("admin", around=folder)


def test_a_hidden_file_cannot_be_read(repo: Repository) -> None:
    assert repo.read("README.md") == b"about\n"
    assert repo.read("boards/secret/case/lid.step", "admin") == b"lid\n"
    for path in ("boards/secret/case/lid.step", "boards/draft/notes.txt", "missing.txt"):
        with pytest.raises(NotFound):
            repo.read(path)


def test_a_project_is_hidden_also_where_it_was_before(repo: Repository) -> None:
    repo.rows[2] = repo.row("secret", "vault", "secret.kicad_pro")
    repo.move("boards/secret", "vault")
    repo.add({"boards/secret/new.txt": b"free again\n"}, "reuse the name")
    # Even for a designer, who sees the projects that are not in Prism.
    for role in ("viewer", "designer"):
        assert not {path for path in repo.list(role, commit=repo.first) if "secret" in path}
        assert "boards/secret/new.txt" in repo.list(role)
        with pytest.raises(NotFound):
            repo.read("boards/secret/case/lid.step", role, repo.first)
    assert "boards/secret/case/lid.step" in repo.list("admin", commit=repo.first)


def test_a_visible_project_stays_visible_where_it_was_before(repo: Repository) -> None:
    repo.rows[1] = repo.row("open", "open", "open.kicad_pro")
    repo.move("boards/open", "open")
    assert "boards/open/open.kicad_pcb" in repo.list(commit=repo.first)


def test_a_project_that_lost_its_file_still_hides_its_folder(repo: Repository) -> None:
    git(repo.path, "rm", "-q", "boards/secret/secret.kicad_pro")
    commit_all(repo.path, "remove the project file")
    assert repo.list("viewer") == visible("main", "open")


def test_projects_that_share_a_folder(repo: Repository) -> None:
    repo.rows.append(repo.row("other", "boards/secret", "other.kicad_pro"))
    repo.add({"boards/secret/other.kicad_pro": PRO, "boards/secret/other.kicad_pcb": b"(kicad_pcb)\n",
              "boards/secret/secret.kicad_pcb": b"(kicad_pcb)\n"}, "share")
    assert {path for path in repo.list("viewer") if "secret/" in path} == {
        "boards/secret/other.kicad_pro", "boards/secret/other.kicad_pcb", "boards/secret/case/lid.step"}


def test_the_commits_of_a_folder_leave_out_what_is_hidden(repo: Repository) -> None:
    repo.add({"boards/secret/plan.txt": b"x\n"}, "change the secret")
    repo.add({"boards/draft/plan.txt": b"x\n"}, "change the draft")
    repo.add({"boards/open/plan.txt": b"x\n"}, "change the open one")
    repo.add({"lib/more.kicad_sym": b"x\n"}, "add a part")
    assert repo.commits("boards") == ["change the open one", "initial"]
    assert repo.commits("boards", "designer") == ["change the open one", "change the draft", "initial"]
    assert repo.commits("boards", "admin")[0:3] == ["change the open one", "change the draft", "change the secret"]
    assert repo.commits("lib") == ["add a part", "initial"]
    for folder in ("boards/secret", "boards/secret/case", "boards/draft", "missing", "README.md"):
        with pytest.raises(NotFound):
            repo.commits(folder)


def test_the_history_of_a_file_outside_the_project(repo: Repository) -> None:
    changed = repo.add({"README.md": b"about\nmore\n"}, "say more")
    history = repo.history("README.md")
    assert [commit for commit, _name in history.commits] == [changed, repo.first]
    assert project_file_history.read_file(
        repo.project, "README.md", repo.first, "HEAD", lambda _id: False, "viewer").content == b"about\n"
    for path in ("boards/secret/case/lid.step", "boards/draft/notes.txt", "missing.txt"):
        with pytest.raises(NotFound):
            repo.history(path)


def test_a_file_from_a_hidden_project_starts_where_it_left_it(repo: Repository) -> None:
    moved = repo.move("boards/secret/case/lid.step", "lib/lid.step")
    assert repo.history("lib/lid.step").commits == ((moved, "lib/lid.step"),)
    # What was deleted with a hidden project is not listed either.
    with pytest.raises(NotFound):
        repo.history("boards/secret/case/lid.step")
