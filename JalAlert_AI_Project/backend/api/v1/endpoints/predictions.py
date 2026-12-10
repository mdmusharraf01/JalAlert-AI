"""Prediction endpoints for the JalAlert AI API.

Exposes ``PredictionService`` over HTTP. Routes are synchronous so FastAPI runs
them in its thread pool, because the service does blocking CSV and pandas work.

The values returned are historical-mean baseline estimates. They are not
validated forecasts, water-shortage predictions or village-level predictions.

The router has no prefix; the parent router adds the API version prefix.
Errors raised by the service (for example invalid ``as_of_date`` values) are not
caught here and are left to the application's exception handling.
"""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query

from backend.schemas.prediction import PredictionListResponse, PredictionResponse
from backend.services.prediction_service import PredictionService

router = APIRouter(tags=["predictions"])

AsOfDateQuery = Annotated[
    date | None,
    Query(
        description=(
            "Only use readings on or before this date (YYYY-MM-DD). "
            "Omit to use all readings."
        ),
    ),
]
MinHistoryQuery = Annotated[
    int,
    Query(
        ge=1,
        description="Minimum number of valid readings a station needs to receive an estimate.",
    ),
]


def get_prediction_service() -> PredictionService:
    """Provide a ``PredictionService`` for a request (FastAPI dependency)."""
    return PredictionService()


@router.get(
    "/predictions",
    response_model=PredictionListResponse,
    summary="Historical-mean baseline estimates for all stations",
    description=(
        "Returns one historical-mean baseline estimate per station: the mean of the "
        "station's earlier readings, in metres below ground level (m bgl). Stations "
        "with too few readings get no estimate. This is not a validated forecast, "
        "a water-shortage prediction or a village-level prediction."
    ),
)
def list_predictions(
    service: Annotated[PredictionService, Depends(get_prediction_service)],
    as_of_date: AsOfDateQuery = None,
    min_history: MinHistoryQuery = 5,
) -> PredictionListResponse:
    """Return baseline estimates for every station."""
    return service.get_predictions(as_of_date=as_of_date, min_history=min_history)


@router.get(
    "/predictions/{station_id}",
    response_model=PredictionResponse,
    summary="Historical-mean baseline estimate for one station",
    description=(
        "Returns the historical-mean baseline estimate for one station. The station ID "
        "is the station name plus rounded coordinates, for example "
        "'Name (17.1234, 76.5678)', and must be URL-encoded. It is used exactly as "
        "received. An unknown station ID returns status 'unknown_station' rather than "
        "an error. This is not a validated forecast."
    ),
)
def get_station_prediction(
    station_id: Annotated[
        str,
        Path(description="Exact station ID (URL-encoded), as returned by the predictions list."),
    ],
    service: Annotated[PredictionService, Depends(get_prediction_service)],
    as_of_date: AsOfDateQuery = None,
    min_history: MinHistoryQuery = 5,
) -> PredictionResponse:
    """Return the baseline estimate for a single station."""
    return service.get_station_prediction(
        station_id=station_id, as_of_date=as_of_date, min_history=min_history
    )