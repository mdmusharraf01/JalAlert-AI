
"""Permanent regression tests for StationService."""

from datetime import datetime
from math import ceil
from unittest.mock import Mock

import pytest

from backend.schemas.groundwater import GroundwaterStationSummary
from backend.schemas.station import StationDetail, StationListResponse
from backend.services.station_service import (
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
    StationService,
)


def make_station(
    station_key: str = "AFZALPUR1",
    station: str = "Afzalpur",
    village: str | None = "Afzalpur",
    reading_count: int = 10,
) -> GroundwaterStationSummary:
    """Create a valid station summary for isolated service tests."""
    return GroundwaterStationSummary(
        station_key=station_key,
        station=station,
        village=village,
        latitude=17.2,
        longitude=76.3583,
        reading_count=reading_count,
        first_reading=datetime(2021, 1, 10),
        last_reading=datetime(2024, 8, 25),
        mean_level_m_bgl=5.0,
        min_level_m_bgl=2.0,
        max_level_m_bgl=8.0,
    )


class FakeStationRepository:
    """In-memory repository fake with controllable results and errors."""

    def __init__(
        self,
        stations: list[GroundwaterStationSummary] | None = None,
        list_error: Exception | None = None,
        lookup_error: Exception | None = None,
    ):
        self.stations = stations if stations is not None else []
        self.list_error = list_error
        self.lookup_error = lookup_error
        self.get_all_stations_calls = 0
        self.get_station_by_key_calls: list[str] = []

    def get_all_stations(self) -> list[GroundwaterStationSummary]:
        self.get_all_stations_calls += 1

        if self.list_error is not None:
            raise self.list_error

        return self.stations

    def get_station_by_key(
        self, station_key: str
    ) -> GroundwaterStationSummary | None:
        self.get_station_by_key_calls.append(station_key)

        if self.lookup_error is not None:
            raise self.lookup_error

        if not isinstance(station_key, str):
            raise TypeError(
                f"station_key must be a string, got {type(station_key).__name__}."
            )

        if not station_key.strip():
            raise ValueError(
                "station_key must not be empty or whitespace only."
            )

        matches = [
            station
            for station in self.stations
            if station.station_key == station_key
        ]

        if len(matches) > 1:
            raise ValueError(
                f"station_key {station_key!r} matches {len(matches)} stations."
            )

        return matches[0] if matches else None


def make_service(
    stations: list[GroundwaterStationSummary] | None = None,
    list_error: Exception | None = None,
    lookup_error: Exception | None = None,
):
    repository = FakeStationRepository(
        stations=stations,
        list_error=list_error,
        lookup_error=lookup_error,
    )
    return StationService(repository), repository


# ---------------------------------------------------------------------------
# Construction
# ---------------------------------------------------------------------------


def test_service_accepts_injected_repository():
    repository = FakeStationRepository()
    service = StationService(repository)

    assert service.repository is repository


def test_service_creates_default_repository_when_none_is_given():
    service = StationService()

    from backend.repositories.station_repository import StationRepository

    assert isinstance(service.repository, StationRepository)


# ---------------------------------------------------------------------------
# Station listing and pagination
# ---------------------------------------------------------------------------


def test_get_stations_returns_station_list_response():
    stations = [make_station()]
    service, _ = make_service(stations)

    response = service.get_stations()

    assert isinstance(response, StationListResponse)
    assert response.stations == stations
    assert len(response.stations) == 1


def test_get_stations_uses_default_pagination_values():
    stations = [make_station()]
    service, _ = make_service(stations)

    response = service.get_stations()

    assert response.pagination.page == 1
    assert response.pagination.page_size == DEFAULT_PAGE_SIZE


def test_get_stations_default_page_size_is_twenty():
    assert DEFAULT_PAGE_SIZE == 20


def test_get_stations_maximum_page_size_is_one_hundred():
    assert MAX_PAGE_SIZE == 100


