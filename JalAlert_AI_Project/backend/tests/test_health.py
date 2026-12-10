"""Tests for the GET /health endpoint."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from backend.main import API_TITLE, API_VERSION, app

HEALTH_URL = "/health"
EXPECTED_FIELDS = {"status", "service", "version", "timestamp"}
TIMESTAMP_TOLERANCE = timedelta(seconds=5)


def _parse_iso_timestamp(value: str) -> datetime:
    """Parse an ISO 8601 string, accepting a trailing 'Z' as UTC."""
    if value.endswith("Z"):
        value = value[:-1] + "+00:00"
    return datetime.fromisoformat(value)


def test_health_returns_http_200() -> None:
    with TestClient(app) as client:
        response = client.get(HEALTH_URL)

    assert response.status_code == 200, response.text


def test_health_response_contains_exactly_expected_fields() -> None:
    with TestClient(app) as client:
        response = client.get(HEALTH_URL)

    assert response.status_code == 200, response.text
    body = response.json()
    assert isinstance(body, dict)
    assert set(body.keys()) == EXPECTED_FIELDS, (
        f"Unexpected response fields: {sorted(body.keys())}"
    )


def test_health_status_is_ok() -> None:
    with TestClient(app) as client:
        response = client.get(HEALTH_URL)

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "ok"


def test_health_service_name_matches_api_title() -> None:
    with TestClient(app) as client:
        response = client.get(HEALTH_URL)

    assert response.status_code == 200, response.text
    assert response.json()["service"] == API_TITLE


def test_health_version_matches_api_version() -> None:
    with TestClient(app) as client:
        response = client.get(HEALTH_URL)

    assert response.status_code == 200, response.text
    assert response.json()["version"] == API_VERSION


def test_health_timestamp_is_valid_timezone_aware_utc_iso8601() -> None:
    with TestClient(app) as client:
        response = client.get(HEALTH_URL)

    assert response.status_code == 200, response.text
    raw_timestamp = response.json()["timestamp"]
    assert isinstance(raw_timestamp, str)

    try:
        timestamp = _parse_iso_timestamp(raw_timestamp)
    except ValueError as exc:
        raise AssertionError(
            f"timestamp is not valid ISO 8601: {raw_timestamp!r}"
        ) from exc

    assert timestamp.tzinfo is not None, (
        f"timestamp is not timezone-aware: {raw_timestamp!r}"
    )
    assert timestamp.utcoffset() == timedelta(0), (
        f"timestamp is not in UTC: {raw_timestamp!r}"
    )


def test_health_timestamp_is_close_to_request_time() -> None:
    with TestClient(app) as client:
        before = datetime.now(timezone.utc)
        response = client.get(HEALTH_URL)
        after = datetime.now(timezone.utc)

    assert response.status_code == 200, response.text
    timestamp = _parse_iso_timestamp(response.json()["timestamp"])

    assert timestamp.tzinfo is not None
    assert before - TIMESTAMP_TOLERANCE <= timestamp <= after + TIMESTAMP_TOLERANCE, (
        f"timestamp {timestamp.isoformat()} is not within "
        f"{TIMESTAMP_TOLERANCE.total_seconds()}s of the request window "
        f"[{before.isoformat()}, {after.isoformat()}]"
    )