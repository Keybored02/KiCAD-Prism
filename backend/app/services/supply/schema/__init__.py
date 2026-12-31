"""The supply tables as they stand, every one prefixed ``supply_``, in the component catalog's schema.

This is the whole schema, not a history of steps: nothing has been released with supply tables, so the steps that built
them were folded into these modules before the first release. From the first release on, a change is a new catalog
ledger step (:mod:`app.services.catalog_schema_migrations`), never an edit here.

The catalog ledger runs :func:`create_supply_tables` as its ``supply_tables`` step and :func:`create_catalog_links`
once the catalog tables supply refers to exist; tests run :func:`create_supply_tables` in a disposable schema. Table
names are unqualified: the caller has set the search path. Every statement is idempotent, so running it twice changes
nothing.
"""

from __future__ import annotations

from app.services.supply.schema import derived, market, parts, scoped_marks, sources, work

# In order: a table refers only to tables made before it.
_AREAS = (sources, parts, market, work, derived)


def create_supply_tables(conn) -> None:
    """Every supply table, its indexes, functions and triggers, then the spellings and suffixes Prism starts with."""

    for area in _AREAS:
        for statement in area.TABLES:
            conn.execute(statement, prepare=False)
    for area in (sources, parts, work, derived):
        for statement in (*area.FUNCTIONS, *area.TRIGGERS):
            conn.execute(statement, prepare=False)
    seed(conn)


def create_catalog_links(conn) -> None:
    """What ties supply to catalog tables: foreign keys to components, and the rollups' change marks on components,
    their parts and local stock."""

    for statement in (*work.CATALOG_LINKS, *derived.CATALOG_TRIGGERS):
        conn.execute(statement, prepare=False)


def add_scoped_catalog_marks(conn) -> None:
    """Catalog ledger step ``supply_scoped_catalog_marks``: the rollups' change marks on catalog tables narrowed to the projects and
    parts a write can reach (:mod:`scoped_marks`), replacing step 20's mark-everything triggers on them. Needs the catalog tables."""

    for statement in (*scoped_marks.FUNCTIONS, *scoped_marks.TRIGGERS):
        conn.execute(statement, prepare=False)


def add_catalogue_failure_state(conn) -> None:
    """The catalogue import's own failure state (catalog ledger step ``supply_catalogue_failure``).

    A catalogue failure used to be kept in ``last_error_code`` like a provider call, so a successful poll erased it.
    These columns hold it apart. The backfill moves a failure recorded by an older build, leaving no such code behind
    for a poll to read as its own. Tests run this after :func:`create_supply_tables`, as the ledger does.
    """

    conn.execute("ALTER TABLE supply_connectors ADD COLUMN IF NOT EXISTS catalogue_failed_at TIMESTAMPTZ", prepare=False)
    conn.execute(
        "ALTER TABLE supply_connectors ADD COLUMN IF NOT EXISTS catalogue_error TEXT NOT NULL DEFAULT ''",
        prepare=False,
    )
    conn.execute(
        "UPDATE supply_connectors SET catalogue_failed_at = last_error_at, last_error_code = '', "
        "last_error_at = NULL WHERE last_error_code = 'catalogue'",
        prepare=False,
    )


def add_saved_bom_checks(conn) -> None:
    """BOM files that were checked and saved (catalog ledger step ``supply_bom_checks``): the lines read from the file, never
    the file, and what each check of them found. Tests run this after :func:`create_supply_tables`, as the ledger does."""

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS supply_bom_checks (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            file_name TEXT NOT NULL DEFAULT '',
            build_quantity INTEGER NOT NULL,
            lines JSONB NOT NULL,
            line_count INTEGER NOT NULL,
            created_by TEXT NOT NULL,
            created_by_name TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL
        );
        CREATE TABLE IF NOT EXISTS supply_bom_check_readings (
            id TEXT PRIMARY KEY,
            check_id TEXT NOT NULL REFERENCES supply_bom_checks(id) ON DELETE CASCADE,
            checked_at TIMESTAMPTZ NOT NULL,
            checked_by TEXT NOT NULL,
            checked_by_name TEXT NOT NULL DEFAULT '',
            request_id TEXT NOT NULL DEFAULT '',
            settled BOOLEAN NOT NULL,
            answer JSONB NOT NULL,
            sources JSONB NOT NULL DEFAULT '{}'::jsonb
        );
        CREATE INDEX IF NOT EXISTS idx_supply_bom_check_readings_check ON supply_bom_check_readings (check_id, checked_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_supply_bom_check_readings_open ON supply_bom_check_readings (check_id) WHERE NOT settled;
        """,
        prepare=False,
    )


def add_delivery_and_project_spares(conn) -> None:
    """What a distributor charges to deliver, and the spares on each project (catalog ledger step ``supply_delivery_and_spares``).

    Spares used to be a workspace setting a project could replace. Each tracked project without its own takes the setting it was
    costed with, and one by package takes the setting's percents; then the setting goes. Tests run this after
    :func:`create_supply_tables`, as the ledger does."""

    from app.services.supply import attrition

    conn.execute("ALTER TABLE supply_connectors ADD COLUMN IF NOT EXISTS delivery_cost NUMERIC(12, 2)", prepare=False)
    conn.execute("ALTER TABLE supply_connectors ADD COLUMN IF NOT EXISTS delivery_free_from NUMERIC(12, 2)", prepare=False)
    row = conn.execute("SELECT value FROM supply_settings WHERE key = 'spares'").fetchone()
    if row is None:
        return
    kept = row["value"]
    by_package = attrition.to_text(attrition.ByPackage(float(kept.get("spares_small_passives", 2)), float(kept.get("spares_others", 0))))
    usual = by_package if kept.get("spares_mode") == "package" else attrition.to_text(float(kept.get("spares_percent", 0)))
    conn.execute("UPDATE supply_tracked_projects SET spares = %s WHERE spares IS NULL", (usual,))
    conn.execute("UPDATE supply_tracked_projects SET spares = %s WHERE spares = 'auto'", (by_package,))
    conn.execute("DELETE FROM supply_settings WHERE key = 'spares'")


def seed(conn) -> None:
    """The usual manufacturer spellings and part-number suffixes in code that the tables do not have yet. A group's head
    is its first spelling. Rows a person changed are kept."""

    from app.services.supply import makers, number_suffixes
    from app.services.supply.identity import alias_key

    for group in makers.default_spellings():
        head = alias_key(group[0])
        for spelling in group:
            text = spelling.title() if spelling.islower() and len(spelling) > 3 else spelling.upper() if len(spelling) <= 3 else spelling
            conn.execute(
                "INSERT INTO supply_maker_seeds (alias_key, group_key, alias_text) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                (alias_key(spelling), head, text),
            )
    for key, kind in number_suffixes.DEFAULTS:
        conn.execute(
            "INSERT INTO supply_number_suffixes (suffix_key, suffix_text, kind) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING", (key, key, kind)
        )
