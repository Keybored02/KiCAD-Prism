"""Process-local wakeups for the durable comment change stream.

Each API process owns one PostgreSQL LISTEN connection, regardless of how many
viewers are connected. The listener runs on its own thread: psycopg's async
connections do not work on the event loop uvicorn uses on Windows.
Notifications are hints only: subscribers always replay the committed event
table, including after listener failure or reconnection.
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
from datetime import datetime, timezone
from collections import defaultdict

from app.services.comment_live_events import CHANNEL
from app.services import comment_live_events
from app.services.postgres_database import database
from app.services.postgres_database import connection_kwargs, postgres_dsn


logger = logging.getLogger(__name__)
_PROJECT_REPLAY_CHECK_SECONDS = 5.0
# How long one LISTEN read waits before the thread checks for shutdown.
_LISTEN_TIMEOUT_SECONDS = 1.0
_RECONNECT_MAX_SECONDS = 30.0


def _project_cursor(project_id: str) -> int:
    with database.connection() as conn:
        conn.execute('SET search_path TO "comments", public')
        return comment_live_events.current_cursor(conn, project_id)


class CommentLiveBroker:
    def __init__(self) -> None:
        self._subscribers: dict[str, set[asyncio.Queue[None]]] = defaultdict(set)
        self._loop: asyncio.AbstractEventLoop | None = None
        self._listener: threading.Thread | None = None
        self._stop = threading.Event()
        self._project_checks: dict[str, asyncio.Task[None]] = {}
        self.ready = threading.Event()
        self._listener_reconnects = 0
        self._replay_failures = 0
        self._delivered = 0
        self._lag_total_ms = 0.0
        self._lag_max_ms = 0.0

    def metrics_snapshot(self) -> dict[str, float | int | bool]:
        return {
            "connections": sum(len(group) for group in self._subscribers.values()),
            "listenerConnected": self.ready.is_set(),
            "listenerReconnects": self._listener_reconnects,
            "replayFailures": self._replay_failures,
            "deliveredEvents": self._delivered,
            "eventLagMeanMs": self._lag_total_ms / self._delivered if self._delivered else 0.0,
            "eventLagMaxMs": self._lag_max_ms,
        }

    def record_delivery(self, created_at: str | None) -> None:
        if not created_at:
            return
        try:
            occurred = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
        except ValueError:
            return
        lag_ms = max(0.0, (datetime.now(timezone.utc) - occurred).total_seconds() * 1000)
        self._delivered += 1
        self._lag_total_ms += lag_ms
        self._lag_max_ms = max(self._lag_max_ms, lag_ms)

    def record_replay_failure(self) -> None:
        self._replay_failures += 1

    def subscribe(self, project_id: str) -> asyncio.Queue[None]:
        # A full queue already means "read the durable log". Coalescing
        # additional NOTIFY messages cannot lose data.
        queue: asyncio.Queue[None] = asyncio.Queue(maxsize=1)
        self._subscribers[project_id].add(queue)
        if self._listener is not None:
            self._start_project_check(project_id)
        return queue

    def unsubscribe(self, project_id: str, queue: asyncio.Queue[None]) -> None:
        subscribers = self._subscribers.get(project_id)
        if subscribers is not None:
            subscribers.discard(queue)
            if not subscribers:
                self._subscribers.pop(project_id, None)
                check = self._project_checks.pop(project_id, None)
                if check is not None:
                    check.cancel()

    def wake(self, project_id: str) -> None:
        for queue in tuple(self._subscribers.get(project_id, ())):
            if not queue.full():
                queue.put_nowait(None)

    def start(self) -> None:
        if self._listener is None:
            self._loop = asyncio.get_running_loop()
            self._stop.clear()
            self._listener = threading.Thread(
                target=self._listen, name="comment-live-listener", daemon=True
            )
            self._listener.start()
            for project_id in self._subscribers:
                self._start_project_check(project_id)

    def _start_project_check(self, project_id: str) -> None:
        if project_id not in self._project_checks:
            self._project_checks[project_id] = asyncio.create_task(
                self._check_project(project_id), name=f"comment-live-check-{project_id}",
            )

    async def _check_project(self, project_id: str) -> None:
        """Fallback durable-log check while PostgreSQL LISTEN is disconnected."""
        last_cursor: int | None = None
        while True:
            await asyncio.sleep(_PROJECT_REPLAY_CHECK_SECONDS)
            if self.ready.is_set():
                # LISTEN is healthy and pushing wakeups directly; skip polling
                # and reset last_cursor so a future disconnect re-checks at once.
                last_cursor = None
                continue
            try:
                cursor = await asyncio.to_thread(_project_cursor, project_id)
            except asyncio.CancelledError:
                raise
            except Exception:
                self.record_replay_failure()
                logger.exception("Comment project replay check failed for %s", project_id)
                continue
            if last_cursor is None or cursor != last_cursor:
                self.wake(project_id)
            last_cursor = cursor

    async def stop(self) -> None:
        listener, self._listener = self._listener, None
        self._stop.set()
        if listener is not None:
            # The LISTEN read wakes at least once a second, so the join is short.
            await asyncio.to_thread(listener.join, _LISTEN_TIMEOUT_SECONDS * 5)
        checks = list(self._project_checks.values())
        self._project_checks.clear()
        for check in checks:
            check.cancel()
        if checks:
            await asyncio.gather(*checks, return_exceptions=True)
        self._subscribers.clear()
        self._loop = None
        self.ready.clear()

    def _wake_from_listener(self, project_id: str | None = None) -> None:
        """Wake one project's subscribers, or everyone's, from the listener thread."""

        loop = self._loop
        if loop is None:
            return

        def wake() -> None:
            for target in (project_id,) if project_id is not None else tuple(self._subscribers):
                self.wake(target)

        try:
            loop.call_soon_threadsafe(wake)
        except RuntimeError:
            pass  # The loop closed; nobody is listening.

    def _listen(self) -> None:
        import psycopg

        delay = 1.0
        connected_once = False
        while not self._stop.is_set():
            try:
                dsn = postgres_dsn()
                kwargs = connection_kwargs(dsn)
                kwargs["autocommit"] = True
                with psycopg.connect(dsn, **kwargs) as conn:
                    conn.execute(f"LISTEN {CHANNEL}")
                    if connected_once:
                        self._listener_reconnects += 1
                    connected_once = True
                    self.ready.set()
                    delay = 1.0
                    # Resync all active project subscribers after (re)connecting
                    # so no change committed while disconnected is missed.
                    self._wake_from_listener()
                    while not self._stop.is_set():
                        for notification in conn.notifies(timeout=_LISTEN_TIMEOUT_SECONDS):
                            try:
                                payload = json.loads(notification.payload)
                                project_id = payload.get("projectId")
                                if isinstance(project_id, str):
                                    self._wake_from_listener(project_id)
                            except (TypeError, ValueError, AttributeError):
                                logger.warning("Discarded malformed comment-change notification")
            except Exception:
                logger.exception("Comment change listener disconnected; durable replay remains active")
            self.ready.clear()
            if self._stop.wait(delay):
                break
            delay = min(delay * 2, _RECONNECT_MAX_SECONDS)


broker = CommentLiveBroker()
