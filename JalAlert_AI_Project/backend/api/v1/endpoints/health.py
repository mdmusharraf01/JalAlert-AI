
"""Health endpoint for the JalAlert AI backend."""

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

from backend.core.config import get_settings

router = APIRouter(tags=["service"])


class HealthStatusResponse(BaseModel):
    """Validated health response schema."""

    status: Literal["ok"]
    service: str
    version: str
    timestamp: datetime


@router.get("/health", response_model=HealthStatusResponse)
def read_health() -> HealthStatusResponse:
    """Return the service liveness status."""

    settings = get_settings()

    return HealthStatusResponse(
        status="ok",
        service=settings.api_title,
        version=settings.api_version,
        timestamp=datetime.now(timezone.utc),
    )
