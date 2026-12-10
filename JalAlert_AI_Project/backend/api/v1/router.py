
"""API v1 router.

Includes the predictions, stations, analytics and groundwater routers.
"""

from fastapi import APIRouter

from backend.api.v1.endpoints.predictions import router as predictions_router
from backend.api.v1.endpoints.stations import router as stations_router
from backend.api.v1.endpoints.analytics import router as analytics_router
from backend.api.v1.endpoints.groundwater import router as groundwater_router

api_router = APIRouter()

api_router.include_router(predictions_router)
api_router.include_router(stations_router)
api_router.include_router(analytics_router)
api_router.include_router(groundwater_router)
