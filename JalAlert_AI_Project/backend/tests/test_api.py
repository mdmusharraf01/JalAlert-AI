
"""HTTP integration tests for the JalAlert AI FastAPI application."""

from backend.api.v1.endpoints.stations import get_station_service
from backend.schemas.groundwater import GroundwaterStationSummary
from backend.services.station_service import StationService
from datetime import datetime
from types import SimpleNamespace

from backend.api.v1.endpoints.analytics import get_analytics_service
from backend.services.analytics_service import AnalyticsService

from urllib.parse import quote

from backend.api.v1.endpoints.predictions import get_prediction_service
from backend.services.prediction_service import PredictionService

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.api.v1.endpoints.groundwater import get_groundwater_service
from backend.main import app
from backend.services.groundwater_service import GroundwaterService


class FakeGroundwaterRepository:
    """Repository stub providing deterministic API test data."""

    def __init__(self, dataframe: pd.DataFrame) -> None:
        self.dataframe = dataframe

    def get_all_readings(self) -> pd.DataFrame:
        return self.dataframe


def _build_groundwater_frame() -> pd.DataFrame:
    """Build valid source-shaped groundwater records."""

    return pd.DataFrame(
        {
            "SlNo": [1, 2, 3],
            "Station": ["Station A", "Station B", "Station C"],
            "Agency": ["CGWB"] * 3,
            "State LGD Code": [29] * 3,
            "State": ["Karnataka"] * 3,
            "District LGD Code": [572] * 3,
            "District": ["Kalaburagi"] * 3,
            "Tehsil": ["Afzalpur"] * 3,
            "Block": ["Block A", None, "Block C"],
            "Village": ["Village A", "Village B", "Village C"],
            "Latitude": [17.2, 17.3, 17.4],
            "Longitude": [76.3, 76.4, 76.5],
            "record_date": pd.to_datetime(
                ["2024-01-01", "2024-01-02", "2024-01-03"]
            ),
            "groundwater_level_m_bgl": [5.25, np.nan, -1.5],
            "RL_MSL": [900.0, np.nan, 902.0],
            "station_key": ["st-a", "st-b", "st-a"],
            "village_key": ["village-a", "village-b", "village-c"],
        }
    )


@pytest.fixture
def api_client():
    """Provide a TestClient with an isolated groundwater service override."""

    repository = FakeGroundwaterRepository(_build_groundwater_frame())
    service = GroundwaterService(repository=repository)

    dependency = get_groundwater_service
    previous_override = app.dependency_overrides.get(dependency)

    app.dependency_overrides[dependency] = lambda: service

    try:
        with TestClient(app) as client:
            yield client
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(dependency, None)
        else:
            app.dependency_overrides[dependency] = previous_override


# ---------------------------------------------------------------------
# Groundwater HTTP integration tests
# ---------------------------------------------------------------------


def test_groundwater_endpoint_returns_successful_response(api_client):
    response = api_client.get("/api/v1/groundwater/readings")

    assert response.status_code == 200

    body = response.json()

    assert set(body) == {"readings", "pagination"}
    assert len(body["readings"]) == 3


def test_groundwater_endpoint_returns_correct_pagination_metadata(api_client):
    response = api_client.get(
        "/api/v1/groundwater/readings?page=1&page_size=2"
    )

    assert response.status_code == 200

    pagination = response.json()["pagination"]

    assert pagination == {
        "page": 1,
        "page_size": 2,
        "total_records": 3,
        "total_pages": 2,
    }


def test_groundwater_endpoint_returns_requested_page(api_client):
    response = api_client.get(
        "/api/v1/groundwater/readings?page=2&page_size=2"
    )

    assert response.status_code == 200

    body = response.json()

    assert len(body["readings"]) == 1
    assert body["readings"][0]["station_key"] == "st-a"
    assert body["readings"][0]["sl_no"] == 3


