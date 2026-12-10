"""Analytics endpoints for the JalAlert AI API.

Exposes ``AnalyticsService`` over HTTP. Routes are synchronous so FastAPI runs
them in its thread pool, because the service does blocking CSV and pandas work.

Groundwater levels are in metres below ground level (m bgl); a larger value
means a deeper water level. Missing levels are excluded from the statistics and
are never imputed.

An unknown station key returns HTTP 404. Errors raised by the service or
repository (for example a missing data file or invalid source data) are not
caught here and are left to the application's exception handling.

The router has no prefix; the parent router adds the API version prefix.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, status

from backend.schemas.analytics import (
    AnalyticsOverview,
    GroundwaterLevelStatistics,
    StationAnalytics,
)
from backend.services.analytics_service import AnalyticsService

router = APIRouter(tags=["analytics"])


def get_analytics_service() -> AnalyticsService:
    """Provide an ``AnalyticsService`` for a request (FastAPI dependency)."""
    return AnalyticsService()


@router.get(
    "/analytics/overview",
    response_model=AnalyticsOverview,
    summary="Groundwater dataset overview",
    description=(
        "Returns dataset-level counts (distinct stations, total, valid and missing "
        "readings) and the date range of all reading records. Valid readings are "
        "those with a groundwater level; missing levels are counted, not imputed."
    ),
)
def get_overview(
    service: Annotated[AnalyticsService, Depends(get_analytics_service)],
) -> AnalyticsOverview:
    """Return the dataset overview."""
    return service.get_overview()


@router.get(
    "/analytics/groundwater-levels",
    response_model=GroundwaterLevelStatistics,
    summary="Groundwater level statistics",
    description=(
        "Returns the mean, minimum and maximum of all valid groundwater levels, in "
        "metres below ground level (m bgl), where a larger value means a deeper "
        "water level. Missing readings are excluded. A statistic is null when "
        "there are no valid readings."
    ),
)
def get_groundwater_level_statistics(
    service: Annotated[AnalyticsService, Depends(get_analytics_service)],
) -> GroundwaterLevelStatistics:
    """Return statistics over all valid groundwater levels."""
    return service.get_level_statistics()


@router.get(
    "/analytics/stations/{station_key}",
    response_model=StationAnalytics,
    summary="Groundwater statistics for one station",
    description=(
        "Returns the reading count and the mean, minimum and maximum groundwater "
        "level (m bgl, larger = deeper) for the station whose station_key exactly "
        "matches the given key. The reading count includes readings with a missing "
        "level; the level statistics exclude them. The key is used as received: "
        "case-sensitive, with no normalisation."
    ),
    responses={
        status.HTTP_404_NOT_FOUND: {"description": "No station has this station_key."},
    },
)
def get_station_analytics(
    station_key: Annotated[str, Path(description="Exact station_key, for example 'AFZALPUR1'.")],
    service: Annotated[AnalyticsService, Depends(get_analytics_service)],
) -> StationAnalytics:
    """Return analytics for a single station, or HTTP 404 if it does not exist."""
    analytics = service.get_station_analytics(station_key)
    if analytics is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No station found with station_key {station_key!r}.",
        )
    return analytics