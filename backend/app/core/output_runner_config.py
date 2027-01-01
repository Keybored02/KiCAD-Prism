"""Settings for the output runner, the optional container that runs a workflow's commands.

`Settings` in `app.core.config` inherits it, so these fields read the same way
as the rest. The container itself gets no settings: its limits are in Compose.
"""
from __future__ import annotations

from pydantic import Field
from pydantic_settings import BaseSettings


class OutputRunnerSettings(BaseSettings):
    PRISM_OUTPUT_FILE_MAX_MB: int = Field(
        default=100, ge=1, le=10_000, description="Largest file a workflow step may write, in MB."
    )
    PRISM_OUTPUT_STEP_MAX_MB: int = Field(
        default=200, ge=1, le=10_000, description="Most that is kept of one workflow step's files, in MB."
    )
    PRISM_OUTPUT_STEP_MAX_FILES: int = Field(
        default=2000, ge=1, le=100_000, description="Most files that are kept of one workflow step."
    )
