
"""Tests for PredictionService using the real historical-mean baseline."""

import statistics
from datetime import date, datetime, timezone

import numpy as np
import pandas as pd
import pytest
from pandas.testing import assert_frame_equal

from backend.schemas.prediction import PredictionListResponse, PredictionResponse
from backend.services.prediction_service import PredictionService


DEFAULT_MIN_HISTORY = 5
AS_OF = date(2024, 1, 10)

REQUIRED_COLUMNS = [
    "station_id",
    "record_date",
    "groundwater_level_m_bgl",
]

A_LEVELS = [10.0, 12.0, 11.0, 13.0, 15.0, 14.0]
A_LATE_LEVEL = 100.0

B_LEVELS = [5.0, 7.0, 9.0]
C_LEVELS_AFTER_CUTOFF = [20.0, 21.0]
D_LEVELS = [-4.0, -2.0, 0.0, -3.0, -1.0]
M_VALID_LEVELS = [8.0, 9.0, 10.0, 11.0, 12.0]

BASE_STATION_IDS = ["S-A", "S-B", "S-C", "S-D", "S-M", "S-N"]


# ---------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------


class FakeRepository:
    """Repository stub returning a synthetic DataFrame."""

    def __init__(self, dataframe=None, error=None):
        self.dataframe = dataframe
        self.error = error
        self.calls = 0

    def get_all_readings(self):
        self.calls += 1

        if self.error is not None:
            raise self.error

        return self.dataframe


def _ts(day: int) -> pd.Timestamp:
    return pd.Timestamp(2024, 1, day)


def _frame(rows: list[tuple]) -> pd.DataFrame:
    return pd.DataFrame(
        {
            "station_id": pd.Series(
                [row[0] for row in rows], dtype=object
            ),
            "record_date": pd.to_datetime(
                [row[1] for row in rows]
            ),
            "groundwater_level_m_bgl": pd.Series(
                [row[2] for row in rows],
                dtype="float64",
            ),
        }
    )


def _empty_frame() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "station_id": pd.Series([], dtype=object),
            "record_date": pd.Series([], dtype="datetime64[ns]"),
            "groundwater_level_m_bgl": pd.Series(
                [], dtype="float64"
            ),
        }
    )


def _base_rows() -> list[tuple]:
    rows = []

    rows += [
        ("S-A", _ts(i + 1), level)
        for i, level in enumerate(A_LEVELS)
    ]

    rows.append(("S-A", _ts(20), A_LATE_LEVEL))

    rows += [
        ("S-B", _ts(i + 1), level)
        for i, level in enumerate(B_LEVELS)
    ]

    rows += [
        ("S-C", _ts(15 + i), level)
        for i, level in enumerate(C_LEVELS_AFTER_CUTOFF)
    ]

    rows += [
        ("S-D", _ts(i + 1), level)
        for i, level in enumerate(D_LEVELS)
    ]

    rows += [
        ("S-M", _ts(1), 8.0),
        ("S-M", _ts(2), np.nan),
        ("S-M", _ts(3), 9.0),
        ("S-M", _ts(4), None),
        ("S-M", _ts(5), 10.0),
        ("S-M", _ts(6), np.inf),
        ("S-M", _ts(7), 11.0),
        ("S-M", _ts(8), 12.0),
    ]

    rows += [
        ("S-N", _ts(1), np.nan),
        ("S-N", _ts(2), None),
    ]

    return rows


def _base_frame() -> pd.DataFrame:
    return _frame(list(reversed(_base_rows())))


def _exact_duplicate_frame() -> pd.DataFrame:
    rows = [
        ("S-A", _ts(i + 1), float(i + 1))
        for i in range(5)
    ]

    rows.append(("S-A", _ts(3), 3.0))

    return _frame(rows)


def _service(frame: pd.DataFrame) -> PredictionService:
    return PredictionService(
        repository=FakeRepository(frame)
    )


def _as_dict(model) -> dict:
    dumped = model.model_dump()

    if isinstance(model, PredictionResponse):
        return dumped["data"]

    return dumped


def _results(response: PredictionListResponse) -> list[dict]:
    return response.model_dump()["data"]