def test_get_stations_returns_first_page():
    stations = [
        make_station(station_key=f"STATION{i}", station=f"Station {i}")
        for i in range(1, 6)
    ]
    service, _ = make_service(stations)

    response = service.get_stations(page=1, page_size=2)

    assert response.stations == stations[:2]
    assert response.pagination.page == 1
    assert response.pagination.page_size == 2


def test_get_stations_returns_middle_page():
    stations = [
        make_station(station_key=f"STATION{i}", station=f"Station {i}")
        for i in range(1, 6)
    ]
    service, _ = make_service(stations)

    response = service.get_stations(page=2, page_size=2)

    assert response.stations == stations[2:4]
    assert response.pagination.page == 2


def test_get_stations_returns_last_partial_page():
    stations = [
        make_station(station_key=f"STATION{i}", station=f"Station {i}")
        for i in range(1, 6)
    ]
    service, _ = make_service(stations)

    response = service.get_stations(page=3, page_size=2)

    assert response.stations == stations[4:]
    assert len(response.stations) == 1
    assert response.pagination.page == 3


def test_get_stations_page_beyond_last_returns_empty_list():
    stations = [make_station()]
    service, _ = make_service(stations)

    response = service.get_stations(page=5, page_size=1)

    assert response.stations == []
    assert response.pagination.page == 5
    assert response.pagination.total_records == 1
    assert response.pagination.total_pages == 1


def test_get_stations_empty_repository_returns_empty_list():
    service, _ = make_service([])

    response = service.get_stations()

    assert response.stations == []
    assert response.pagination.total_records == 0
    assert response.pagination.total_pages == 0


def test_get_stations_empty_repository_has_requested_pagination():
    service, _ = make_service([])

    response = service.get_stations(page=3, page_size=5)

    assert response.pagination.page == 3
    assert response.pagination.page_size == 5
    assert response.pagination.total_records == 0
    assert response.pagination.total_pages == 0


def test_get_stations_total_records_counts_all_stations_before_pagination():
    stations = [
        make_station(station_key=f"STATION{i}", station=f"Station {i}")
        for i in range(1, 8)
    ]
    service, _ = make_service(stations)

    response = service.get_stations(page=2, page_size=3)

    assert len(response.stations) == 3
    assert response.pagination.total_records == 7


@pytest.mark.parametrize(
    ("total_records", "page_size", "expected_pages"),
    [
        (0, 10, 0),
        (1, 10, 1),
        (10, 10, 1),
        (11, 10, 2),
        (20, 10, 2),
        (21, 10, 3),
        (5, 2, 3),
    ],
)
def test_get_stations_calculates_total_pages_correctly(
    total_records, page_size, expected_pages
):
    stations = [
        make_station(station_key=f"STATION{i}", station=f"Station {i}")
        for i in range(total_records)
    ]
    service, _ = make_service(stations)

    response = service.get_stations(page=1, page_size=page_size)

    assert response.pagination.total_pages == expected_pages
    assert response.pagination.total_pages == (
        ceil(total_records / page_size) if total_records else 0
    )


def test_get_stations_preserves_repository_order():
    stations = [
        make_station(station_key="Z", station="Z Station"),
        make_station(station_key="A", station="A Station"),
        make_station(station_key="M", station="M Station"),
    ]
    service, _ = make_service(stations)

    response = service.get_stations(page=1, page_size=10)

    assert response.stations == stations
    assert [item.station_key for item in response.stations] == ["Z", "A", "M"]


def test_get_stations_does_not_modify_repository_list():
    stations = [
        make_station(station_key=f"STATION{i}", station=f"Station {i}")
        for i in range(5)
    ]
    original = stations.copy()
    service, _ = make_service(stations)

    service.get_stations(page=2, page_size=2)

    assert stations == original


def test_get_stations_calls_repository_once():
    service, repository = make_service([make_station()])

    service.get_stations()

    assert repository.get_all_stations_calls == 1


