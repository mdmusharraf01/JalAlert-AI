"""Service layer for groundwater readings.

Returns pages of individual groundwater readings from ``GroundwaterRepository``
as ``GroundwaterReadingListResponse``, optionally filtered by exact
``station_key``. Source values are passed through unchanged: nothing is
imputed, aggregated, forecast or normalised, and the repository's DataFrame is
never modified.

Groundwater levels are in metres below ground level (m bgl); a larger value
means a deeper water level.

Repository errors and Pydantic validation errors are not caught here and
propagate to the caller.
"""

import math
from typing import Any

import numpy as np
import pandas as pd

from backend.repositories.groundwater_repository import GroundwaterRepository
from backend.schemas.common import PaginationMeta
from backend.schemas.groundwater import GroundwaterReading, GroundwaterReadingListResponse

DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 100

# CSV column -> GroundwaterReading field. The repository's derived ``station_id``
# is deliberately not part of this mapping.
_COLUMN_MAP = {
    "SlNo": "sl_no",
    "Station": "station",
    "Agency": "agency",
    "State LGD Code": "state_lgd_code",
    "State": "state",
    "District LGD Code": "district_lgd_code",
    "District": "district",
    "Tehsil": "tehsil",
    "Block": "block",
    "Village": "village",
    "Latitude": "latitude",
    "Longitude": "longitude",
    "record_date": "record_date",
    "groundwater_level_m_bgl": "groundwater_level_m_bgl",
    "RL_MSL": "rl_msl",
    "station_key": "station_key",
    "village_key": "village_key",
}
_STATION_KEY_COLUMN = "station_key"


def _to_native(value: Any) -> Any:
    """Convert one pandas/NumPy value to a Python-native value.

    Missing values (NaN, NaT, None, pd.NA) become ``None``. Timestamps become
    ``datetime``, and NumPy scalars become Python scalars. Valid zero and
    negative numbers are returned unchanged.
    """
    if pd.isna(value):
        return None
    if isinstance(value, pd.Timestamp):
        return value.to_pydatetime()
    if isinstance(value, np.generic):
        return value.item()
    return value


class GroundwaterService:
    """Builds paginated groundwater reading responses."""

    def __init__(self, repository: GroundwaterRepository | None = None) -> None:
        """Store the repository, creating a default ``GroundwaterRepository`` if none is given."""
        self.repository: GroundwaterRepository = (
            repository if repository is not None else GroundwaterRepository()
        )

    def get_readings(
        self,
        page: int = 1,
        page_size: int = DEFAULT_PAGE_SIZE,
        station_key: str | None = None,
    ) -> GroundwaterReadingListResponse:
        """Return one page of groundwater readings with pagination metadata.

        Pages are 1-based and readings keep their source order. If
        ``station_key`` is given, only readings whose ``station_key`` exactly
        equals it (case-sensitive, no normalisation) are included; the filter is
        applied before pagination. ``total_records`` counts the matching
        readings before pagination, and ``total_pages`` is
        ``ceil(total_records / page_size)`` (0 when nothing matches). A page
        beyond the last one returns an empty ``readings`` list with accurate
        metadata.

        Note that ``station_key`` is the source's normalised name key and is not
        guaranteed to identify a single physical station.

        Raises:
            TypeError: If ``page``, ``page_size`` or ``station_key`` has the wrong type
                (``bool`` is rejected for the integers).
            ValueError: If ``page`` is below 1, ``page_size`` is outside 1 to 100,
                ``station_key`` is empty or whitespace only, or the readings data lacks
                required columns. Repository errors and Pydantic validation errors
                also propagate.
            FileNotFoundError: If the readings file is missing (from the repository).
        """
        for name, value in (("page", page), ("page_size", page_size)):
            if isinstance(value, bool) or not isinstance(value, int):
                raise TypeError(f"{name} must be an integer, got {type(value).__name__}.")
        if page < 1:
            raise ValueError(f"page must be at least 1, got {page}.")
        if not 1 <= page_size <= MAX_PAGE_SIZE:
            raise ValueError(f"page_size must be between 1 and {MAX_PAGE_SIZE}, got {page_size}.")
        if station_key is not None:
            if not isinstance(station_key, str):
                raise TypeError(f"station_key must be a string, got {type(station_key).__name__}.")
            if not station_key.strip():
                raise ValueError("station_key must not be empty or whitespace only.")

        readings = self.repository.get_all_readings()

        missing = [column for column in _COLUMN_MAP if column not in readings.columns]
        if missing:
            raise ValueError(f"The readings data is missing required columns: {', '.join(missing)}")

        # Boolean-mask indexing returns a new frame; the repository's frame is not modified.
        if station_key is not None:
            readings = readings[readings[_STATION_KEY_COLUMN] == station_key]

        total_records = int(len(readings))
        start = (page - 1) * page_size
        selected = readings.iloc[start : start + page_size][list(_COLUMN_MAP)]

        items = [
            GroundwaterReading(
                **{_COLUMN_MAP[column]: _to_native(value) for column, value in record.items()}
            )
            for record in selected.to_dict(orient="records")
        ]

        return GroundwaterReadingListResponse(
            readings=items,
            pagination=PaginationMeta(
                page=page,
                page_size=page_size,
                total_records=total_records,
                total_pages=math.ceil(total_records / page_size),
            ),
        )