def test_groundwater_endpoint_filters_exact_station_key(api_client):
    response = api_client.get(
        "/api/v1/groundwater/readings",
        params={"station_key": "st-a"},
    )

    assert response.status_code == 200

    readings = response.json()["readings"]

    assert len(readings) == 2
    assert all(item["station_key"] == "st-a" for item in readings)


def test_groundwater_endpoint_station_filter_is_case_sensitive(api_client):
    response = api_client.get(
        "/api/v1/groundwater/readings",
        params={"station_key": "ST-A"},
    )

    assert response.status_code == 200

    body = response.json()

    assert body["readings"] == []
    assert body["pagination"]["total_records"] == 0
    assert body["pagination"]["total_pages"] == 0


def test_groundwater_endpoint_preserves_missing_values_as_null(api_client):
    response = api_client.get(
        "/api/v1/groundwater/readings?page=1&page_size=2"
    )

    assert response.status_code == 200

    second_reading = response.json()["readings"][1]

    assert second_reading["groundwater_level_m_bgl"] is None
    assert second_reading["rl_msl"] is None
    assert second_reading["block"] is None


def test_groundwater_endpoint_preserves_negative_levels(api_client):
    response = api_client.get(
        "/api/v1/groundwater/readings?page=2&page_size=2"
    )

    assert response.status_code == 200

    reading = response.json()["readings"][0]

    assert reading["groundwater_level_m_bgl"] == -1.5


def test_groundwater_endpoint_returns_empty_page_beyond_last_page(api_client):
    response = api_client.get(
        "/api/v1/groundwater/readings?page=9&page_size=2"
    )

    assert response.status_code == 200

    body = response.json()

    assert body["readings"] == []
    assert body["pagination"]["page"] == 9
    assert body["pagination"]["total_records"] == 3
    assert body["pagination"]["total_pages"] == 2


@pytest.mark.parametrize(
    "params",
    [
        {"page": 0},
        {"page": -1},
        {"page_size": 0},
        {"page_size": 101},
    ],
)
def test_groundwater_endpoint_rejects_invalid_pagination(api_client, params):
    response = api_client.get(
        "/api/v1/groundwater/readings",
        params=params,
    )

    assert response.status_code == 422


def test_groundwater_endpoint_uses_default_pagination(api_client):
    response = api_client.get("/api/v1/groundwater/readings")

    assert response.status_code == 200

    pagination = response.json()["pagination"]

    assert pagination["page"] == 1
    assert pagination["page_size"] == 20


# ---------------------------------------------------------------------
# Station HTTP integration tests
# ---------------------------------------------------------------------


class FakeStationRepository:
    """Repository stub providing validated station summaries."""

    def __init__(self, stations: list[GroundwaterStationSummary]) -> None:
        self.stations = stations

    def get_all_stations(self) -> list[GroundwaterStationSummary]:
        return self.stations

    def get_station_by_key(
        self, station_key: str
    ) -> GroundwaterStationSummary | None:
        for station in self.stations:
            if station.station_key == station_key:
                return station
        return None


def _build_station_summaries() -> list[GroundwaterStationSummary]:
    """Build deterministic, schema-valid station summaries."""

    return [
        GroundwaterStationSummary(
            station_key="st-a",
            station="Station A",
            village="Village A",
            latitude=17.2,
            longitude=76.3,
            reading_count=10,
            first_reading=datetime(2024, 1, 1),
            last_reading=datetime(2024, 6, 1),
            mean_level_m_bgl=5.0,
            min_level_m_bgl=3.0,
            max_level_m_bgl=7.0,
        ),
        GroundwaterStationSummary(
            station_key="st-b",
            station="Station B",
            village=None,
            latitude=17.3,
            longitude=76.4,
            reading_count=8,
            first_reading=datetime(2024, 2, 1),
            last_reading=datetime(2024, 7, 1),
            mean_level_m_bgl=8.0,
            min_level_m_bgl=6.0,
            max_level_m_bgl=10.0,
        ),
        GroundwaterStationSummary(
            station_key="st-c",
            station="Station C",
            village="Village C",
            latitude=17.4,
            longitude=76.5,
            reading_count=12,
            first_reading=datetime(2024, 3, 1),
            last_reading=datetime(2024, 8, 1),
            mean_level_m_bgl=4.0,
            min_level_m_bgl=2.0,
            max_level_m_bgl=6.0,
        ),
    ]