def _by_station(response: PredictionListResponse) -> dict[str, dict]:
    return {
        item["station_id"]: item
        for item in _results(response)
    }


def _status(item: dict) -> str:
    value = item["status"]
    return getattr(value, "value", value)


def _prediction(item: dict):
    return item["predicted_level_m_bgl"]


def _count(item: dict) -> int:
    return item["observation_count"]


def _invoke(service, method: str, **kwargs):
    if method == "list":
        return service.get_predictions(**kwargs)

    return service.get_station_prediction("S-A", **kwargs)


METHODS = ["list", "single"]


# ---------------------------------------------------------------------
# List predictions
# ---------------------------------------------------------------------


def test_list_predictions_returns_prediction_list_response():
    response = _service(_base_frame()).get_predictions(
        as_of_date=AS_OF
    )

    assert isinstance(response, PredictionListResponse)


def test_list_contains_one_result_per_known_station():
    response = _service(_base_frame()).get_predictions(
        as_of_date=AS_OF
    )

    station_ids = [
        item["station_id"]
        for item in _results(response)
    ]

    assert len(station_ids) == len(set(station_ids))
    assert set(station_ids) == set(BASE_STATION_IDS)


def test_list_results_are_sorted_by_station_id():
    response = _service(_base_frame()).get_predictions(
        as_of_date=AS_OF
    )

    station_ids = [
        item["station_id"]
        for item in _results(response)
    ]

    assert station_ids == BASE_STATION_IDS


def test_list_metadata_reports_as_of_date_and_min_history():
    response = _service(_base_frame()).get_predictions(
        as_of_date=AS_OF
    )

    dumped = response.model_dump()

    assert dumped["as_of_date"] == AS_OF
    assert dumped["min_history"] == DEFAULT_MIN_HISTORY


def test_list_metadata_reports_custom_min_history():
    response = _service(_base_frame()).get_predictions(
        as_of_date=AS_OF,
        min_history=3,
    )

    assert response.min_history == 3


@pytest.mark.parametrize(
    ("min_history", "expected_statuses"),
    [
        (
            5,
            {
                "S-A": "ok",
                "S-B": "insufficient_history",
                "S-C": "no_history",
                "S-D": "ok",
                "S-M": "ok",
                "S-N": "no_history",
            },
        ),
        (
            3,
            {
                "S-A": "ok",
                "S-B": "ok",
                "S-C": "no_history",
                "S-D": "ok",
                "S-M": "ok",
                "S-N": "no_history",
            },
        ),
        (
            6,
            {
                "S-A": "ok",
                "S-B": "insufficient_history",
                "S-C": "no_history",
                "S-D": "insufficient_history",
                "S-M": "insufficient_history",
                "S-N": "no_history",
            },
        ),
    ],
)
def test_min_history_changes_station_eligibility(
    min_history,
    expected_statuses,
):
    response = _service(_base_frame()).get_predictions(
        as_of_date=AS_OF,
        min_history=min_history,
    )

    actual = {
        sid: _status(item)
        for sid, item in _by_station(response).items()
    }

    assert actual == expected_statuses


def test_list_statuses_and_predictions_for_each_station_kind():
    by_station = _by_station(
        _service(_base_frame()).get_predictions(
            as_of_date=AS_OF
        )
    )

    assert _status(by_station["S-A"]) == "ok"
    assert _prediction(by_station["S-A"]) is not None

    assert _status(by_station["S-B"]) == "insufficient_history"
    assert _prediction(by_station["S-B"]) is None
    assert _count(by_station["S-B"]) == len(B_LEVELS)

    for station_id in ("S-C", "S-N"):
        assert _status(by_station[station_id]) == "no_history"
        assert _prediction(by_station[station_id]) is None
        assert _count(by_station[station_id]) == 0


def test_list_without_cutoff_includes_all_valid_readings():
    by_station = _by_station(
        _service(_base_frame()).get_predictions()
    )

    levels = A_LEVELS + [A_LATE_LEVEL]

    assert _status(by_station["S-A"]) == "ok"
    assert _count(by_station["S-A"]) == len(levels)
    assert _prediction(by_station["S-A"]) == pytest.approx(
        statistics.fmean(levels)
    )


