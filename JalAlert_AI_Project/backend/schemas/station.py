"""Station data contracts for the JalAlert AI API.

Station-level response models built on the existing groundwater schemas:

* ``StationDetail``: one monitoring station, represented by its
  ``GroundwaterStationSummary``.
* ``StationListResponse``: a page of station summaries with pagination metadata.

These models are data contracts only. They reuse ``GroundwaterStationSummary``
rather than redefining its fields, and they add no properties that the source
data does not support.
"""

from pydantic import BaseModel, ConfigDict, Field

from backend.schemas.common import PaginationMeta
from backend.schemas.groundwater import GroundwaterStationSummary


class StationDetail(BaseModel):
    """A single monitoring station.

    The station's identity, location, reading count, date range and groundwater
    statistics (in metres below ground level, where a larger value means a deeper
    water level) are all carried by ``summary``. No free-text station description
    is included because the source data does not provide one.
    """

    model_config = ConfigDict(extra="forbid")

    summary: GroundwaterStationSummary = Field(
        description="Identity, coordinates, reading count, date range and groundwater statistics of the station."
    )


class StationListResponse(BaseModel):
    """A page of monitoring stations."""

    model_config = ConfigDict(extra="forbid")

    stations: list[GroundwaterStationSummary] = Field(
        description="Station summaries on the requested page."
    )
    pagination: PaginationMeta = Field(
        description="Pagination information for the returned page."
    )