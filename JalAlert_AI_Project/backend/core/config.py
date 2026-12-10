
"""Application settings for the JalAlert AI backend.

Settings come from built-in defaults, optionally overridden by environment
variables. Only the standard library is used and no .env file is loaded.
"""

import os
from dataclasses import dataclass
from urllib.parse import urlsplit

_TRUE_VALUES = frozenset({"true", "1", "yes"})
_FALSE_VALUES = frozenset({"false", "0", "no"})

_DEFAULT_CORS_ORIGINS = (
    "http://localhost:3000",
    "http://127.0.0.1:3000",
)


def _parse_bool(name: str, value: str) -> bool:
    """Parse a supported boolean environment value."""

    normalized = value.strip().lower()

    if normalized in _TRUE_VALUES:
        return True

    if normalized in _FALSE_VALUES:
        return False

    raise ValueError(
        f"Invalid value {value!r} for {name}. "
        "Use one of: true, 1, yes, false, 0, no (case-insensitive)."
    )


def _env_str(name: str, default: str) -> str:
    """Return an environment variable or its default."""

    value = os.environ.get(name)
    return default if value is None else value


def _env_bool(name: str, default: bool) -> bool:
    """Return a parsed boolean environment variable or its default."""

    value = os.environ.get(name)
    return default if value is None else _parse_bool(name, value)


def _env_origins(
    name: str,
    default: tuple[str, ...],
) -> tuple[str, ...]:
    """Read and validate comma-separated HTTP origins."""

    value = os.environ.get(name)

    if value is None:
        return default

    origins = tuple(
        origin.strip().rstrip("/")
        for origin in value.split(",")
        if origin.strip()
    )

    for origin in origins:
        if origin == "*":
            raise ValueError(f"Wildcard origin is not allowed in {name}.")

        parsed = urlsplit(origin)

        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.netloc
            or parsed.path
            or parsed.query
            or parsed.fragment
            or parsed.username
            or parsed.password
        ):
            raise ValueError(
                f"Invalid origin {origin!r} in {name}. "
                "Use complete HTTP or HTTPS origins without paths."
            )

    return tuple(dict.fromkeys(origins))


@dataclass(frozen=True)
class Settings:
    """Immutable application settings."""

    api_title: str = "JalAlert AI API"
    api_description: str = (
        "Backend API for JalAlert AI, a water monitoring and groundwater analytics project."
    )
    api_version: str = "0.1.0"
    environment: str = "development"
    debug: bool = False
    cors_origins: tuple[str, ...] = _DEFAULT_CORS_ORIGINS


def get_settings() -> Settings:
    """Build settings from defaults and JALERT_* environment variables."""

    defaults = Settings()

    return Settings(
        api_title=_env_str("JALERT_API_TITLE", defaults.api_title),
        api_description=_env_str(
            "JALERT_API_DESCRIPTION",
            defaults.api_description,
        ),
        api_version=_env_str("JALERT_API_VERSION", defaults.api_version),
        environment=_env_str("JALERT_ENVIRONMENT", defaults.environment),
        debug=_env_bool("JALERT_DEBUG", defaults.debug),
        cors_origins=_env_origins(
            "JALERT_CORS_ORIGINS",
            defaults.cors_origins,
        ),
    )