# ---------------------------------------------------------------------
# Single station predictions
# ---------------------------------------------------------------------


def test_single_station_returns_prediction_response():
    response = _service(_base_frame()).get_station_prediction(
        "S-A",
        as_of_date=AS_OF,
    )

    assert isinstance(response, PredictionResponse)
    assert response.data.station_id == "S-A"


@pytest.mark.parametrize(
    "station_id",
    ["S-A", "S-B", "S-C", "Station-Not-In-Data"],
)
def test_single_station_preserves_requested_station_id(station_id):
    response = _service(_base_frame()).get_station_prediction(
        station_id,
        as_of_date=AS_OF,
    )

    assert response.data.station_id == station_id


def test_single_station_ok_has_historical_mean_and_count():
    item = _as_dict(
        _service(_base_frame()).get_station_prediction(
            "S-A",
            as_of_date=AS_OF,
        )
    )

    assert _status(item) == "ok"
    assert _count(item) == len(A_LEVELS)
    assert _prediction(item) == pytest.approx(12.5)


@pytest.mark.parametrize(
    ("station_id", "levels"),
    [
        ("S-A", A_LEVELS),
        ("S-D", D_LEVELS),
        ("S-M", M_VALID_LEVELS),
    ],
)
def test_historical_mean_matches_manual_calculation(
    station_id,
    levels,
):
    item = _as_dict(
        _service(_base_frame()).get_station_prediction(
            station_id,
            as_of_date=AS_OF,
        )
    )

    assert _status(item) == "ok"
    assert _prediction(item) == pytest.approx(
        statistics.fmean(levels)
    )


def test_single_station_insufficient_history_has_null_prediction():
    item = _as_dict(
        _service(_base_frame()).get_station_prediction(
            "S-B",
            as_of_date=AS_OF,
        )
    )

    assert _status(item) == "insufficient_history"
    assert _prediction(item) is None
    assert _count(item) == len(B_LEVELS)


def test_known_station_with_only_later_readings_is_no_history():
    item = _as_dict(
        _service(_base_frame()).get_station_prediction(
            "S-C",
            as_of_date=AS_OF,
        )
    )

    assert _status(item) == "no_history"
    assert _prediction(item) is None
    assert _count(item) == 0
    assert item["history_std_m"] is None


def test_known_station_with_only_invalid_levels_is_no_history():
    item = _as_dict(
        _service(_base_frame()).get_station_prediction(
            "S-N",
            as_of_date=AS_OF,
        )
    )

    assert _status(item) == "no_history"
    assert _prediction(item) is None
    assert _count(item) == 0


def test_unknown_station_returns_unknown_status():
    item = _as_dict(
        _service(_base_frame()).get_station_prediction(
            "S-UNKNOWN",
            as_of_date=AS_OF,
        )
    )

    assert _status(item) == "unknown_station"
    assert _prediction(item) is None
    assert _count(item) == 0
    assert item["history_std_m"] is None


# ---------------------------------------------------------------------
# Cutoff date
# ---------------------------------------------------------------------


def _cutoff_frame():
    rows = [
        ("S-A", _ts(i + 1), float(i + 1))
        for i in range(5)
    ]

    rows.append(("S-A", _ts(6), 1000.0))

    return _frame(rows)


def test_cutoff_is_inclusive_and_later_readings_are_excluded():
    item = _as_dict(
        _service(_cutoff_frame()).get_station_prediction(
            "S-A",
            as_of_date=date(2024, 1, 5),
        )
    )

    assert _status(item) == "ok"
    assert _count(item) == 5
    assert _prediction(item) == pytest.approx(3.0)


def test_day_before_cutoff_excludes_later_reading():
    item = _as_dict(
        _service(_cutoff_frame()).get_station_prediction(
            "S-A",
            as_of_date=date(2024, 1, 4),
        )
    )

    assert _status(item) == "insufficient_history"
    assert _count(item) == 4
    assert _prediction(item) is None


