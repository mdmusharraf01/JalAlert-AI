"""Service layer for groundwater analytics.

Computes dataset-level and station-level descriptive statistics from the cleaned
groundwater readings and returns the analytics schemas. Groundwater levels are
in metres below ground level (m bgl); a larger value means a deeper water level.

Missing groundwater levels are excluded from every calculation and are never
imputed or replaced with zero. Source data is not modified, and nothing here
forecasts or predicts.

Repository errors (``FileNotFoundError`` for a missing file, ``ValueError`` for
invalid source data) are not caught here and propagate to the caller.
"""

import pandas as pd

from backend.repositories.groundwater_repository import GroundwaterRepository
from backend.repositories.station_repository import StationRepository
from backend.schemas.analytics import (
    AnalyticsOverview,
    GroundwaterLevelStatistics,
    StationAnalytics,
)

_LEVEL_COLUMN = "groundwater_level_m_bgl"
_DATE_COLUMN = "record_date"
_STATION_ID_COLUMN = "station_id"
_STATION_KEY_COLUMN = "station_key"


def _level_statistics(levels: pd.Series) -> tuple[float | None, float | None, float | None]:
    """Return ``(mean, min, max)`` of the non-missing levels, or three ``None`` if there are none.

    The mean is limited to the range ``[min, max]``. Mathematically a mean cannot
    fall outside that range, but floating-point summation can push it one unit
    in the last place beyond it (for example for identical readings), which the
    schema's strict ordering check would reject. Only that rounding error is
    corrected; no data value is altered.
    """
    valid = levels.dropna()
    if valid.empty:
        return None, None, None
    minimum = float(valid.min())
    maximum = float(valid.max())
    mean = min(max(float(valid.mean()), minimum), maximum)
    return mean, minimum, maximum


class AnalyticsService:
    """Builds analytics responses from the groundwater and station repositories."""

    def __init__(
        self,
        groundwater_repository: GroundwaterRepository | None = None,
        station_repository: StationRepository | None = None,
    ) -> None:
        """Store the repositories, creating default instances for any not supplied."""
        self.groundwater_repository: GroundwaterRepository = (
            groundwater_repository if groundwater_repository is not None else GroundwaterRepository()
        )
        self.station_repository: StationRepository = (
            station_repository if station_repository is not None else StationRepository()
        )

    def get_overview(self) -> AnalyticsOverview:
        """Return dataset-level counts and the observation date range.

        * ``total_stations``: distinct ``station_id`` values (name plus rounded
          coordinates), so the two stations named Mallabad count separately.
        * ``total_readings``: every row in the readings file.
        * ``valid_readings`` / ``missing_readings``: rows with / without a groundwater level.
        * ``first_observation`` / ``last_observation``: earliest and latest
          ``record_date`` across all reading rows, including rows whose
          groundwater level is missing (``None`` if the dataset is empty).

        Raises:
            FileNotFoundError: If the readings file is missing (from the repository).
            ValueError: If the readings data is invalid (from the repository).
        """
        readings = self.groundwater_repository.get_all_readings()

        total_readings = int(len(readings))
        valid_readings = int(readings[_LEVEL_COLUMN].notna().sum())

        earliest = readings[_DATE_COLUMN].min()
        latest = readings[_DATE_COLUMN].max()
        first_observation = None if pd.isna(earliest) else earliest.to_pydatetime()
        last_observation = None if pd.isna(latest) else latest.to_pydatetime()

        return AnalyticsOverview(
            total_stations=int(readings[_STATION_ID_COLUMN].nunique()),
            total_readings=total_readings,
            valid_readings=valid_readings,
            missing_readings=total_readings - valid_readings,
            first_observation=first_observation,
            last_observation=last_observation,
        )

    def get_level_statistics(self) -> GroundwaterLevelStatistics:
        """Return the mean, minimum and maximum of all valid groundwater levels (m bgl).

        Each statistic is ``None`` when there are no valid readings.

        Raises:
            FileNotFoundError: If the readings file is missing (from the repository).
            ValueError: If the readings data is invalid (from the repository).
        """
        readings = self.groundwater_repository.get_all_readings()
        mean, minimum, maximum = _level_statistics(readings[_LEVEL_COLUMN])
        return GroundwaterLevelStatistics(
            mean_level_m_bgl=mean,
            min_level_m_bgl=minimum,
            max_level_m_bgl=maximum,
        )

    def get_station_analytics(self, station_key: str) -> StationAnalytics | None:
        """Return reading count and level statistics for the station with this exact key.

        ``reading_count`` counts every reading row of the station, including rows
        with a missing level. The level statistics (m bgl) use only the valid
        levels and are ``None`` if the station has none. The key is matched
        exactly as given (no stripping or case changes). Returns ``None`` if no
        station has this key.

        Raises:
            TypeError: If ``station_key`` is not a string.
            ValueError: If ``station_key`` is empty or whitespace only; if the
                readings file has no ``station_key`` column; if the key matches
                more than one distinct station in the readings (it would be
                ambiguous); or if a station listed in the station summary has no
                readings. Repository ``ValueError``s for invalid source data
                also propagate.
            FileNotFoundError: If a source file is missing (from a repository).
        """
        if not isinstance(station_key, str):
            raise TypeError(f"station_key must be a string, got {type(station_key).__name__}.")
        if not station_key.strip():
            raise ValueError("station_key must not be empty or whitespace only.")

        station = self.station_repository.get_station_by_key(station_key)
        if station is None:
            return None

        readings = self.groundwater_repository.get_all_readings()
        if _STATION_KEY_COLUMN not in readings.columns:
            raise ValueError(f"The readings data has no '{_STATION_KEY_COLUMN}' column.")

        rows = readings[readings[_STATION_KEY_COLUMN] == station_key]
        if rows.empty:
            raise ValueError(
                f"Station {station_key!r} is in the station summary but has no readings."
            )
        if rows[_STATION_ID_COLUMN].nunique() > 1:
            raise ValueError(
                f"station_key {station_key!r} matches more than one station in the readings; "
                "it does not identify a single station."
            )

        mean, minimum, maximum = _level_statistics(rows[_LEVEL_COLUMN])
        return StationAnalytics(
            station_key=station.station_key,
            reading_count=int(len(rows)),
            mean_level_m_bgl=mean,
            min_level_m_bgl=minimum,
            max_level_m_bgl=maximum,
        )