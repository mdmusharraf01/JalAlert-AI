
"""Tests for backend application configuration."""

import pytest

from backend.core.config import Settings, _parse_bool, get_settings


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("true", True),
        ("TRUE", True),
        ("1", True),
        ("yes", True),
        ("YES", True),
        ("false", False),
        ("FALSE", False),
        ("0", False),
        ("no", False),
        ("NO", False),
    ],
)
def test_parse_bool_accepts_supported_values(
    value: str,
    expected: bool,
) -> None:
    assert _parse_bool("JALERT_DEBUG", value) is expected


@pytest.mark.parametrize(
    "value",
    ["", "maybe", "2", "on", "off", "enabled"],
)
def test_parse_bool_rejects_unsupported_values(value: str) -> None:
    with pytest.raises(ValueError, match="Invalid value"):
        _parse_bool("JALERT_DEBUG", value)


def test_default_settings_are_correct() -> None:
    settings = get_settings()

    assert settings == Settings()


def test_environment_variables_override_defaults(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("JALERT_API_TITLE", "JalAlert AI Test API")
    monkeypatch.setenv("JALERT_API_DESCRIPTION", "Test description")
    monkeypatch.setenv("JALERT_API_VERSION", "0.2.0")
    monkeypatch.setenv("JALERT_ENVIRONMENT", "testing")
    monkeypatch.setenv("JALERT_DEBUG", "true")

    settings = get_settings()

    assert settings.api_title == "JalAlert AI Test API"
    assert settings.api_description == "Test description"
    assert settings.api_version == "0.2.0"
    assert settings.environment == "testing"
    assert settings.debug is True


def test_environment_variables_are_read_on_every_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("JALERT_ENVIRONMENT", "testing")

    first = get_settings()

    monkeypatch.setenv("JALERT_ENVIRONMENT", "production")

    second = get_settings()

    assert first.environment == "testing"
    assert second.environment == "production"


def test_invalid_debug_environment_value_is_rejected(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("JALERT_DEBUG", "maybe")

    with pytest.raises(ValueError, match="Invalid value"):
        get_settings()


def test_settings_are_immutable() -> None:
    settings = Settings()

    with pytest.raises(AttributeError):
        settings.debug = True  # type: ignore[misc]