def test_later_cutoff_includes_later_reading():
    item = _as_dict(
        _service(_cutoff_frame()).get_station_prediction(
            "S-A",
            as_of_date=date(2024, 1, 6),
        )
    )

    expected = statistics.fmean([1, 2, 3, 4, 5, 1000])

    assert _count(item) == 6
    assert _prediction(item) == pytest.approx(expected)


def test_custom_min_history_changes_single_station_eligibility():
    service = _service(_base_frame())

    eligible = _as_dict(
        service.get_station_prediction(
            "S-B",
            as_of_date=AS_OF,
            min_history=3,
        )
    )

    ineligible = _as_dict(
        service.get_station_prediction(
            "S-B",
            as_of_date=AS_OF,
            min_history=4,
        )
    )

    assert _status(eligible) == "ok"
    assert _prediction(eligible) == pytest.approx(
        statistics.fmean(B_LEVELS)
    )

    assert _status(ineligible) == "insufficient_history"
    assert _prediction(ineligible) is None


def test_min_history_accepts_numpy_integer():
    response = _service(_base_frame()).get_predictions(
        as_of_date=AS_OF,
        min_history=np.int64(3),
    )

    assert response.min_history == 3


# ---------------------------------------------------------------------
# Missing, non-finite, zero and negative values
# ---------------------------------------------------------------------


def test_missing_and_non_finite_levels_are_excluded():
    item = _as_dict(
        _service(_base_frame()).get_station_prediction(
            "S-M",
            as_of_date=AS_OF,
        )
    )

    assert _count(item) == len(M_VALID_LEVELS)
    assert _prediction(item) == pytest.approx(
        statistics.fmean(M_VALID_LEVELS)
    )


def test_missing_levels_do_not_turn_into_zero():
    rows = [
        ("S-X", _ts(1), 4.0),
        ("S-X", _ts(2), np.nan),
        ("S-X", _ts(3), None),
        ("S-X", _ts(4), np.inf),
    ]

    item = _as_dict(
        _service(_frame(rows)).get_station_prediction(
            "S-X",
            as_of_date=AS_OF,
            min_history=2,
        )
    )

    assert _status(item) == "insufficient_history"
    assert _count(item) == 1
    assert _prediction(item) is None


def test_negative_and_zero_levels_are_preserved():
    item = _as_dict(
        _service(_base_frame()).get_station_prediction(
            "S-D",
            as_of_date=AS_OF,
        )
    )

    assert _status(item) == "ok"
    assert _count(item) == len(D_LEVELS)
    assert _prediction(item) == pytest.approx(-2.0)


def test_all_zero_levels_give_zero_prediction():
    rows = [
        ("S-Z", _ts(i + 1), 0.0)
        for i in range(5)
    ]

    item = _as_dict(
        _service(_frame(rows)).get_station_prediction("S-Z")
    )

    assert _status(item) == "ok"
    assert _prediction(item) is not None
    assert _prediction(item) == 0.0
    assert item["history_std_m"] == pytest.approx(0.0)


def test_rows_with_missing_station_id_are_excluded():
    rows = _base_rows() + [
        (None, _ts(1), 50.0),
        (np.nan, _ts(2), 60.0),
    ]

    response = _service(_frame(rows)).get_predictions(
        as_of_date=AS_OF
    )

    station_ids = [
        item["station_id"]
        for item in _results(response)
    ]

    assert station_ids == BASE_STATION_IDS


def test_rows_with_invalid_record_date_are_excluded():
    rows = [
        ("S-A", _ts(i + 1), float(i + 1))
        for i in range(5)
    ]

    rows.append(("S-A", pd.NaT, 999.0))

    service = _service(_frame(rows))

    ok = _as_dict(
        service.get_station_prediction(
            "S-A",
            as_of_date=AS_OF,
        )
    )

    strict = _as_dict(
        service.get_station_prediction(
            "S-A",
            as_of_date=AS_OF,
            min_history=6,
        )
    )

    assert _status(ok) == "ok"
    assert _count(ok) == 5
    assert _prediction(ok) == pytest.approx(3.0)

    assert _status(strict) == "insufficient_history"