@pytest.fixture
def station_api_client():
    """Provide a TestClient with an isolated station service override."""

    repository = FakeStationRepository(_build_station_summaries())
    service = StationService(repository=repository)

    dependency = get_station_service
    previous_override = app.dependency_overrides.get(dependency)

    app.dependency_overrides[dependency] = lambda: service

    try:
        with TestClient(app) as client:
            yield client
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(dependency, None)
        else:
            app.dependency_overrides[dependency] = previous_override


def test_station_list_endpoint_returns_successful_response(station_api_client):
    response = station_api_client.get("/api/v1/stations")

    assert response.status_code == 200

    body = response.json()

    assert set(body) == {"stations", "pagination"}
    assert len(body["stations"]) == 3


def test_station_list_endpoint_returns_correct_pagination(station_api_client):
    response = station_api_client.get(
        "/api/v1/stations?page=1&page_size=2"
    )

    assert response.status_code == 200

    body = response.json()

    assert len(body["stations"]) == 2
    assert body["pagination"] == {
        "page": 1,
        "page_size": 2,
        "total_records": 3,
        "total_pages": 2,
    }


def test_station_list_endpoint_returns_requested_page(station_api_client):
    response = station_api_client.get(
        "/api/v1/stations?page=2&page_size=2"
    )

    assert response.status_code == 200

    body = response.json()

    assert len(body["stations"]) == 1
    assert body["stations"][0]["station_key"] == "st-c"


def test_station_list_endpoint_returns_empty_page_beyond_last_page(
    station_api_client,
):
    response = station_api_client.get(
        "/api/v1/stations?page=5&page_size=2"
    )

    assert response.status_code == 200

    body = response.json()

    assert body["stations"] == []
    assert body["pagination"]["page"] == 5
    assert body["pagination"]["total_records"] == 3
    assert body["pagination"]["total_pages"] == 2


def test_station_detail_endpoint_returns_matching_station(station_api_client):
    response = station_api_client.get("/api/v1/stations/st-a")

    assert response.status_code == 200

    body = response.json()

    assert set(body) == {"summary"}
    assert body["summary"]["station_key"] == "st-a"
    assert body["summary"]["station"] == "Station A"
    assert body["summary"]["reading_count"] == 10


def test_station_detail_endpoint_preserves_missing_village(station_api_client):
    response = station_api_client.get("/api/v1/stations/st-b")

    assert response.status_code == 200
    assert response.json()["summary"]["village"] is None


def test_station_detail_endpoint_returns_404_for_unknown_key(
    station_api_client,
):
    response = station_api_client.get("/api/v1/stations/unknown-station")

    assert response.status_code == 404

    body = response.json()

    assert body["success"] is False
    assert body["code"] == "not_found"
    assert body["error"] == (
        "No station found with station_key 'unknown-station'."
    )
    assert body["details"] is None


def test_station_detail_endpoint_uses_exact_case_sensitive_key(
    station_api_client,
):
    response = station_api_client.get("/api/v1/stations/ST-A")

    assert response.status_code == 404


@pytest.mark.parametrize(
    "params",
    [
        {"page": 0},
        {"page": -1},
        {"page_size": 0},
        {"page_size": 101},
    ],
)
def test_station_list_endpoint_rejects_invalid_pagination(
    station_api_client, params
):
    response = station_api_client.get(
        "/api/v1/stations",
        params=params,
    )

    assert response.status_code == 422


