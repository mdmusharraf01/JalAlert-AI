"""Analytics data contracts for the JalAlert AI API.

Response models for dataset-level and station-level groundwater analytics:

* ``AnalyticsOverview``: record and station counts and the observation date range.
* ``GroundwaterLevelStatistics``: mean, minimum and maximum groundwater level.
* ``StationAnalytics``: reading count and level statistics for one station.

Conventions
-----------
* Groundwater levels are in metres below ground level (m bgl). A larger value
  means a deeper water level. Negative values are not rejected.
* Statistics that cannot be determined from the data are ``None``. They are
  never replaced with zero or any other fabricated value.
* Infinite and NaN floats are rejected.
* These models are data contracts only. They validate values they are given and
  calculate nothing themselves.
"""

from datetime import datetime
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def _check_level_ordering(
    minimum: float | None, mean: float | None, maximum: float | None
) -> None:
    """Raise ``ValueError`` unless ``minimum <= mean <= maximum``.

    The check applies only when all three statistics are present; if any is
    ``None`` there is nothing to compare and the values are accepted as given.
    """
    if minimum is None or mean is None or maximum is None:
        return
    if not (minimum <= mean <= maximum):
        raise ValueError(
            "levels must satisfy min_level_m_bgl <= mean_level_m_bgl <= max_level_m_bgl."
        )


class AnalyticsOverview(BaseModel):
    """Dataset-level counts and observation date range.

    ``valid_readings`` are observations with a groundwater level;
    ``missing_readings`` are observations whose level is missing in the source.
    The two must add up to ``total_readings``. When both observation timestamps
    are present, ``first_observation`` must not be later than ``last_observation``.
    """

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    total_stations: int = Field(ge=0, description="Number of distinct monitoring stations.")
    total_readings: int = Field(ge=0, description="Total number of reading records.")
    valid_readings: int = Field(
        ge=0, description="Number of records that have a groundwater level (m bgl)."
    )
    missing_readings: int = Field(
        ge=0, description="Number of records whose groundwater level (m bgl) is missing."
    )
    first_observation: datetime | None = Field(
        default=None,
        description="Date and time of the earliest observation; None when it cannot be determined.",
    )
    last_observation: datetime | None = Field(
        default=None,
        description="Date and time of the latest observation; None when it cannot be determined.",
    )

    @model_validator(mode="after")
    def _check_reading_totals(self) -> Self:
        """Ensure ``valid_readings + missing_readings == total_readings``."""
        if self.valid_readings + self.missing_readings != self.total_readings:
            raise ValueError("valid_readings + missing_readings must equal total_readings.")
        return self

    @model_validator(mode="after")
    def _check_observation_order(self) -> Self:
        """When both timestamps are present, ensure ``first_observation <= last_observation``."""
        if self.first_observation is None or self.last_observation is None:
            return self
        try:
            out_of_order = self.first_observation > self.last_observation
        except TypeError:  # one timestamp is timezone-aware and the other is naive
            raise ValueError(
                "first_observation and last_observation must both be timezone-aware or both timezone-naive."
            ) from None
        if out_of_order:
            raise ValueError("first_observation must not be later than last_observation.")
        return self


class GroundwaterLevelStatistics(BaseModel):
    """Summary statistics of groundwater level.

    Levels are in metres below ground level (m bgl): a larger value means a
    deeper water level. Each statistic is ``None`` when it cannot be determined
    from the data.
    """

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    mean_level_m_bgl: float | None = Field(
        default=None,
        description="Mean groundwater level in m bgl (larger = deeper); None when unavailable.",
    )
    min_level_m_bgl: float | None = Field(
        default=None,
        description="Minimum (shallowest) groundwater level in m bgl; None when unavailable.",
    )
    max_level_m_bgl: float | None = Field(
        default=None,
        description="Maximum (deepest) groundwater level in m bgl; None when unavailable.",
    )
    unit: Literal["m bgl"] = Field(
        default="m bgl",
        description="Unit of the level statistics: metres below ground level. Always 'm bgl'.",
    )

    @model_validator(mode="after")
    def _check_level_ordering(self) -> Self:
        """When all three statistics are present, require min <= mean <= max."""
        _check_level_ordering(self.min_level_m_bgl, self.mean_level_m_bgl, self.max_level_m_bgl)
        return self


class StationAnalytics(BaseModel):
    """Reading count and groundwater level statistics for one station.

    Levels are in metres below ground level (m bgl): a larger value means a
    deeper water level. Each statistic is ``None`` when it cannot be determined.
    """

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    station_key: str = Field(min_length=1, description="Normalised station key identifying the station.")
    reading_count: int = Field(ge=0, description="Number of readings for the station.")
    mean_level_m_bgl: float | None = Field(
        default=None,
        description="Mean groundwater level in m bgl (larger = deeper); None when unavailable.",
    )
    min_level_m_bgl: float | None = Field(
        default=None,
        description="Minimum (shallowest) groundwater level in m bgl; None when unavailable.",
    )
    max_level_m_bgl: float | None = Field(
        default=None,
        description="Maximum (deepest) groundwater level in m bgl; None when unavailable.",
    )

    @field_validator("station_key")
    @classmethod
    def _strip_station_key(cls, value: str) -> str:
        """Strip surrounding whitespace and reject a key that is empty afterwards."""
        stripped = value.strip()
        if not stripped:
            raise ValueError("station_key must not be empty or whitespace only.")
        return stripped

    @model_validator(mode="after")
    def _check_level_ordering(self) -> Self:
        """When all three statistics are present, require min <= mean <= max."""
        _check_level_ordering(self.min_level_m_bgl, self.mean_level_m_bgl, self.max_level_m_bgl)
        return self