# ---------------------------------------------------------------------
# History standard deviation
# ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("station_id", "levels"),
    [
        ("S-A", A_LEVELS),
        ("S-D", D_LEVELS),
        ("S-M", M_VALID_LEVELS),
    ],
)
def test_history_std_uses_sample_standard_deviation(
    station_id,
    levels,
):
    item = _as_dict(
        _service(_base_frame()).get_station_prediction(
            station_id,
            as_of_date=AS_OF,
        )
    )

    assert item["history_std_m"] == pytest.approx(
        statistics.stdev(levels)
    )


def test_history_std_is_none_with_single_observation():
    rows = [("S-ONE", _ts(1), 7.5)]

    item = _as_dict(
        _service(_frame(rows)).get_station_prediction(
            "S-ONE",
            min_history=1,
        )
    )

    assert _status(item) == "ok"
    assert _count(item) == 1
    assert _prediction(item) == pytest.approx(7.5)
    assert item["history_std_m"] is None


def test_history_std_is_none_for_stations_without_history():
    by_station = _by_station(
        _service(_base_frame()).get_predictions(
            as_of_date=AS_OF
        )
    )

    assert by_station["S-C"]["history_std_m"] is None
    assert by_station["S-N"]["history_std_m"] is None

    assert by_station["S-A"]["history_std_m"] == pytest.approx(
        statistics.stdev(A_LEVELS)
    )


# ---------------------------------------------------------------------
# Duplicate handling
# ---------------------------------------------------------------------


def test_exact_duplicate_station_date_readings_collapse():
    service = _service(_exact_duplicate_frame())

    ok = _as_dict(
        service.get_station_prediction(
            "S-A",
            as_of_date=AS_OF,
        )
    )

    strict = _as_dict(
        service.get_station_prediction(
            "S-A",
            as_of_date=AS_OF,
            min_history=6,
        )
    )

    assert _count(ok) == 5
    assert _prediction(ok) == pytest.approx(3.0)

    assert _status(strict) == "insufficient_history"
    assert _count(strict) == 5


@pytest.mark.parametrize("method", METHODS)
def test_conflicting_duplicate_station_date_readings_raise_value_error(
    method,
):
    rows = [
        ("S-A", _ts(i + 1), float(i + 1))
        for i in range(5)
    ]

    rows.append(("S-A", _ts(3), 99.0))

    with pytest.raises(ValueError):
        _invoke(
            _service(_frame(rows)),
            method,
            as_of_date=AS_OF,
        )


# ---------------------------------------------------------------------
# Disclaimer
# ---------------------------------------------------------------------


def test_disclaimer_is_present_in_every_list_result():
    response = _service(_base_frame()).get_predictions(
        as_of_date=AS_OF
    )

    results = _results(response)

    assert len(results) > 0

    disclaimers = {
        item["disclaimer"]
        for item in results
    }

    assert len(disclaimers) == 1

    disclaimer = disclaimers.pop()

    assert isinstance(disclaimer, str)
    assert disclaimer.strip() != ""
    assert "not a validated" in disclaimer.lower()


@pytest.mark.parametrize(
    "station_id",
    ["S-A", "S-B", "S-C", "S-UNKNOWN"],
)
def test_disclaimer_is_present_in_single_station_result(station_id):
    service = _service(_base_frame())

    item = _as_dict(
        service.get_station_prediction(
            station_id,
            as_of_date=AS_OF,
        )
    )

    assert isinstance(item["disclaimer"], str)
    assert item["disclaimer"].strip() != ""
    assert "not a validated" in item["disclaimer"].lower()


# ---------------------------------------------------------------------
# Empty dataset
# ---------------------------------------------------------------------


def test_empty_dataframe_returns_empty_list():
    response = _service(_empty_frame()).get_predictions(
        as_of_date=AS_OF
    )

    assert isinstance(response, PredictionListResponse)
    assert _results(response) == []
    assert response.min_history == DEFAULT_MIN_HISTORY


def test_empty_dataframe_makes_requested_station_unknown():
    item = _as_dict(
        _service(_empty_frame()).get_station_prediction(
            "S-A",
            as_of_date=AS_OF,
        )
    )

    assert _status(item) == "unknown_station"
    assert _count(item) == 0
    assert _prediction(item) is None