def test_station_list_endpoint_uses_default_pagination(station_api_client):
    response = station_api_client.get("/api/v1/stations")

    assert response.status_code == 200

    pagination = response.json()["pagination"]

    assert pagination["page"] == 1
    assert pagination["page_size"] == 20


# ---------------------------------------------------------------------
# Analytics HTTP integration tests
# ---------------------------------------------------------------------


class FakeAnalyticsGroundwaterRepository:
    """Repository stub returning deterministic analytics readings."""

    def __init__(self, dataframe: pd.DataFrame) -> None:
        self.dataframe = dataframe

    def get_all_readings(self) -> pd.DataFrame:
        return self.dataframe


class FakeAnalyticsStationRepository:
    """Repository stub resolving known station keys."""

    def __init__(self, known_keys: tuple[str, ...]) -> None:
        self.known_keys = set(known_keys)

    def get_station_by_key(self, station_key: str):
        if station_key in self.known_keys:
            return SimpleNamespace(station_key=station_key)
        return None


def _build_analytics_frame() -> pd.DataFrame:
    """Build readings containing valid and missing groundwater levels."""

    return pd.DataFrame(
        {
            "station_id": [
                "S1", "S1", "S1", "S2", "S2", "S3", "S3"
            ],
            "station_key": [
                "key-a", "key-a", "key-a",
                "key-b", "key-b",
                "key-c", "key-c",
            ],
            "record_date": pd.to_datetime(
                [
                    "2024-01-01",
                    "2024-01-02",
                    "2024-01-03",
                    "2024-01-04",
                    "2024-01-05",
                    "2023-12-31",
                    "2024-01-06",
                ]
            ),
            "groundwater_level_m_bgl": [
                10.0, np.nan, 20.0, -4.0, 0.0, np.nan, np.nan
            ],
        }
    )


def _build_empty_analytics_frame() -> pd.DataFrame:
    """Build an empty but correctly structured readings DataFrame."""

    return pd.DataFrame(
        {
            "station_id": pd.Series([], dtype=object),
            "station_key": pd.Series([], dtype=object),
            "record_date": pd.Series([], dtype="datetime64[ns]"),
            "groundwater_level_m_bgl": pd.Series([], dtype="float64"),
        }
    )


@pytest.fixture
def analytics_api_client():
    """Provide a TestClient with an isolated analytics service override."""

    groundwater_repository = FakeAnalyticsGroundwaterRepository(
        _build_analytics_frame()
    )
    station_repository = FakeAnalyticsStationRepository(
        ("key-a", "key-b", "key-c")
    )

    service = AnalyticsService(
        groundwater_repository=groundwater_repository,
        station_repository=station_repository,
    )

    dependency = get_analytics_service
    previous_override = app.dependency_overrides.get(dependency)

    app.dependency_overrides[dependency] = lambda: service

    try:
        with TestClient(app) as client:
            yield client
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(dependency, None)
        else:
            app.dependency_overrides[dependency] = previous_override


def test_analytics_overview_endpoint_returns_successful_response(
    analytics_api_client,
):
    response = analytics_api_client.get("/api/v1/analytics/overview")

    assert response.status_code == 200

    body = response.json()

    assert set(body) == {
        "total_stations",
        "total_readings",
        "valid_readings",
        "missing_readings",
        "first_observation",
        "last_observation",
    }


def test_analytics_overview_endpoint_counts_readings_correctly(
    analytics_api_client,
):
    response = analytics_api_client.get("/api/v1/analytics/overview")

    assert response.status_code == 200

    body = response.json()

    assert body["total_stations"] == 3
    assert body["total_readings"] == 7
    assert body["valid_readings"] == 4
    assert body["missing_readings"] == 3


def test_analytics_overview_endpoint_includes_missing_reading_dates(
    analytics_api_client,
):
    response = analytics_api_client.get("/api/v1/analytics/overview")

    assert response.status_code == 200

    body = response.json()

    assert body["first_observation"].startswith("2023-12-31")
    assert body["last_observation"].startswith("2024-01-06")