# ---------------------------------------------------------------------------
# Pagination input validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("page", [0, -1, -100])
def test_get_stations_rejects_page_below_one(page):
    service, repository = make_service([make_station()])

    with pytest.raises(ValueError, match="page must be at least 1"):
        service.get_stations(page=page)

    assert repository.get_all_stations_calls == 0


@pytest.mark.parametrize("page_size", [0, -1, 101, 1000])
def test_get_stations_rejects_page_size_outside_allowed_range(page_size):
    service, repository = make_service([make_station()])

    with pytest.raises(ValueError, match="page_size must be between"):
        service.get_stations(page_size=page_size)

    assert repository.get_all_stations_calls == 0


@pytest.mark.parametrize(
    "page",
    [True, False, 1.0, 1.5, "1", None, [], {}],
)
def test_get_stations_rejects_non_integer_page(page):
    service, repository = make_service([make_station()])

    with pytest.raises(TypeError, match="page must be an integer"):
        service.get_stations(page=page)

    assert repository.get_all_stations_calls == 0


@pytest.mark.parametrize(
    "page_size",
    [True, False, 1.0, 1.5, "20", None, [], {}],
)
def test_get_stations_rejects_non_integer_page_size(page_size):
    service, repository = make_service([make_station()])

    with pytest.raises(TypeError, match="page_size must be an integer"):
        service.get_stations(page_size=page_size)

    assert repository.get_all_stations_calls == 0


def test_get_stations_accepts_minimum_page_size():
    stations = [make_station()]
    service, _ = make_service(stations)

    response = service.get_stations(page_size=1)

    assert response.pagination.page_size == 1
    assert response.stations == stations


def test_get_stations_accepts_maximum_page_size():
    stations = [make_station()]
    service, _ = make_service(stations)

    response = service.get_stations(page_size=MAX_PAGE_SIZE)

    assert response.pagination.page_size == MAX_PAGE_SIZE
    assert response.stations == stations


# ---------------------------------------------------------------------------
# Repository errors during listing
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "error",
    [
        FileNotFoundError("station CSV missing"),
        ValueError("invalid station data"),
        RuntimeError("repository failure"),
    ],
)
def test_get_stations_propagates_repository_errors(error):
    service, repository = make_service(list_error=error)

    with pytest.raises(type(error)) as exc_info:
        service.get_stations()

    assert exc_info.value is error
    assert repository.get_all_stations_calls == 1


# ---------------------------------------------------------------------------
# Station lookup
# ---------------------------------------------------------------------------


def test_get_station_by_key_returns_station_detail():
    station = make_station()
    service, _ = make_service([station])

    response = service.get_station_by_key("AFZALPUR1")

    assert isinstance(response, StationDetail)
    assert response.summary == station


def test_get_station_by_key_returns_none_for_unknown_key():
    service, repository = make_service([make_station()])

    response = service.get_station_by_key("UNKNOWN")

    assert response is None
    assert repository.get_station_by_key_calls == ["UNKNOWN"]


def test_get_station_by_key_forwards_exact_key_to_repository():
    service, repository = make_service([make_station()])

    service.get_station_by_key("AFZALPUR1")

    assert repository.get_station_by_key_calls == ["AFZALPUR1"]


def test_get_station_by_key_does_not_change_case_of_key():
    service, repository = make_service([make_station()])

    service.get_station_by_key("afzalpur1")

    assert repository.get_station_by_key_calls == ["afzalpur1"]


def test_get_station_by_key_does_not_strip_whitespace():
    service, repository = make_service([make_station()])

    service.get_station_by_key(" AFZALPUR1 ")

    assert repository.get_station_by_key_calls == [" AFZALPUR1 "]


def test_get_station_by_key_preserves_missing_village():
    station = make_station(village=None)
    service, _ = make_service([station])

    response = service.get_station_by_key(station.station_key)

    assert response is not None
    assert response.summary.village is None