# ---------------------------------------------------------------------
# Input validation
# ---------------------------------------------------------------------


@pytest.mark.parametrize(
    "station_id",
    ["", " ", "   ", "\t", "\n", " \t\n "],
)
def test_empty_station_id_raises_value_error(station_id):
    with pytest.raises(ValueError):
        _service(_base_frame()).get_station_prediction(
            station_id,
            as_of_date=AS_OF,
        )


@pytest.mark.parametrize(
    "station_id",
    [123, 1.5, ["S-A"], ("S-A",)],
)
def test_non_string_station_id_raises_type_error(station_id):
    with pytest.raises(TypeError):
        _service(_base_frame()).get_station_prediction(
            station_id,
            as_of_date=AS_OF,
        )


INVALID_AS_OF_DATES = [
    True,
    False,
    20240110,
    1.5,
    "not-a-date",
    pd.NaT,
    datetime(2024, 1, 10, tzinfo=timezone.utc),
    pd.Timestamp("2024-01-10", tz="UTC"),
]


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("as_of_date", INVALID_AS_OF_DATES)
def test_invalid_as_of_date_raises_value_error(
    method,
    as_of_date,
):
    with pytest.raises(ValueError):
        _invoke(
            _service(_base_frame()),
            method,
            as_of_date=as_of_date,
        )


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(
    "min_history",
    [True, False, 5.0, 2.5, "5"],
)
def test_non_integer_min_history_raises_type_error(
    method,
    min_history,
):
    with pytest.raises(TypeError):
        _invoke(
            _service(_base_frame()),
            method,
            as_of_date=AS_OF,
            min_history=min_history,
        )


@pytest.mark.parametrize(
    "min_history",
    [0, -1, -10],
)
def test_min_history_below_one_raises_value_error(min_history):
    with pytest.raises(ValueError):
        _service(_base_frame()).get_predictions(
            as_of_date=AS_OF,
            min_history=min_history,
        )


@pytest.mark.parametrize(
    "missing_column",
    REQUIRED_COLUMNS,
)
@pytest.mark.parametrize("method", METHODS)
def test_missing_required_column_raises_value_error(
    method,
    missing_column,
):
    frame = _base_frame().drop(columns=[missing_column])

    with pytest.raises(ValueError):
        _invoke(
            _service(frame),
            method,
            as_of_date=AS_OF,
        )


# ---------------------------------------------------------------------
# Repository errors and data integrity
# ---------------------------------------------------------------------


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(
    "error",
    [
        RuntimeError("repository failure"),
        FileNotFoundError("data source missing"),
    ],
)
def test_repository_exceptions_propagate_unchanged(
    method,
    error,
):
    service = PredictionService(
        repository=FakeRepository(error=error)
    )

    with pytest.raises(type(error)) as excinfo:
        _invoke(
            service,
            method,
            as_of_date=AS_OF,
        )

    assert excinfo.value is error


@pytest.mark.parametrize(
    "build_frame",
    [_base_frame, _exact_duplicate_frame],
)
def test_service_does_not_modify_repository_dataframe(build_frame):
    frame = build_frame()
    snapshot = frame.copy(deep=True)

    service = _service(frame)

    service.get_predictions(as_of_date=AS_OF)
    service.get_predictions(as_of_date=AS_OF, min_history=3)
    service.get_predictions()

    service.get_station_prediction("S-A", as_of_date=AS_OF)
    service.get_station_prediction("S-UNKNOWN", as_of_date=AS_OF)

    assert_frame_equal(frame, snapshot)


def test_service_does_not_modify_dataframe_when_validation_fails():
    frame = _base_frame()
    snapshot = frame.copy(deep=True)

    service = _service(frame)

    with pytest.raises(ValueError):
        service.get_predictions(as_of_date="not-a-date")

    with pytest.raises(TypeError):
        service.get_station_prediction(
            "S-A",
            as_of_date=AS_OF,
            min_history=True,
        )

    assert_frame_equal(frame, snapshot)