def test_groundwater_statistics_endpoint_excludes_missing_levels(
    analytics_api_client,
):
    response = analytics_api_client.get(
        "/api/v1/analytics/groundwater-levels"
    )

    assert response.status_code == 200

    body = response.json()

    assert body["mean_level_m_bgl"] == 6.5
    assert body["min_level_m_bgl"] == -4.0
    assert body["max_level_m_bgl"] == 20.0
    assert body["unit"] == "m bgl"


def test_station_analytics_endpoint_returns_correct_statistics(
    analytics_api_client,
):
    response = analytics_api_client.get(
        "/api/v1/analytics/stations/key-a"
    )

    assert response.status_code == 200

    body = response.json()

    assert body == {
        "station_key": "key-a",
        "reading_count": 3,
        "mean_level_m_bgl": 15.0,
        "min_level_m_bgl": 10.0,
        "max_level_m_bgl": 20.0,
    }


def test_station_analytics_endpoint_counts_missing_level_records(
    analytics_api_client,
):
    response = analytics_api_client.get(
        "/api/v1/analytics/stations/key-c"
    )

    assert response.status_code == 200

    body = response.json()

    assert body["reading_count"] == 2
    assert body["mean_level_m_bgl"] is None
    assert body["min_level_m_bgl"] is None
    assert body["max_level_m_bgl"] is None


def test_station_analytics_endpoint_returns_404_for_unknown_key(
    analytics_api_client,
):
    response = analytics_api_client.get(
        "/api/v1/analytics/stations/unknown-key"
    )

    assert response.status_code == 404

    body = response.json()

    assert body["success"] is False
    assert body["code"] == "not_found"
    assert body["error"] == (
        "No station found with station_key 'unknown-key'."
    )
    assert body["details"] is None


def test_station_analytics_endpoint_uses_exact_case_sensitive_key(
    analytics_api_client,
):
    response = analytics_api_client.get(
        "/api/v1/analytics/stations/KEY-A"
    )

    assert response.status_code == 404


def test_groundwater_statistics_endpoint_handles_no_valid_readings():
    service = AnalyticsService(
        groundwater_repository=FakeAnalyticsGroundwaterRepository(
            pd.DataFrame(
                {
                    "station_id": ["S1", "S1"],
                    "station_key": ["key-a", "key-a"],
                    "record_date": pd.to_datetime(
                        ["2024-01-01", "2024-01-02"]
                    ),
                    "groundwater_level_m_bgl": [np.nan, np.nan],
                }
            )
        ),
        station_repository=FakeAnalyticsStationRepository(("key-a",)),
    )

    dependency = get_analytics_service
    previous_override = app.dependency_overrides.get(dependency)
    app.dependency_overrides[dependency] = lambda: service

    try:
        with TestClient(app) as client:
            response = client.get(
                "/api/v1/analytics/groundwater-levels"
            )

        assert response.status_code == 200

        body = response.json()

        assert body["mean_level_m_bgl"] is None
        assert body["min_level_m_bgl"] is None
        assert body["max_level_m_bgl"] is None
        assert body["unit"] == "m bgl"
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(dependency, None)
        else:
            app.dependency_overrides[dependency] = previous_override


def test_analytics_overview_endpoint_handles_empty_dataset():
    service = AnalyticsService(
        groundwater_repository=FakeAnalyticsGroundwaterRepository(
            _build_empty_analytics_frame()
        ),
        station_repository=FakeAnalyticsStationRepository(()),
    )

    dependency = get_analytics_service
    previous_override = app.dependency_overrides.get(dependency)
    app.dependency_overrides[dependency] = lambda: service

    try:
        with TestClient(app) as client:
            response = client.get("/api/v1/analytics/overview")

        assert response.status_code == 200

        body = response.json()

        assert body["total_stations"] == 0
        assert body["total_readings"] == 0
        assert body["valid_readings"] == 0
        assert body["missing_readings"] == 0
        assert body["first_observation"] is None
        assert body["last_observation"] is None
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(dependency, None)
        else:
            app.dependency_overrides[dependency] = previous_override


