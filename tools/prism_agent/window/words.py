"""What the window says about a repository's state. No tkinter, so any machine can test it."""

from __future__ import annotations


def count(number: int, noun: str) -> str:
    return f"{number} {noun}" if number == 1 else f"{number} {noun}s"


def branch(git: dict) -> tuple[str, str, str]:
    """The branch chip: its text, its colour, and what it explains."""
    name = git.get("branch") or ""
    if name:
        return name, "muted", f"On branch {name}. Select it to switch branch."
    on = git.get("on_branches") or []
    if on:
        return on[0], "warning", f"An older commit of {on[0]}. Select it to switch branch."
    return "detached", "warning", "Not on any branch. Create one to keep work here."


def commit_branch(git: dict) -> str:
    """The branch to show a commit in. On a detached commit, the first one that has it."""
    return git.get("branch") or next(iter(git.get("on_branches") or []), "")


def push(git: dict) -> str:
    """The push button's text, or "" when there is nothing to push or it needs a merge."""
    ahead, behind = git.get("ahead") or 0, git.get("behind") or 0
    if git.get("detached"):
        return ""
    if ahead and not behind:
        return f"Push {count(ahead, 'commit')}"
    if git.get("has_upstream"):
        return ""
    unpublished = git.get("unpublished") or 0
    return f"Publish {count(unpublished, 'commit')}" if unpublished else "Publish branch"


def commit(staged: list, design: list) -> tuple[str, bool]:
    """The commit button's text, and whether there is anything it would commit."""
    if staged:
        return f"Commit {count(len(staged), 'file')}", True
    return "Commit all changes", bool(design)


def dots(health: dict | None, state: str, data: dict | None) -> list[tuple[str, str, str]]:
    """The line of dots at the top: name, colour, and what it means."""
    if health is None:
        return [("Agent", "destructive", "The Prism agent is not running")]
    server = {
        "up": ("success", "Connected to Prism"),
        "refused": ("warning", "Sign in to Prism"),
        "unknown": ("muted_fg", "Checking the Prism server"),
    }.get(state, ("warning", "Cannot reach the Prism server"))
    out = [
        ("Agent", "success", f"Prism agent {health.get('version') or '?'} is running"),
        ("Server", *server),
    ]
    if data is None:
        return out

    git, library = data.get("git") or {}, data.get("library") or {}
    if not git.get("last_commit_hash"):
        out.append(("Repository", "muted_fg", "Not a Git repository"))
    elif data.get("prism"):
        out.append(("Repository", "success", "This project is in Prism"))
    else:
        out.append(("Repository", "warning", "This project is not in Prism"))
    if library.get("linked"):
        out.append(("Library", "success", "The Prism library is linked"))
    elif library.get("stale"):
        out.append(("Library", "warning", f"The library is linked to another server: {library.get('linked_url', '')}"))
    else:
        out.append(("Library", "muted_fg", "The Prism library is not linked"))
    return out


def people(data: dict) -> tuple[str, str]:
    """Who you are to Prism, and to Git: two identities that can differ."""
    user, git = data.get("user") or {}, data.get("git") or {}
    name = user.get("email") or user.get("name") or "Guest"
    author = " ".join(filter(None, [git.get("user_name"), git.get("user_email") and f"<{git['user_email']}>"]))
    return name, f"Prism: {name}\nGit: {author or 'no user.name set'}"
