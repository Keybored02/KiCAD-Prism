"""Fetching the files that a partial clone lacks, together."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

from app.services import partial_clone
from support.repo import git, init_repo

FILES = {f"board/sheet{index}.kicad_sch": f"(kicad_sch {index})\n".encode() for index in range(4)}


@pytest.fixture
def origin(tmp_path: Path) -> Path:
    path = tmp_path / "origin"
    init_repo(path, FILES)
    git(path, "config", "uploadpack.allowFilter", "true")
    git(path, "config", "uploadpack.allowAnySHA1InWant", "true")
    return path


def clone(origin: Path, target: Path, *options: str) -> Path:
    git(None, "clone", "-q", "--no-checkout", *options, origin.as_uri(), str(target))
    return target


def blobs(repo: Path) -> list[str]:
    return [line.split()[2] for line in git(repo, "ls-tree", "-r", "HEAD").splitlines()]


def missing(repo: Path) -> int:
    listed = subprocess.run(
        ["git", "-C", str(repo), "cat-file", "--batch-check"],
        input="\n".join(blobs(repo)), capture_output=True, text=True, check=True,
        env={**os.environ, "GIT_NO_LAZY_FETCH": "1"},
    ).stdout
    return listed.count(" missing")


def test_gets_every_missing_file_with_one_fetch(origin: Path, tmp_path: Path, monkeypatch) -> None:
    repo = clone(origin, tmp_path / "partial", "--filter=blob:none")
    assert missing(repo) == len(FILES)
    commands: list[tuple[str, ...]] = []
    run = partial_clone._git
    monkeypatch.setattr(partial_clone, "_git", lambda *args, **kwargs: commands.append(args) or run(*args, **kwargs))

    partial_clone.fetch_missing(repo, blobs(repo))
    assert missing(repo) == 0
    assert sum("fetch" in command for command in commands) == 1

    commands.clear()
    partial_clone.fetch_missing(repo, blobs(repo))
    assert not any("fetch" in command for command in commands)


def test_asks_nothing_for_a_full_clone(origin: Path, tmp_path: Path, monkeypatch) -> None:
    repo = clone(origin, tmp_path / "full")
    commands: list[tuple[str, ...]] = []
    run = partial_clone._git
    monkeypatch.setattr(partial_clone, "_git", lambda *args, **kwargs: commands.append(args) or run(*args, **kwargs))
    partial_clone.fetch_missing(repo, blobs(repo))
    assert len(commands) == 1


def test_a_remote_that_is_gone_is_left_to_the_read(origin: Path, tmp_path: Path) -> None:
    repo = clone(origin, tmp_path / "partial", "--filter=blob:none")
    git(repo, "remote", "set-url", "origin", (tmp_path / "gone").as_uri())
    partial_clone.fetch_missing(repo, blobs(repo))
    assert missing(repo) == len(FILES)
