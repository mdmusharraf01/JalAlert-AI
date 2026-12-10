"""Service layer for monitoring station data.

Combines ``StationRepository`` (CSV access and schema validation) with
pagination and response construction. Station values are passed through exactly
as the repository returns them: nothing is recalculated, imputed or normalised.

Repository errors (such as ``FileNotFoundError`` or ``ValueError`` for invalid
source data) are not caught here. They propagate to the caller.
"""

import math

from backend.repositories.station_repository import StationRepository
from backend.schemas.common import PaginationMeta
from backend.schemas.station import StationDetail, StationListResponse

DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 100


class StationService:
    """Builds station list and station detail responses."""

    def __init__(self, repository: StationRepository | None = None) -> None:
        """Store the repository, creating a default ``StationRepository`` if none is given."""
        self.repository: StationRepository = (
            repository if repository is not None else StationRepository()
        )

    def get_stations(
        self, page: int = 1, page_size: int = DEFAULT_PAGE_SIZE
    ) -> StationListResponse:
        """Return one page of station summaries with pagination metadata.

        Pages are 1-based. ``total_records`` counts all stations before
        pagination, and ``total_pages`` is ``ceil(total_records / page_size)``
        (0 when there are no stations). A page beyond the last one returns an
        empty ``stations`` list with accurate metadata. Invalid inputs are
        rejected, never clamped.

        Raises:
            TypeError: If ``page`` or ``page_size`` is not an integer.
            ValueError: If ``page`` is below 1 or ``page_size`` is outside 1 to 100.
            FileNotFoundError: If the station summary file is missing (from the repository).
            ValueError: If the station summary data is invalid (from the repository).
        """
        for name, value in (("page", page), ("page_size", page_size)):
            if isinstance(value, bool) or not isinstance(value, int):
                raise TypeError(f"{name} must be an integer, got {type(value).__name__}.")
        if page < 1:
            raise ValueError(f"page must be at least 1, got {page}.")
        if not 1 <= page_size <= MAX_PAGE_SIZE:
            raise ValueError(f"page_size must be between 1 and {MAX_PAGE_SIZE}, got {page_size}.")

        stations = self.repository.get_all_stations()
        total_records = len(stations)
        start = (page - 1) * page_size
        return StationListResponse(
            stations=stations[start : start + page_size],
            pagination=PaginationMeta(
                page=page,
                page_size=page_size,
                total_records=total_records,
                total_pages=math.ceil(total_records / page_size),
            ),
        )

    def get_station_by_key(self, station_key: str) -> StationDetail | None:
        """Return the station whose ``station_key`` exactly equals the given key.

        The key is matched exactly as given (no stripping or case changes).
        Returns ``None`` when no station has this key; no station data is
        fabricated.

        Raises:
            TypeError: If ``station_key`` is not a string (from the repository).
            ValueError: If ``station_key`` is empty or whitespace only, if the key
                matches more than one station, or if the station data is invalid
                (from the repository).
            FileNotFoundError: If the station summary file is missing (from the repository).
        """
        station = self.repository.get_station_by_key(station_key)
        if station is None:
            return None
        return StationDetail(summary=station)