def test_get_station_by_key_preserves_station_statistics():
    station = make_station(reading_count=25)
    service, _ = make_service([station])

    response = service.get_station_by_key(station.station_key)

    assert response is not None
    assert response.summary.reading_count == 25
    assert response.summary.mean_level_m_bgl == 5.0
    assert response.summary.min_level_m_bgl == 2.0
    assert response.summary.max_level_m_bgl == 8.0


def test_get_station_by_key_does_not_fetch_all_stations():
    service, repository = make_service([make_station()])

    service.get_station_by_key("AFZALPUR1")

    assert repository.get_all_stations_calls == 0


# ---------------------------------------------------------------------------
# Lookup validation delegated to repository
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("station_key", [None, 123, 1.5, True, [], {}])
def test_get_station_by_key_propagates_type_error_from_repository(station_key):
    service, repository = make_service()

    with pytest.raises(TypeError, match="station_key must be a string"):
        service.get_station_by_key(station_key)

    assert repository.get_station_by_key_calls == [station_key]


@pytest.mark.parametrize("station_key", ["", " ", "   ", "\t", "\n"])
def test_get_station_by_key_propagates_empty_key_error_from_repository(
    station_key,
):
    service, repository = make_service()

    with pytest.raises(
        ValueError, match="station_key must not be empty or whitespace only"
    ):
        service.get_station_by_key(station_key)

    assert repository.get_station_by_key_calls == [station_key]


def test_get_station_by_key_propagates_ambiguous_key_error():
    station_a = make_station(station="Station A")
    station_b = make_station(station="Station B")
    service, _ = make_service([station_a, station_b])

    with pytest.raises(ValueError, match="matches 2 stations"):
        service.get_station_by_key("AFZALPUR1")


# ---------------------------------------------------------------------------
# Repository errors during lookup
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "error",
    [
        FileNotFoundError("station CSV missing"),
        ValueError("invalid station data"),
        RuntimeError("repository failure"),
        TypeError("invalid repository input"),
    ],
)
def test_get_station_by_key_propagates_repository_errors(error):
    service, repository = make_service(lookup_error=error)

    with pytest.raises(type(error)) as exc_info:
        service.get_station_by_key("AFZALPUR1")

    assert exc_info.value is error
    assert repository.get_station_by_key_calls == ["AFZALPUR1"]


# ---------------------------------------------------------------------------
# Response consistency and repeated calls
# ---------------------------------------------------------------------------


def test_repeated_station_list_calls_return_consistent_results():
    stations = [
        make_station(station_key="A", station="Station A"),
        make_station(station_key="B", station="Station B"),
    ]
    service, repository = make_service(stations)

    first = service.get_stations(page=1, page_size=2)
    second = service.get_stations(page=1, page_size=2)

    assert first == second
    assert repository.get_all_stations_calls == 2


def test_repeated_station_lookup_calls_return_consistent_results():
    station = make_station()
    service, repository = make_service([station])

    first = service.get_station_by_key("AFZALPUR1")
    second = service.get_station_by_key("AFZALPUR1")

    assert first == second
    assert repository.get_station_by_key_calls == [
        "AFZALPUR1",
        "AFZALPUR1",
    ]


def test_station_service_does_not_modify_station_models():
    stations = [
        make_station(station_key="A", station="Station A"),
        make_station(station_key="B", station="Station B"),
    ]
    original = [station.model_dump() for station in stations]
    service, _ = make_service(stations)

    service.get_stations(page=1, page_size=1)
    service.get_station_by_key("A")

    assert [station.model_dump() for station in stations] == original


def test_station_service_does_not_modify_repository_data_after_errors():
    stations = [make_station()]
    original = [station.model_dump() for station in stations]
    service, _ = make_service(stations)

    with pytest.raises(TypeError):
        service.get_station_by_key(123)

    with pytest.raises(ValueError):
        service.get_station_by_key(" ")

    assert [station.model_dump() for station in stations] == original
