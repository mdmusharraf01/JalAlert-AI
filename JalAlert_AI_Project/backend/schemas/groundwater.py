"""Groundwater data contracts for the JalAlert AI API.

Pydantic v2 models that describe the cleaned Kalaburagi groundwater data:

* ``GroundwaterReading``: one observation from
  ``data/cleaned/kalaburagi_groundwater_clean.csv``.
* ``GroundwaterStationSummary``: one station's aggregated statistics from
  ``data/cleaned/kalaburagi_groundwater_station_summary.csv``.
* ``GroundwaterReadingListResponse``: a page of readings with pagination metadata.

Conventions
-----------
* Groundwater levels are in metres below ground level (m bgl). A larger value
  means a deeper water level. Negative values are not rejected.
* Values missing in the source are represented as ``None``. They are never
  converted to zero, an empty string or any other substitute.
* Timestamps must be timezone-naive ``datetime`` values (the source has no
  time zone). Timezone-aware values are rejected.
* Infinite and NaN floats are rejected.
* These models are data contracts and validation only. They perform no file
  access, calculations on collections, or forecasting.
"""

from datetime import datetime
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from backend.schemas.common import PaginationMeta


def _require_naive(value: datetime) -> datetime:
    """Return ``value`` unchanged if it is timezone-naive, otherwise raise ``ValueError``."""
    if value.utcoffset() is not None:
        raise ValueError("datetime must be timezone-naive (no UTC offset or time zone).")
    return value


class GroundwaterReading(BaseModel):
    """A single groundwater level observation at one monitoring station.

    Source: ``kalaburagi_groundwater_clean.csv`` (one row per observation).
    Block, village, groundwater level, RL_MSL and village key can be missing in
    the source and are then ``None``.
    """

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    sl_no: int = Field(gt=0, description="Serial number of the record in the source (positive integer).")
    station: str = Field(min_length=1, description="Monitoring station name. Not unique on its own.")
    agency: str = Field(min_length=1, description="Agency that operates the station.")
    state_lgd_code: int = Field(description="Local Government Directory (LGD) code of the state.")
    state: str = Field(min_length=1, description="State name.")
    district_lgd_code: int = Field(description="Local Government Directory (LGD) code of the district.")
    district: str = Field(min_length=1, description="District name.")
    tehsil: str = Field(min_length=1, description="Tehsil (taluk) name.")
    block: str | None = Field(default=None, description="Block name; None when missing in the source.")
    village: str | None = Field(default=None, description="Village name; None when missing in the source.")
    latitude: float = Field(ge=-90, le=90, description="Station latitude in decimal degrees (-90 to 90).")
    longitude: float = Field(ge=-180, le=180, description="Station longitude in decimal degrees (-180 to 180).")
    record_date: datetime = Field(description="Date and time of the observation (timezone-naive).")
    groundwater_level_m_bgl: float | None = Field(
        default=None,
        description=(
            "Groundwater level in metres below ground level (m bgl); a larger value means a "
            "deeper water level. None when the reading is missing. Not restricted to non-negative values."
        ),
    )
    rl_msl: float | None = Field(
        default=None,
        description="Reduced level relative to mean sea level (RL_MSL); None when missing in the source.",
    )
    station_key: str = Field(min_length=1, description="Normalised station key from the source.")
    village_key: str | None = Field(
        default=None, description="Normalised village key; None when the village is missing."
    )

    @field_validator("record_date")
    @classmethod
    def _record_date_is_naive(cls, value: datetime) -> datetime:
        """Reject timezone-aware ``record_date`` values."""
        return _require_naive(value)


class GroundwaterStationSummary(BaseModel):
    """Aggregated groundwater statistics for one monitoring station.

    Source: ``kalaburagi_groundwater_station_summary.csv`` (one row per station).
    All level statistics are in metres below ground level (m bgl), where a larger
    value means a deeper water level. The village can be missing and is then ``None``.
    """

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    station_key: str = Field(min_length=1, description="Normalised station key from the source.")
    station: str = Field(min_length=1, description="Monitoring station name.")
    village: str | None = Field(default=None, description="Village name; None when missing in the source.")
    latitude: float = Field(ge=-90, le=90, description="Station latitude in decimal degrees (-90 to 90).")
    longitude: float = Field(ge=-180, le=180, description="Station longitude in decimal degrees (-180 to 180).")
    reading_count: int = Field(gt=0, description="Number of readings included in the statistics (positive integer).")
    first_reading: datetime = Field(
        description="Date and time of the station's earliest reading (timezone-naive)."
    )
    last_reading: datetime = Field(
        description="Date and time of the station's latest reading (timezone-naive)."
    )
    mean_level_m_bgl: float = Field(
        description="Mean groundwater level in metres below ground level (m bgl); larger means deeper."
    )
    min_level_m_bgl: float = Field(
        description="Minimum (shallowest) recorded groundwater level in m bgl."
    )
    max_level_m_bgl: float = Field(
        description="Maximum (deepest) recorded groundwater level in m bgl."
    )

    @field_validator("first_reading", "last_reading")
    @classmethod
    def _reading_dates_are_naive(cls, value: datetime) -> datetime:
        """Reject timezone-aware ``first_reading`` and ``last_reading`` values."""
        return _require_naive(value)

    @model_validator(mode="after")
    def _check_reading_dates(self) -> Self:
        """Ensure ``first_reading`` is not later than ``last_reading``."""
        if self.first_reading > self.last_reading:
            raise ValueError("first_reading must not be later than last_reading.")
        return self

    @model_validator(mode="after")
    def _check_level_ordering(self) -> Self:
        """Ensure ``min_level_m_bgl <= mean_level_m_bgl <= max_level_m_bgl`` (strict comparison)."""
        if not (self.min_level_m_bgl <= self.mean_level_m_bgl <= self.max_level_m_bgl):
            raise ValueError(
                "levels must satisfy min_level_m_bgl <= mean_level_m_bgl <= max_level_m_bgl."
            )
        return self


class GroundwaterReadingListResponse(BaseModel):
    """A page of groundwater readings.

    Carries the readings on the requested page together with the pagination
    information that describes that page. Readings keep their source values,
    including ``None`` for values that are missing.
    """

    model_config = ConfigDict(extra="forbid")

    readings: list[GroundwaterReading] = Field(
        description="Groundwater readings on the requested page."
    )
    pagination: PaginationMeta = Field(
        description="Pagination information for the returned page."
    )