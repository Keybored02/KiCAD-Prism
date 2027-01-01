"""Request and response models for saved checks of BOM files (``supply_bom_checks``)."""

from __future__ import annotations

from typing import Annotated, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.api.supply_bom_models import SupplyBomLookup, SupplyBomRollup
from app.api.supply_checks_models import CheckProgress
from app.api.supply_models import SupplyModel
from app.services.supply import bom_checks, bom_lookup


class NewBomCheckLine(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str = Field(min_length=1, max_length=200)
    manufacturer: str = Field(default="", max_length=200)
    mpn: str = Field(default="", max_length=200)
    lcsc: str = Field(default="", max_length=14, pattern=r"^(C\d{1,12})?$")
    quantity: int = Field(default=1, ge=1, le=100_000)
    references: list[Annotated[str, Field(max_length=20_000)]] = Field(default_factory=list, max_length=5000)


class NewBomCheck(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=bom_checks.MAX_NAME)
    file_name: str = Field(default="", max_length=255)
    build_quantity: int = Field(ge=1, le=1_000_000)
    lines: list[NewBomCheckLine] = Field(min_length=1, max_length=bom_lookup.MAX_LINES)


class SavedBomLine(SupplyModel):
    key: str
    manufacturer: str
    mpn: str
    lcsc: str
    quantity: int
    references: list[str]


class SavedBomCheckBase(SupplyModel):
    id: str
    name: str
    file_name: str
    build_quantity: int
    line_count: int
    created_by_name: str
    created_at: str


class SavedBomCheck(SavedBomCheckBase):
    """A saved check in the list, with the totals of its last finished reading."""

    checked_at: Optional[str]
    running: bool = Field(description="The distributors are being asked now.")
    rollup: Optional[SupplyBomRollup]
    statuses: dict[str, int] = Field(description="How many lines have each status; a line nothing was found for is unknown.")


class BomCheckReading(SupplyModel):
    id: str
    checked_at: str
    checked_by_name: str
    settled: bool = Field(description="False while the distributors are being asked.")


class BomCheckChange(SupplyModel):
    """One thing that differs from the reading before."""

    what: Literal["found", "status", "lifecycle", "short", "covered", "price", "lead_time"]
    before: str
    after: str
    currency: Optional[str] = None


class BomCheckReadingDetail(BomCheckReading):
    progress: Optional[CheckProgress]
    lookup: SupplyBomLookup
    changes: dict[str, list[BomCheckChange]] = Field(description="By line key; only the lines that changed.")
    compared_to: Optional[str] = Field(description="When the reading it is compared with was taken; null for the first.")


class SavedBomCheckDetail(SavedBomCheckBase):
    can_delete: bool
    lines: list[SavedBomLine]
    readings: list[BomCheckReading] = Field(description="Newest first.")
    reading: BomCheckReadingDetail
