
"""Integration tests for centralized API error handling."""

from fastapi.testclient import TestClient

from backend.api.v1.endpoints.stations import get_station_service
from backend.main import app


def test_invalid_query_parameter_returns_structured_422():
    with TestClient(app) as client:
        response = client.get(
            "/api/v1/stations",
            params={"page": 0},
        )

    assert response.status_code == 422

    body = response.json()

    assert body["success"] is False
    assert body["code"] == "validation_error"
    assert body["error"] == "Request validation failed."
    assert isinstance(body["details"], list)
    assert len(body["details"]) >= 1

    first_error = body["details"][0]

    assert first_error["location"] == ["query", "page"]
    assert "message" in first_error
    assert "type" in first_error


def test_unknown_route_returns_structured_404():
    with TestClient(app) as client:
        response = client.get("/api/v1/does-not-exist")

    assert response.status_code == 404

    body = response.json()

    assert body["success"] is False
    assert body["code"] == "not_found"
    assert body["details"] is None


def test_unexpected_exception_returns_sanitized_500():
    class BrokenStationService:
        """Service stub simulating an unexpected internal failure."""

        def get_stations(self, page: int, page_size: int):
            raise RuntimeError("Sensitive internal database details")

    dependency = get_station_service
    previous_override = app.dependency_overrides.get(dependency)

    app.dependency_overrides[dependency] = lambda: BrokenStationService()

    try:
        with TestClient(
            app,
            raise_server_exceptions=False,
        ) as client:
            response = client.get("/api/v1/stations")
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(dependency, None)
        else:
            app.dependency_overrides[dependency] = previous_override

    assert response.status_code == 500

    body = response.json()

    assert body == {
        "success": False,
        "error": "An unexpected internal server error occurred.",
        "code": "internal_server_error",
        "details": None,
    }

    assert "Sensitive internal database details" not in response.text
