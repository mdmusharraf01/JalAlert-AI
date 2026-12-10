
"""Prediction data contracts for the JalAlert AI API.

Response models for the output of ``ml.predict.predict_station()`` and
``ml.predict.predict_next_observation_baseline()``.

Important limitation
--------------------
The estimate is a **historical-mean baseline** (``forecast_method`` is always
``"historical_mean_baseline"``): the mean of a station's earlier readings. It is
an indicative estimate only. It is not a validated machine-learning forecast,
not a water-shortage prediction and not a village-level prediction.
``history_std_m`` is the historical spread of past readings, not a prediction
interval or confidence interval.

Conventions
-----------
* Groundwater levels are in metres below ground level (m bgl). A larger value
  means a deeper water level. Negative values are not rejected.
* Values that are unavailable are ``None``. They are never replaced with zero.
* Infinite and NaN floats are rejected.
* These models are data contracts only. They validate values they are given and
  calculate nothing themselves.
"""

from datetime import date, datetime
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class PredictionResult(BaseModel):
    """Historical-mean baseline estimate for one station.

    ``predicted_level_m_bgl`` is the mean of the station's earlier readings, in
    metres below ground level (larger = deeper). It is present only when
    ``status`` is ``"ok"``. It is not a validated forecast, a water-shortage
    prediction or a village-level prediction.
    """

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    station_id: str = Field(
        min_length=1,
        description="Station identifier (station name plus rounded coordinates), preserved exactly as supplied.",
    )
    latest_observed_date: datetime | None = Field(
        default=None,
        description="Date of the station's latest valid reading; None when the station has no readings.",
    )
    latest_observed_level_m_bgl: float | None = Field(
        default=None,
        description=(
            "Station's latest valid groundwater level in m bgl (larger = deeper); "
            "None when the station has no readings."
        ),
    )
    predicted_level_m_bgl: float | None = Field(
        default=None,
        description=(
            "Historical-mean baseline estimate of the station's next level in m bgl "
            "(larger = deeper). None unless status is 'ok'. Not a validated forecast."
        ),
    )
    observation_count: int = Field(
        ge=0, description="Number of valid historical readings used for this station."
    )
    forecast_method: Literal["historical_mean_baseline"] = Field(
        description="Method used. Always 'historical_mean_baseline': the mean of earlier readings, not a trained model."
    )
    status: Literal["ok", "insufficient_history", "no_history", "unknown_station"] = Field(
        description=(
            "'ok': an estimate is available. 'insufficient_history': too few readings for an estimate. "
            "'no_history': the station has no valid readings. 'unknown_station': the station is not known."
        )
    )
    history_std_m: float | None = Field(
        default=None,
        ge=0,
        description=(
            "Historical spread (standard deviation) of the station's past readings, in metres. "
            "Not a prediction interval or confidence interval. None when unavailable."
        ),
    )
    disclaimer: str = Field(
        min_length=1,
        description="Notice that the value is an indicative historical-mean baseline, not a validated forecast.",
    )

    @field_validator("station_id")
    @classmethod
    def _validate_station_id(cls, value: str) -> str:
        """Reject blank identifiers without modifying valid station IDs."""
        if not value.strip():
            raise ValueError("station_id must not be empty or whitespace only.")
        return value

    @model_validator(mode="after")
    def _check_prediction_matches_status(self) -> Self:
        """Require a prediction exactly when ``status`` is ``"ok"``."""
        if self.status == "ok" and self.predicted_level_m_bgl is None:
            raise ValueError("predicted_level_m_bgl is required when status is 'ok'.")
        if self.status != "ok" and self.predicted_level_m_bgl is not None:
            raise ValueError("predicted_level_m_bgl must be None unless status is 'ok'.")
        return self

    @model_validator(mode="after")
    def _check_count_matches_status(self) -> Self:
        """Require ``observation_count`` to be consistent with ``status``.

        ``"ok"`` and ``"insufficient_history"`` need at least one reading;
        ``"no_history"`` and ``"unknown_station"`` need exactly zero.
        """
        if self.status in ("ok", "insufficient_history") and self.observation_count < 1:
            raise ValueError(f"observation_count must be at least 1 when status is '{self.status}'.")
        if self.status in ("no_history", "unknown_station") and self.observation_count != 0:
            raise ValueError(f"observation_count must be 0 when status is '{self.status}'.")
        return self

    @model_validator(mode="after")
    def _check_latest_observation_matches_count(self) -> Self:
        """Require the latest observation fields to be present exactly when there are readings."""
        latest = (self.latest_observed_date, self.latest_observed_level_m_bgl)
        if self.observation_count == 0 and any(v is not None for v in latest):
            raise ValueError(
                "latest_observed_date and latest_observed_level_m_bgl must be None when observation_count is 0."
            )
        if self.observation_count > 0 and any(v is None for v in latest):
            raise ValueError(
                "latest_observed_date and latest_observed_level_m_bgl are required when observation_count > 0."
            )
        return self


class PredictionResponse(BaseModel):
    """Response envelope for one station's historical-mean baseline estimate."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    success: bool = Field(default=True, description="Whether the request succeeded.")
    message: str = Field(description="Human-readable summary of the result.")
    data: PredictionResult = Field(
        description="Historical-mean baseline estimate for the station. Not a validated forecast."
    )


class PredictionListResponse(BaseModel):
    """Response envelope for historical-mean baseline estimates of several stations."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    success: bool = Field(default=True, description="Whether the request succeeded.")
    message: str = Field(description="Human-readable summary of the result.")
    data: list[PredictionResult] = Field(
        description="Historical-mean baseline estimates, one per station. Not validated forecasts."
    )
    as_of_date: date | None = Field(
        default=None,
        description="Only readings on or before this date were used; None when no cut-off was applied.",
    )
    min_history: int = Field(
        ge=1,
        description="Minimum number of valid readings a station needs to receive an estimate.",
    )
