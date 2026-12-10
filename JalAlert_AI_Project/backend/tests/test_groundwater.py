"""Tests for GroundwaterService (pagination, filtering, validation, integrity)."""

import math
from datetime import datetime, timedelta

import numpy as np
import pandas as pd
import pytest
from pandas.testing import assert_frame_equal

from backend.schemas.groundwater import (
    GroundwaterReading,
    GroundwaterReadingListResponse,
)
from backend.services.groundwater_service import GroundwaterService

REQUIRED_COLUMNS = [
    "SlNo",
    "Station",
    "Agency",
    "State LGD Code",
    "State",
    "District LGD Code",
    "District",
    "Tehsil",
    "Block",
    "Village",
    "Latitude",
    "Longitude",
    "record_date",
    "groundwater_level_m_bgl",
    "RL_MSL",
    "station_key",
    "village_key",
]

# Row layout of the base frame (index -> station_key / level):
#   0 st-a  5.25
#   1 st-b  0.0     (zero level)
#   2 st-a -1.5     (negative level)
#   3 st-b  NaN     (missing level, RL_MSL and Tehsil)
#   4 st-a 12.4
#   5 st-b  8.0
#   6 st-a  3.3
#   7 st-c 20.1
BASE_STATION_KEYS = ["st-a", "st-b", "st-a", "st-b", "st-a", "st-b", "st-a", "st-c"]
BASE_LEVELS = [5.25, 0.0, -1.5, np.nan, 12.4, 8.0, 3.3, 20.1]
MISSING_ROW_INDEX = 3


class FakeGroundwaterRepository:
    """Stub repository returning the exact DataFrame it was given."""

    def __init__(self, dataframe: pd.DataFrame) -> None:
        self.dataframe = dataframe
        self.calls = 0

    def get_all_readings(self) -> pd.DataFrame:
        self.calls += 1
        return self.dataframe


def _build_frame(station_keys: list[str], levels: list[float]) -> pd.DataFrame:
    n = len(station_keys)
    assert len(levels) == n
    start = datetime(2024, 1, 1)
    frame = pd.DataFrame(
        {
            "SlNo": list(range(1, n + 1)),
            "Station": [f"Station {i}" for i in range(n)],
            "Agency": ["CGWB"] * n,
            "State LGD Code": [29] * n,
            "State": ["Karnataka"] * n,
            "District LGD Code": [572] * n,
            "District": ["Bengaluru Urban"] * n,
            "Tehsil": [f"Tehsil {i}" for i in range(n)],
            "Block": [f"Block {i}" for i in range(n)],
            "Village": [f"Village {i}" for i in range(n)],
            "Latitude": [12.9 + i * 0.01 for i in range(n)],
            "Longitude": [77.5 + i * 0.01 for i in range(n)],
            "record_date": [start + timedelta(days=i) for i in range(n)],
            "groundwater_level_m_bgl": levels,
            "RL_MSL": [900.0 + i for i in range(n)],
            "station_key": station_keys,
            "village_key": [f"village-{i}" for i in range(n)],
        }
    )
    return frame[REQUIRED_COLUMNS]


def _base_frame() -> pd.DataFrame:
    frame = _build_frame(BASE_STATION_KEYS, BASE_LEVELS)
    frame["RL_MSL"] = frame["RL_MSL"].astype("float64")
    frame.loc[MISSING_ROW_INDEX, "RL_MSL"] = np.nan
    frame["Block"] = frame["Block"].astype(object)
    frame.loc[MISSING_ROW_INDEX, "Block"] = None
    return frame


def _service(frame: pd.DataFrame) -> GroundwaterService:
    return GroundwaterService(repository=FakeGroundwaterRepository(frame))


def _get(reading: GroundwaterReading, name: str):
    """Fetch a field from a reading by case-insensitive field name."""
    for key, value in reading.model_dump().items():
        if key.lower() == name.lower():
            return value
    raise AssertionError(f"GroundwaterReading has no field matching {name!r}")


