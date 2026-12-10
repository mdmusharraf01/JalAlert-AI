"""Service layer for historical-mean baseline estimates.

Combines ``GroundwaterRepository`` (data access) with
``ml.predict.predict_next_observation_baseline`` (the only place the estimate is
calculated) and returns validated Pydantic response models.

The estimate is the mean of a station's earlier readings. It is not a validated
forecast, a water-shortage prediction or a village-level prediction.
"""

from datetime import date, datetime
from typing import Any

import pandas as pd

from backend.repositories.groundwater_repository import GroundwaterRepository
from backend.schemas.prediction import (
    PredictionListResponse,
    PredictionResponse,
    PredictionResult,
)
from ml.predict import DEFAULT_MIN_HISTORY, predict_next_observation_baseline


def _float_or_none(value: Any) -> float | None:
    """Return a Python float, or ``None`` if the value is missing (NaN/NaT/None)."""
    return None if pd.isna(value) else float(value)


def _datetime_or_none(value: Any) -> datetime | None:
    """Return a Python ``datetime``, or ``None`` if the value is missing (NaT/None)."""
    return None if pd.isna(value) else pd.Timestamp(value).to_pydatetime()


class PredictionService:
    """Builds station prediction responses from the groundwater readings."""

    def __init__(self, repository: GroundwaterRepository | None = None) -> None:
        """Store the repository, creating a default ``GroundwaterRepository`` if none is given."""
        self.repository: GroundwaterRepository = (
            repository if repository is not None else GroundwaterRepository()
        )

    @staticmethod
    def _to_results(result: pd.DataFrame) -> list[PredictionResult]:
        """Convert the ML output rows into validated ``PredictionResult`` models.

        Missing values become ``None`` (never 0) and NumPy/pandas scalars become
        Python-native values. Station IDs are passed through unchanged.
        """
        disclaimer: str = result.attrs["disclaimer"]
        return [
            PredictionResult(
                station_id=str(row["station_id"]),
                latest_observed_date=_datetime_or_none(row["latest_observed_date"]),
                latest_observed_level_m_bgl=_float_or_none(row["latest_observed_level_m_bgl"]),
                predicted_level_m_bgl=_float_or_none(row["predicted_level_m_bgl"]),
                observation_count=int(row["observation_count"]),
                forecast_method=row["forecast_method"],
                status=row["status"],
                history_std_m=_float_or_none(row["history_std_m"]),
                disclaimer=disclaimer,
            )
            for row in result.to_dict(orient="records")
        ]

    def get_predictions(
        self, as_of_date: date | None = None, min_history: int = DEFAULT_MIN_HISTORY
    ) -> PredictionListResponse:
        """Return historical-mean baseline estimates for every station.

        Args:
            as_of_date: If given, only readings on or before this date are used.
            min_history: Minimum number of valid readings needed for an estimate.

        Raises:
            ValueError: If ``as_of_date`` or ``min_history`` is invalid (raised by
                ``ml.predict``), or if the data fails schema validation.
        """
        readings = self.repository.get_all_readings()
        result = predict_next_observation_baseline(
            readings, as_of_date=as_of_date, min_history=min_history
        )
        stations = self._to_results(result)
        applied_as_of = result.attrs["as_of_date"]  # normalised by ml.predict, or None
        return PredictionListResponse(
            message=f"Historical-mean baseline estimates for {len(stations)} stations.",
            data=stations,
            as_of_date=None if applied_as_of is None else date.fromisoformat(applied_as_of),
            min_history=result.attrs["min_history"],
        )

    def get_station_prediction(
        self,
        station_id: str,
        as_of_date: date | None = None,
        min_history: int = DEFAULT_MIN_HISTORY,
    ) -> PredictionResponse:
        """Return the historical-mean baseline estimate for one station.

        An unknown ``station_id`` is not an error here: the result has status
        ``"unknown_station"``. The station ID is used exactly as given.

        Raises:
            TypeError: If ``station_id`` is not a string.
            ValueError: If ``station_id`` is empty or whitespace only, if
                ``as_of_date`` or ``min_history`` is invalid, or if the data fails
                schema validation.
        """
        if not isinstance(station_id, str):
            raise TypeError(f"station_id must be a string, got {type(station_id).__name__}.")
        if not station_id.strip():
            raise ValueError("station_id must not be empty or whitespace only.")

        readings = self.repository.get_all_readings()
        result = predict_next_observation_baseline(
            readings,
            as_of_date=as_of_date,
            min_history=min_history,
            station_ids=[station_id],
        )
        stations = self._to_results(result)
        if len(stations) != 1:
            raise ValueError(f"Expected exactly one prediction row, got {len(stations)}.")
        return PredictionResponse(
            message="Historical-mean baseline estimate for the requested station.",
            data=stations[0],
        )