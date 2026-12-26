"""Get the files a partial clone lacks in one request to its remote.

Prism clones without file contents (``blob:none``). Git then asks the remote for
each missing file as it is read, one request per file, which takes seconds for
a design that was not opened before.
"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Iterable

from app.services import git_remote_access


def fetch_missing(repo: Path, object_ids: Iterable[str]) -> None:
    """Fetch the blobs of ``object_ids`` that ``repo`` lacks. Does nothing in a full clone.

    A failure is left to the read that follows, which asks for each file again
    and reports what it cannot get.
    """

    promisors = _git(repo, "config", "--get-regexp", r"^remote\..*\.promisor$").stdout.split()
    if not promisors:
        return
    wanted = "".join(f"{oid}\n" for oid in dict.fromkeys(object_ids)).encode("ascii")
    listed = _git(repo, "cat-file", "--batch-check", stdin=wanted, GIT_NO_LAZY_FETCH="1").stdout.splitlines()
    missing = [line.split()[0] for line in listed if line.endswith(b" missing")]
    if len(missing) < 2:
        return
    remote = promisors[0].decode("utf-8", "replace").removeprefix("remote.").removesuffix(".promisor")
    # The options that Git itself uses to fetch missing objects.
    _git(
        repo, "-c", "fetch.negotiationAlgorithm=noop", "fetch", remote, "--quiet", "--no-tags", "--no-write-fetch-head",
        "--no-auto-maintenance", "--recurse-submodules=no", "--filter=blob:none", "--stdin",
        stdin=b"\n".join(missing) + b"\n",
    )


def _git(repo: Path, *args: str, stdin: bytes = b"", **env: str) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        ["git", "-C", str(repo), *args],
        input=stdin,
        capture_output=True,
        env={**git_remote_access.git_env(), **env},
        check=False,
    )