def _levels(response: GroundwaterReadingListResponse) -> list:
    return [_get(r, "groundwater_level_m_bgl") for r in response.readings]


def _station_keys(response: GroundwaterReadingListResponse) -> list:
    return [_get(r, "station_key") for r in response.readings]


def _expected_levels(indices: list[int]) -> list:
    return [None if math.isnan(BASE_LEVELS[i]) else BASE_LEVELS[i] for i in indices]


# --------------------------------------------------------------------------
# Default and custom pagination
# --------------------------------------------------------------------------


def test_default_pagination_uses_page_1_and_page_size_20() -> None:
    n = 25
    frame = _build_frame(["st-a"] * n, [float(i) for i in range(n)])

    response = _service(frame).get_readings()

    assert isinstance(response, GroundwaterReadingListResponse)
    assert all(isinstance(r, GroundwaterReading) for r in response.readings)
    assert len(response.readings) == 20
    assert _levels(response) == [float(i) for i in range(20)]
    assert response.pagination.page == 1
    assert response.pagination.page_size == 20
    assert response.pagination.total_records == 25
    assert response.pagination.total_pages == 2


def test_default_pagination_returns_all_rows_when_fewer_than_page_size() -> None:
    response = _service(_base_frame()).get_readings()

    assert len(response.readings) == 8
    assert _levels(response) == _expected_levels(list(range(8)))
    assert response.pagination.page == 1
    assert response.pagination.page_size == 20
    assert response.pagination.total_records == 8
    assert response.pagination.total_pages == 1


def test_custom_page_size_returns_first_rows_in_original_order() -> None:
    response = _service(_base_frame()).get_readings(page=1, page_size=3)

    assert _levels(response) == _expected_levels([0, 1, 2])
    assert response.pagination.page == 1
    assert response.pagination.page_size == 3


def test_pagination_metadata_uses_ceil_for_total_pages() -> None:
    response = _service(_base_frame()).get_readings(page=1, page_size=3)

    assert response.pagination.total_records == 8
    assert response.pagination.total_pages == math.ceil(8 / 3) == 3


def test_total_pages_is_exact_when_records_divide_evenly() -> None:
    response = _service(_base_frame()).get_readings(page=1, page_size=4)

    assert response.pagination.total_records == 8
    assert response.pagination.total_pages == 2


def test_second_page_returns_next_slice_of_rows() -> None:
    response = _service(_base_frame()).get_readings(page=2, page_size=3)

    assert _levels(response) == _expected_levels([3, 4, 5])
    assert response.pagination.page == 2
    assert response.pagination.page_size == 3
    assert response.pagination.total_records == 8
    assert response.pagination.total_pages == 3


def test_final_page_returns_partial_slice() -> None:
    response = _service(_base_frame()).get_readings(page=3, page_size=3)

    assert _levels(response) == _expected_levels([6, 7])
    assert len(response.readings) == 2
    assert response.pagination.page == 3
    assert response.pagination.total_pages == 3


def test_page_beyond_last_returns_empty_list_with_accurate_metadata() -> None:
    response = _service(_base_frame()).get_readings(page=5, page_size=3)

    assert response.readings == []
    assert response.pagination.page == 5
    assert response.pagination.page_size == 3
    assert response.pagination.total_records == 8
    assert response.pagination.total_pages == 3


def test_page_size_larger_than_dataset_returns_everything() -> None:
    response = _service(_base_frame()).get_readings(page=1, page_size=100)

    assert len(response.readings) == 8
    assert response.pagination.page_size == 100
    assert response.pagination.total_records == 8
    assert response.pagination.total_pages == 1


def test_empty_repository_returns_empty_result() -> None:
    empty = _base_frame().iloc[0:0]

    response = _service(empty).get_readings()

    assert response.readings == []
    assert response.pagination.total_records == 0
    assert response.pagination.total_pages == 0


# --------------------------------------------------------------------------
# station_key filtering
# --------------------------------------------------------------------------


def test_station_key_filter_returns_only_matching_rows_in_order() -> None:
    response = _service(_base_frame()).get_readings(station_key="st-a")

    assert _station_keys(response) == ["st-a"] * 4
    assert _levels(response) == _expected_levels([0, 2, 4, 6])
    assert response.pagination.total_records == 4
    assert response.pagination.total_pages == 1


def test_station_key_filter_is_exact_not_prefix_or_substring() -> None:
    response = _service(_base_frame()).get_readings(station_key="st")

    assert response.readings == []
    assert response.pagination.total_records == 0


@pytest.mark.parametrize("variant", ["ST-A", "St-a", "ST-a"])
def test_station_key_filter_is_case_sensitive(variant: str) -> None:
    response = _service(_base_frame()).get_readings(station_key=variant)

    assert response.readings == []
    assert response.pagination.total_records == 0
    assert response.pagination.total_pages == 0


def test_station_key_with_surrounding_whitespace_is_not_normalized() -> None:
    response = _service(_base_frame()).get_readings(station_key=" st-a ")

    assert response.readings == []
    assert response.pagination.total_records == 0


def test_filtering_happens_before_pagination() -> None:
    service = _service(_base_frame())

    page_1 = service.get_readings(page=1, page_size=3, station_key="st-a")
    page_2 = service.get_readings(page=2, page_size=3, station_key="st-a")

    assert _levels(page_1) == _expected_levels([0, 2, 4])
    assert _levels(page_2) == _expected_levels([6])
    for response in (page_1, page_2):
        assert response.pagination.total_records == 4
        assert response.pagination.total_pages == 2
    assert page_1.pagination.page == 1
    assert page_2.pagination.page == 2


def test_filtered_page_beyond_last_is_empty_with_filtered_metadata() -> None:
    response = _service(_base_frame()).get_readings(
        page=3, page_size=3, station_key="st-a"
    )

    assert response.readings == []
    assert response.pagination.page == 3
    assert response.pagination.total_records == 4
    assert response.pagination.total_pages == 2


def test_unknown_station_key_returns_empty_result_and_zero_total_pages() -> None:
    response = _service(_base_frame()).get_readings(station_key="does-not-exist")

    assert response.readings == []
    assert response.pagination.total_records == 0
    assert response.pagination.total_pages == 0


@pytest.mark.parametrize("station_key", ["", " ", "   ", "\t", "\n", " \t\n "])
def test_empty_or_whitespace_station_key_raises_value_error(station_key: str) -> None:
    with pytest.raises(ValueError):
        _service(_base_frame()).get_readings(station_key=station_key)


@pytest.mark.parametrize("station_key", [123, 1.5, ["st-a"], ("st-a",), {"k": "v"}])
def test_non_string_station_key_raises_type_error(station_key: object) -> None:
    with pytest.raises(TypeError):
        _service(_base_frame()).get_readings(station_key=station_key)  # type: ignore[arg-type]


# --------------------------------------------------------------------------
# page / page_size validation
# --------------------------------------------------------------------------


@pytest.mark.parametrize("page", [0, -1, -100])
def test_page_below_one_raises_value_error(page: int) -> None:
    with pytest.raises(ValueError):
        _service(_base_frame()).get_readings(page=page)


@pytest.mark.parametrize("page", [True, False, 1.0, 1.5, "1"])
def test_invalid_page_type_raises_type_error(page: object) -> None:
    with pytest.raises(TypeError):
        _service(_base_frame()).get_readings(page=page)  # type: ignore[arg-type]


@pytest.mark.parametrize("page_size", [0, 101])
def test_page_size_out_of_range_raises_value_error(page_size: int) -> None:
    with pytest.raises(ValueError):
        _service(_base_frame()).get_readings(page_size=page_size)


@pytest.mark.parametrize("page_size", [True, False, 10.0, 10.5, "10"])
def test_invalid_page_size_type_raises_type_error(page_size: object) -> None:
    with pytest.raises(TypeError):
        _service(_base_frame()).get_readings(page_size=page_size)  # type: ignore[arg-type]


@pytest.mark.parametrize("page_size", [1, 100])
def test_page_size_boundaries_are_accepted(page_size: int) -> None:
    response = _service(_base_frame()).get_readings(page_size=page_size)

    assert response.pagination.page_size == page_size
    assert response.pagination.total_records == 8
    assert response.pagination.total_pages == math.ceil(8 / page_size)


# --------------------------------------------------------------------------
# Value fidelity: missing values, zero and negative levels
# --------------------------------------------------------------------------


def test_missing_groundwater_level_is_returned_as_none_not_imputed() -> None:
    response = _service(_base_frame()).get_readings()

    level = _get(response.readings[MISSING_ROW_INDEX], "groundwater_level_m_bgl")

    assert level is None
    assert level != 0
    assert level != ""


def test_other_missing_optional_values_are_none_not_zero_or_empty_string() -> None:
    response = _service(_base_frame()).get_readings()
    reading = response.readings[MISSING_ROW_INDEX]

    for field_name in ("RL_MSL", "Block"):
        value = _get(reading, field_name)
        assert value is None, f"{field_name} should be None, got {value!r}"


def test_present_values_in_rows_with_missing_data_are_preserved() -> None:
    response = _service(_base_frame()).get_readings()
    reading = response.readings[MISSING_ROW_INDEX]

    assert _get(reading, "station_key") == "st-b"


def test_missing_values_do_not_affect_other_rows() -> None:
    response = _service(_base_frame()).get_readings()

    assert _get(response.readings[0], "groundwater_level_m_bgl") == 5.25
    assert _get(response.readings[0], "RL_MSL") == 900.0
    assert _get(response.readings[0], "Tehsil") == "Tehsil 0"


def test_zero_groundwater_level_is_preserved_and_not_treated_as_missing() -> None:
    response = _service(_base_frame()).get_readings()

    level = _get(response.readings[1], "groundwater_level_m_bgl")

    assert level is not None
    assert level == 0.0


def test_negative_groundwater_level_is_preserved_unchanged() -> None:
    response = _service(_base_frame()).get_readings()

    level = _get(response.readings[2], "groundwater_level_m_bgl")

    assert level == -1.5


# --------------------------------------------------------------------------
# Source DataFrame integrity
# --------------------------------------------------------------------------


def test_service_does_not_modify_repository_dataframe_after_default_call() -> None:
    frame = _base_frame()
    snapshot = frame.copy(deep=True)

    _service(frame).get_readings()

    assert_frame_equal(frame, snapshot)


def test_service_does_not_modify_repository_dataframe_after_filtered_paged_calls() -> None:
    frame = _base_frame()
    snapshot = frame.copy(deep=True)
    service = _service(frame)

    service.get_readings(page=1, page_size=3, station_key="st-a")
    service.get_readings(page=2, page_size=3, station_key="st-a")
    service.get_readings(page=9, page_size=3)
    service.get_readings(station_key="does-not-exist")

    assert_frame_equal(frame, snapshot)


def test_service_does_not_modify_dataframe_when_validation_fails() -> None:
    frame = _base_frame()
    snapshot = frame.copy(deep=True)
    service = _service(frame)

    with pytest.raises(ValueError):
        service.get_readings(page=0)
    with pytest.raises(ValueError):
        service.get_readings(station_key="  ")

    assert_frame_equal(frame, snapshot)


def test_repeated_calls_return_consistent_results() -> None:
    service = _service(_base_frame())

    first = service.get_readings(page=2, page_size=3, station_key="st-b")
    second = service.get_readings(page=2, page_size=3, station_key="st-b")

    assert _levels(first) == _levels(second)
    assert first.pagination == second.pagination


# --------------------------------------------------------------------------
# Required columns
# --------------------------------------------------------------------------


@pytest.mark.parametrize("missing_column", REQUIRED_COLUMNS)
def test_missing_required_column_raises_value_error(missing_column: str) -> None:
    frame = _base_frame().drop(columns=[missing_column])

    with pytest.raises(ValueError):
        _service(frame).get_readings()