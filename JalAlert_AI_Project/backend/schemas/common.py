"""Common response schemas for the JalAlert AI API.

These are plain data contracts shared across endpoints. They contain no
business logic or automatic pagination behaviour.
"""

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class ApiResponse(BaseModel):
    """Generic response envelope.

    Attributes:
        success: Whether the request succeeded.
        message: Human-readable summary of the result.
        data: Response payload, if any.
    """

    model_config = ConfigDict(extra="forbid")

    success: bool = Field(description="Whether the request succeeded.")
    message: str = Field(description="Human-readable summary of the result.")
    data: Any | None = Field(default=None, description="Response payload, if any.")


class ApiError(BaseModel):
    """Generic error response.

    Attributes:
        success: Always False for error responses by default.
        error: Human-readable error message.
        code: Stable, machine-readable error code.
        details: Optional additional error context.
    """

    model_config = ConfigDict(extra="forbid")

    success: bool = Field(default=False, description="Always False for errors.")
    error: str = Field(description="Human-readable error message.")
    code: str = Field(description="Stable, machine-readable error code.")
    details: Any | None = Field(default=None, description="Optional additional error context.")


class PaginationMeta(BaseModel):
    """Pagination information describing a page of results.

    Attributes:
        page: Current page number (1-based).
        page_size: Number of items per page (1 to 100).
        total_records: Total number of matching records.
        total_pages: Total number of pages (0 when there are no records).
    """

    model_config = ConfigDict(extra="forbid")

    page: int = Field(ge=1, description="Current page number (1-based).")
    page_size: int = Field(ge=1, le=100, description="Number of items per page.")
    total_records: int = Field(ge=0, description="Total number of matching records.")
    total_pages: int = Field(ge=0, description="Total number of pages.")