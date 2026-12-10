
"""Integration tests for API CORS configuration."""

from fastapi.testclient import TestClient

from backend.main import app

ALLOWED_ORIGIN = "http://localhost:3000"
BLOCKED_ORIGIN = "http://evil.example"


def test_allowed_origin_receives_cors_header() -> None:
    with TestClient(app) as client:
        response = client.get(
            "/api/v1/stations",
            headers={"Origin": ALLOWED_ORIGIN},
        )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ALLOWED_ORIGIN


def test_blocked_origin_does_not_receive_cors_header() -> None:
    with TestClient(app) as client:
        response = client.get(
            "/api/v1/stations",
            headers={"Origin": BLOCKED_ORIGIN},
        )

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


def test_allowed_preflight_request_succeeds() -> None:
    with TestClient(app) as client:
        response = client.options(
            "/api/v1/stations",
            headers={
                "Origin": ALLOWED_ORIGIN,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "accept,content-type",
            },
        )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ALLOWED_ORIGIN
    assert "GET" in response.headers["access-control-allow-methods"]


def test_blocked_preflight_request_is_rejected() -> None:
    with TestClient(app) as client:
        response = client.options(
            "/api/v1/stations",
            headers={
                "Origin": BLOCKED_ORIGIN,
                "Access-Control-Request-Method": "GET",
            },
        )

    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers
