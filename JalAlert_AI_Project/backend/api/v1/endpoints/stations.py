"""Station endpoints for the JalAlert AI API.

Exposes ``StationService`` over HTTP. Routes are synchronous so FastAPI runs
them in its thread pool, because the service does blocking CSV and pandas work.

An unknown station key returns HTTP 404. Errors raised by the service or
repository (for example a missing data file or invalid source data) are not
caught here and are left to the application's exception handling.

The router has no prefix; the parent router adds the API version prefix.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status

from backend.schemas.station import StationDetail, StationListResponse
from backend.services.station_service import StationService

router = APIRouter(tags=["stations"])


def get_station_service() -> StationService:
    """Provide a ``StationService`` for a request (FastAPI dependency)."""
    return StationService()


@router.get(
    "/stations",
    response_model=StationListResponse,
    summary="List monitoring stations",
    description=(
        "Returns one page of station summaries (identity, coordinates, reading count, "
        "date range and groundwater level statistics in metres below ground level, "
        "where a larger value means a deeper water level), with pagination metadata. "
        "Pages are 1-based. A page beyond the last one returns an empty list."
    ),
)
def list_stations(
    service: Annotated[StationService, Depends(get_station_service)],
    page: Annotated[int, Query(ge=1, description="Page number (1-based).")] = 1,
    page_size: Annotated[int, Query(ge=1, le=100, description="Stations per page (1 to 100).")] = 20,
) -> StationListResponse:
    """Return one page of station summaries."""
    return service.get_stations(page=page, page_size=page_size)


@router.get(
    "/stations/{station_key}",
    response_model=StationDetail,
    summary="Get one monitoring station",
    description=(
        "Returns the summary of the station whose station_key exactly matches the "
        "given key. The key is used as received: case-sensitive, with no normalisation."
    ),
    responses={
        status.HTTP_404_NOT_FOUND: {"description": "No station has this station_key."},
    },
)
def get_station(
    station_key: Annotated[str, Path(description="Exact station_key, for example 'AFZALPUR1'.")],
    service: Annotated[StationService, Depends(get_station_service)],
) -> StationDetail:
    """Return the summary of a single station, or HTTP 404 if it does not exist."""
    station = service.get_station_by_key(station_key)
    if station is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No station found with station_key {station_key!r}.",
        )
    return station