class FakePredictionRepository:
    """In-memory repository for prediction API integration tests."""

    def __init__(self, dataframe):
        self.dataframe = dataframe.copy()

    def get_all_readings(self):
        return self.dataframe.copy()


def _build_prediction_frame():
    """Three known stations with different history conditions."""
    rows = [
        # Five valid readings: status should be ok with default min_history=5.
        ("Station A", 17.2, 76.3, "2024-01-01", 10.0),
        ("Station A", 17.2, 76.3, "2024-01-02", 12.0),
        ("Station A", 17.2, 76.3, "2024-01-03", 14.0),
        ("Station A", 17.2, 76.3, "2024-01-04", 16.0),
        ("Station A", 17.2, 76.3, "2024-01-05", 18.0),

        # Two valid readings: insufficient history with default threshold.
        ("Station B", 17.3, 76.4, "2024-01-01", 4.0),
        ("Station B", 17.3, 76.4, "2024-01-02", 6.0),

        # Known station, but no valid groundwater levels.
        ("Station C", 17.4, 76.5, "2024-01-01", np.nan),
        ("Station C", 17.4, 76.5, "2024-01-02", np.nan),
    ]

    dataframe = pd.DataFrame(
        rows,
        columns=[
            "Station",
            "Latitude",
            "Longitude",
            "record_date",
            "groundwater_level_m_bgl",
        ],
    )

    dataframe["record_date"] = pd.to_datetime(dataframe["record_date"])
    dataframe["station_id"] = (
        dataframe["Station"]
        + " ("
        + dataframe["Latitude"].round(4).astype(str)
        + ", "
        + dataframe["Longitude"].round(4).astype(str)
        + ")"
    )

    return dataframe


@pytest.fixture
def prediction_api_client():
    """FastAPI client using the real prediction service and ML baseline."""
    repository = FakePredictionRepository(_build_prediction_frame())
    service = PredictionService(repository=repository)

    previous_override = app.dependency_overrides.get(get_prediction_service)
    app.dependency_overrides[get_prediction_service] = lambda: service

    try:
        with TestClient(app) as client:
            yield client
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(get_prediction_service, None)
        else:
            app.dependency_overrides[get_prediction_service] = previous_override


def test_predictions_endpoint_returns_all_station_statuses(prediction_api_client):
    response = prediction_api_client.get("/api/v1/predictions")

    assert response.status_code == 200

    body = response.json()
    assert body["success"] is True
    assert body["as_of_date"] is None
    assert body["min_history"] == 5
    assert len(body["data"]) == 3

    results = {item["station_id"]: item for item in body["data"]}

    assert results["Station A (17.2, 76.3)"]["status"] == "ok"
    assert results["Station B (17.3, 76.4)"]["status"] == "insufficient_history"
    assert results["Station C (17.4, 76.5)"]["status"] == "no_history"


def test_predictions_endpoint_calculates_historical_mean(prediction_api_client):
    response = prediction_api_client.get("/api/v1/predictions")

    assert response.status_code == 200

    station = next(
        item for item in response.json()["data"]
        if item["station_id"] == "Station A (17.2, 76.3)"
    )

    assert station["predicted_level_m_bgl"] == pytest.approx(14.0)
    assert station["latest_observed_level_m_bgl"] == pytest.approx(18.0)
    assert station["observation_count"] == 5
    assert station["forecast_method"] == "historical_mean_baseline"


def test_predictions_endpoint_preserves_disclaimer(prediction_api_client):
    response = prediction_api_client.get("/api/v1/predictions")

    assert response.status_code == 200

    for result in response.json()["data"]:
        assert result["disclaimer"]
        assert "not a validated machine-learning forecast" in result["disclaimer"]


