from typing import Annotated

from fastapi import APIRouter, Depends, Query

from backend.schemas.groundwater import GroundwaterReadingListResponse
from backend.services.groundwater_service import GroundwaterService

router = APIRouter(tags=["groundwater"])


def get_groundwater_service() -> GroundwaterService:
    return GroundwaterService()


@router.get(
    "/groundwater/readings",
    response_model=GroundwaterReadingListResponse,
    summary="List groundwater readings",
    description=(
        "Returns a paginated list of groundwater level readings.\n\n"
        "**Filtering:** `station_key` is optional. When provided, matching is "
        "exact and case-sensitive; no normalization (trimming, case folding, "
        "or other transformation) is applied to the value.\n\n"
        "**Pagination:** Results are paginated using `page` (1-based, minimum 1, "
        "default 1) and `page_size` (between 1 and 100, default 20). Requesting "
        "a page beyond the available results yields an empty page of items.\n\n"
        "**Units:** Groundwater levels are expressed in metres below ground "
        "level (m bgl). Larger values indicate deeper groundwater levels, "
        "i.e. the water table is further below the surface."
    ),
)
def list_groundwater_readings(
    service: Annotated[GroundwaterService, Depends(get_groundwater_service)],
    page: Annotated[
        int,
        Query(ge=1, description="1-based page number."),
    ] = 1,
    page_size: Annotated[
        int,
        Query(ge=1, le=100, description="Number of readings per page (1-100)."),
    ] = 20,
    station_key: Annotated[
        str | None,
        Query(
            description=(
                "Optional station key filter. Exact, case-sensitive match "
                "with no normalization."
            ),
        ),
    ] = None,
) -> GroundwaterReadingListResponse:
    return service.get_readings(
        page=page,
        page_size=page_size,
        station_key=station_key,
    )