def test_predictions_endpoint_returns_null_estimate_without_enough_history(
    prediction_api_client,
):
    response = prediction_api_client.get("/api/v1/predictions")

    results = {item["station_id"]: item for item in response.json()["data"]}
    station = results["Station B (17.3, 76.4)"]

    assert station["status"] == "insufficient_history"
    assert station["observation_count"] == 2
    assert station["predicted_level_m_bgl"] is None


def test_predictions_endpoint_returns_no_history_for_all_missing_readings(
    prediction_api_client,
):
    response = prediction_api_client.get("/api/v1/predictions")

    results = {item["station_id"]: item for item in response.json()["data"]}
    station = results["Station C (17.4, 76.5)"]

    assert station["status"] == "no_history"
    assert station["observation_count"] == 0
    assert station["latest_observed_date"] is None
    assert station["latest_observed_level_m_bgl"] is None
    assert station["predicted_level_m_bgl"] is None


def test_station_prediction_endpoint_returns_correct_estimate(prediction_api_client):
    station_id = "Station A (17.2, 76.3)"
    response = prediction_api_client.get(
        f"/api/v1/predictions/{quote(station_id, safe='')}"
    )

    assert response.status_code == 200

    body = response.json()
    assert body["success"] is True
    assert body["data"]["station_id"] == station_id
    assert body["data"]["status"] == "ok"
    assert body["data"]["predicted_level_m_bgl"] == pytest.approx(14.0)


def test_station_prediction_endpoint_returns_unknown_station_status(
    prediction_api_client,
):
    station_id = "Unknown Station (17.0, 76.0)"
    response = prediction_api_client.get(
        f"/api/v1/predictions/{quote(station_id, safe='')}"
    )

    assert response.status_code == 200

    station = response.json()["data"]
    assert station["status"] == "unknown_station"
    assert station["observation_count"] == 0
    assert station["predicted_level_m_bgl"] is None
    assert station["latest_observed_date"] is None


def test_predictions_endpoint_respects_as_of_date(prediction_api_client):
    response = prediction_api_client.get(
        "/api/v1/predictions",
        params={"as_of_date": "2024-01-03"},
    )

    assert response.status_code == 200

    body = response.json()
    assert body["as_of_date"] == "2024-01-03"

    station = next(
        item for item in body["data"]
        if item["station_id"] == "Station A (17.2, 76.3)"
    )

    assert station["observation_count"] == 3
    assert station["latest_observed_date"].startswith("2024-01-03")
    assert station["latest_observed_level_m_bgl"] == pytest.approx(14.0)
    assert station["predicted_level_m_bgl"] is None
    assert station["status"] == "insufficient_history"


def test_predictions_endpoint_respects_min_history(prediction_api_client):
    response = prediction_api_client.get(
        "/api/v1/predictions",
        params={"min_history": 3},
    )

    assert response.status_code == 200

    results = {item["station_id"]: item for item in response.json()["data"]}

    assert results["Station A (17.2, 76.3)"]["status"] == "ok"
    assert results["Station B (17.3, 76.4)"]["status"] == "insufficient_history"


@pytest.mark.parametrize("params", [
    {"min_history": 0},
    {"min_history": -1},
    {"as_of_date": "not-a-date"},
])
def test_predictions_endpoint_rejects_invalid_query_parameters(
    prediction_api_client, params
):
    response = prediction_api_client.get(
        "/api/v1/predictions",
        params=params,
    )

    assert response.status_code == 422


def test_station_prediction_endpoint_respects_min_history(prediction_api_client):
    station_id = "Station B (17.3, 76.4)"
    response = prediction_api_client.get(
        f"/api/v1/predictions/{quote(station_id, safe='')}",
        params={"min_history": 2},
    )

    assert response.status_code == 200

    station = response.json()["data"]
    assert station["status"] == "ok"
    assert station["observation_count"] == 2
    assert station["predicted_level_m_bgl"] == pytest.approx(5.0)
