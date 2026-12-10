
"""Tests for AnalyticsService (overview, level statistics, station analytics)."""

from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
from pandas.testing import assert_frame_equal

from backend.schemas.analytics import (
    AnalyticsOverview,
    GroundwaterLevelStatistics,
    StationAnalytics,
)
from backend.services.analytics_service import AnalyticsService

LEVEL_COLUMN = "groundwater_level_m_bgl"
OVERVIEW_REQUIRED_COLUMNS = ["station_id", LEVEL_COLUMN, "record_date"]


# --------------------------------------------------------------------------
# Fakes and helpers
# --------------------------------------------------------------------------


class FakeGroundwaterRepository:
    """Stub returning a given DataFrame, or raising a given error."""

    def __init__(self, dataframe=None, error: Exception | None = None) -> None:
        self.dataframe = dataframe
        self.error = error
        self.calls = 0

    def get_all_readings(self) -> pd.DataFrame:
        self.calls += 1
        if self.error is not None:
            raise self.error
        return self.dataframe


class FakeStationRepository:
    """Stub resolving exact station keys to simple station objects."""

    def __init__(
        self, known_keys: tuple[str, ...] = (), error: Exception | None = None
    ) -> None:
        self.known_keys = set(known_keys)
        self.error = error
        self.requested_keys: list = []

    def get_station_by_key(self, station_key):
        self.requested_keys.append(station_key)
        if self.error is not None:
            raise self.error
        if station_key in self.known_keys:
            return SimpleNamespace(station_key=station_key)
        return None


def _frame(rows: list[tuple]) -> pd.DataFrame:
    """Build readings from (station_id, station_key, date, level) rows."""
    return pd.DataFrame(
        {
            "station_id": pd.Series([r[0] for r in rows], dtype=object),
            "station_key": pd.Series([r[1] for r in rows], dtype=object),
            "record_date": pd.to_datetime([r[2] for r in rows]),
            LEVEL_COLUMN: pd.Series([r[3] for r in rows], dtype="float64"),
        }
    )


def _empty_frame() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "station_id": pd.Series([], dtype=object),
            "station_key": pd.Series([], dtype=object),
            "record_date": pd.Series([], dtype="datetime64[ns]"),
            LEVEL_COLUMN: pd.Series([], dtype="float64"),
        }
    )


def _service(
    frame: pd.DataFrame, known_keys: tuple[str, ...] = ()
) -> AnalyticsService:
    return AnalyticsService(
        groundwater_repository=FakeGroundwaterRepository(frame),
        station_repository=FakeStationRepository(known_keys),
    )


def _same_instant(actual, expected: str) -> bool:
    return pd.Timestamp(actual) == pd.Timestamp(expected)


# key-a: 10, missing, 20 -> count 3, mean 15, min 10, max 20
# key-b: -4, 0            -> count 2, mean -2, min -4, max 0
# key-c: missing, missing -> count 2, all statistics None
# Valid levels overall: 10, 20, -4, 0 -> mean 6.5, min -4, max 20
# Earliest and latest dates are on rows with missing levels.


@pytest.fixture
def readings() -> pd.DataFrame:
    return _frame(
        [
            ("S1", "key-a", "2024-01-01", 10.0),
            ("S1", "key-a", "2024-01-02", np.nan),
            ("S1", "key-a", "2024-01-03", 20.0),
            ("S2", "key-b", "2024-01-04", -4.0),
            ("S2", "key-b", "2024-01-05", 0.0),
            ("S3", "key-c", "2023-12-31", None),
            ("S3", "key-c", "2024-01-06", np.nan),
        ]
    )


# --------------------------------------------------------------------------
# get_overview
# --------------------------------------------------------------------------


def test_overview_returns_analytics_overview(readings: pd.DataFrame) -> None:
    overview = _service(readings).get_overview()

    assert isinstance(overview, AnalyticsOverview)


def test_overview_counts_distinct_station_ids(readings: pd.DataFrame) -> None:
    overview = _service(readings).get_overview()

    assert overview.total_stations == 3


def test_overview_counts_distinct_station_id_not_station_key() -> None:
    frame = _frame(
        [
            ("S1", "shared", "2024-01-01", 1.0),
            ("S2", "shared", "2024-01-02", 2.0),
            ("S3", "own", "2024-01-03", 3.0),
        ]
    )

    assert _service(frame).get_overview().total_stations == 3


def test_overview_one_station_id_with_several_keys_counts_once() -> None:
    frame = _frame(
        [
            ("S1", "key-1", "2024-01-01", 1.0),
            ("S1", "key-2", "2024-01-02", 2.0),
        ]
    )

    assert _service(frame).get_overview().total_stations == 1


def test_overview_reports_total_valid_and_missing_reading_counts(
    readings: pd.DataFrame,
) -> None:
    overview = _service(readings).get_overview()

    assert overview.total_readings == 7
    assert overview.valid_readings == 4
    assert overview.missing_readings == 3
    assert overview.valid_readings + overview.missing_readings == 7


def test_overview_with_no_missing_levels_has_zero_missing_readings() -> None:
    frame = _frame(
        [
            ("S1", "key-a", "2024-01-01", 1.0),
            ("S1", "key-a", "2024-01-02", 2.0),
        ]
    )

    overview = _service(frame).get_overview()

    assert overview.total_readings == 2
    assert overview.valid_readings == 2
    assert overview.missing_readings == 0


def test_overview_with_only_missing_levels_has_zero_valid_readings() -> None:
    frame = _frame(
        [
            ("S1", "key-a", "2024-01-01", np.nan),
            ("S1", "key-a", "2024-01-02", None),
        ]
    )

    overview = _service(frame).get_overview()

    assert overview.total_readings == 2
    assert overview.valid_readings == 0
    assert overview.missing_readings == 2


def test_overview_reports_earliest_and_latest_observation(
    readings: pd.DataFrame,
) -> None:
    overview = _service(readings).get_overview()

    assert _same_instant(overview.first_observation, "2023-12-31")
    assert _same_instant(overview.last_observation, "2024-01-06")


def test_overview_date_range_includes_rows_with_missing_levels() -> None:
    frame = _frame(
        [
            ("S1", "key-a", "2024-01-05", 3.0),
            ("S1", "key-a", "2024-01-01", np.nan),
            ("S1", "key-a", "2024-01-09", np.nan),
        ]
    )

    overview = _service(frame).get_overview()

    assert _same_instant(overview.first_observation, "2024-01-01")
    assert _same_instant(overview.last_observation, "2024-01-09")


def test_overview_date_range_does_not_depend_on_row_order(
    readings: pd.DataFrame,
) -> None:
    shuffled = readings.iloc[::-1].reset_index(drop=True)

    overview = _service(shuffled).get_overview()

    assert _same_instant(overview.first_observation, "2023-12-31")
    assert _same_instant(overview.last_observation, "2024-01-06")


def test_overview_single_row_has_equal_first_and_last_observation() -> None:
    frame = _frame([("S1", "key-a", "2024-03-15", 4.0)])

    overview = _service(frame).get_overview()

    assert overview.total_stations == 1
    assert _same_instant(overview.first_observation, "2024-03-15")
    assert _same_instant(overview.last_observation, "2024-03-15")


def test_overview_of_empty_dataframe_has_zero_counts_and_no_dates() -> None:
    overview = _service(_empty_frame()).get_overview()

    assert isinstance(overview, AnalyticsOverview)
    assert overview.total_stations == 0
    assert overview.total_readings == 0
    assert overview.valid_readings == 0
    assert overview.missing_readings == 0
    assert overview.first_observation is None
    assert overview.last_observation is None


@pytest.mark.parametrize("missing_column", OVERVIEW_REQUIRED_COLUMNS)
def test_overview_missing_required_column_raises_key_error(
    readings: pd.DataFrame, missing_column: str
) -> None:
    frame = readings.drop(columns=[missing_column])

    with pytest.raises(KeyError):
        _service(frame).get_overview()


# --------------------------------------------------------------------------
# get_level_statistics
# --------------------------------------------------------------------------


def test_level_statistics_returns_groundwater_level_statistics(
    readings: pd.DataFrame,
) -> None:
    stats = _service(readings).get_level_statistics()

    assert isinstance(stats, GroundwaterLevelStatistics)


def test_level_statistics_mean_min_and_max_use_only_valid_levels(
    readings: pd.DataFrame,
) -> None:
    stats = _service(readings).get_level_statistics()

    assert stats.mean_level_m_bgl == pytest.approx(6.5)
    assert stats.min_level_m_bgl == pytest.approx(-4.0)
    assert stats.max_level_m_bgl == pytest.approx(20.0)


def test_level_statistics_unit_is_metres_below_ground_level(
    readings: pd.DataFrame,
) -> None:
    assert _service(readings).get_level_statistics().unit == "m bgl"


def test_level_statistics_missing_values_are_excluded_not_counted_as_zero() -> None:
    frame = _frame(
        [
            ("S1", "key-a", "2024-01-01", 10.0),
            ("S1", "key-a", "2024-01-02", np.nan),
            ("S1", "key-a", "2024-01-03", 20.0),
            ("S1", "key-a", "2024-01-04", None),
        ]
    )

    stats = _service(frame).get_level_statistics()

    assert stats.mean_level_m_bgl == pytest.approx(15.0)
    assert stats.min_level_m_bgl == pytest.approx(10.0)
    assert stats.max_level_m_bgl == pytest.approx(20.0)


def test_level_statistics_preserve_negative_values() -> None:
    frame = _frame(
        [
            ("S1", "key-a", "2024-01-01", -6.0),
            ("S1", "key-a", "2024-01-02", -2.0),
            ("S1", "key-a", "2024-01-03", -4.0),
        ]
    )

    stats = _service(frame).get_level_statistics()

    assert stats.mean_level_m_bgl == pytest.approx(-4.0)
    assert stats.min_level_m_bgl == pytest.approx(-6.0)
    assert stats.max_level_m_bgl == pytest.approx(-2.0)


def test_level_statistics_preserve_zero_values() -> None:
    frame = _frame(
        [
            ("S1", "key-a", "2024-01-01", 0.0),
            ("S1", "key-a", "2024-01-02", 0.0),
        ]
    )

    stats = _service(frame).get_level_statistics()

    assert stats.mean_level_m_bgl is not None
    assert stats.min_level_m_bgl is not None
    assert stats.max_level_m_bgl is not None
    assert stats.mean_level_m_bgl == 0.0
    assert stats.min_level_m_bgl == 0.0
    assert stats.max_level_m_bgl == 0.0


def test_level_statistics_of_single_valid_level_are_all_equal() -> None:
    frame = _frame(
        [
            ("S1", "key-a", "2024-01-01", np.nan),
            ("S1", "key-a", "2024-01-02", 7.25),
        ]
    )

    stats = _service(frame).get_level_statistics()

    assert stats.mean_level_m_bgl == pytest.approx(7.25)
    assert stats.min_level_m_bgl == pytest.approx(7.25)
    assert stats.max_level_m_bgl == pytest.approx(7.25)


def test_level_statistics_are_none_when_all_levels_are_missing() -> None:
    frame = _frame(
        [
            ("S1", "key-a", "2024-01-01", np.nan),
            ("S1", "key-a", "2024-01-02", None),
        ]
    )

    stats = _service(frame).get_level_statistics()

    assert isinstance(stats, GroundwaterLevelStatistics)
    assert stats.mean_level_m_bgl is None
    assert stats.min_level_m_bgl is None
    assert stats.max_level_m_bgl is None
    assert stats.unit == "m bgl"


def test_level_statistics_are_none_for_empty_dataframe() -> None:
    stats = _service(_empty_frame()).get_level_statistics()

    assert isinstance(stats, GroundwaterLevelStatistics)
    assert stats.mean_level_m_bgl is None
    assert stats.min_level_m_bgl is None
    assert stats.max_level_m_bgl is None


def test_level_statistics_missing_level_column_raises_key_error(
    readings: pd.DataFrame,
) -> None:
    frame = readings.drop(columns=[LEVEL_COLUMN])

    with pytest.raises(KeyError):
        _service(frame).get_level_statistics()


# --------------------------------------------------------------------------
# get_station_analytics
# --------------------------------------------------------------------------


def test_station_analytics_returns_station_analytics(readings: pd.DataFrame) -> None:
    result = _service(readings, known_keys=("key-a",)).get_station_analytics("key-a")

    assert isinstance(result, StationAnalytics)
    assert result.station_key == "key-a"


def test_station_analytics_computes_statistics_for_the_matching_station_only(
    readings: pd.DataFrame,
) -> None:
    service = _service(readings, known_keys=("key-a", "key-b"))

    a = service.get_station_analytics("key-a")
    b = service.get_station_analytics("key-b")

    assert a.mean_level_m_bgl == pytest.approx(15.0)
    assert a.min_level_m_bgl == pytest.approx(10.0)
    assert a.max_level_m_bgl == pytest.approx(20.0)
    assert b.mean_level_m_bgl == pytest.approx(-2.0)
    assert b.min_level_m_bgl == pytest.approx(-4.0)
    assert b.max_level_m_bgl == pytest.approx(0.0)


def test_station_analytics_reading_count_includes_rows_with_missing_levels(
    readings: pd.DataFrame,
) -> None:
    service = _service(readings, known_keys=("key-a", "key-b", "key-c"))

    assert service.get_station_analytics("key-a").reading_count == 3
    assert service.get_station_analytics("key-b").reading_count == 2
    assert service.get_station_analytics("key-c").reading_count == 2


def test_station_analytics_statistics_exclude_missing_levels_without_imputation(
    readings: pd.DataFrame,
) -> None:
    result = _service(readings, known_keys=("key-a",)).get_station_analytics("key-a")

    assert result.mean_level_m_bgl == pytest.approx(15.0)
    assert result.min_level_m_bgl == pytest.approx(10.0)


def test_station_analytics_preserves_zero_and_negative_levels(
    readings: pd.DataFrame,
) -> None:
    result = _service(readings, known_keys=("key-b",)).get_station_analytics("key-b")

    assert result.min_level_m_bgl == pytest.approx(-4.0)
    assert result.max_level_m_bgl is not None
    assert result.max_level_m_bgl == 0.0


def test_station_analytics_all_missing_levels_gives_none_statistics(
    readings: pd.DataFrame,
) -> None:
    result = _service(readings, known_keys=("key-c",)).get_station_analytics("key-c")

    assert isinstance(result, StationAnalytics)
    assert result.reading_count == 2
    assert result.mean_level_m_bgl is None
    assert result.min_level_m_bgl is None
    assert result.max_level_m_bgl is None


def test_station_analytics_unknown_station_returns_none(
    readings: pd.DataFrame,
) -> None:
    result = _service(readings, known_keys=("key-a",)).get_station_analytics(
        "key-unknown"
    )

    assert result is None


def test_station_analytics_unknown_station_does_not_fetch_readings(
    readings: pd.DataFrame,
) -> None:
    groundwater_repo = FakeGroundwaterRepository(readings)
    station_repo = FakeStationRepository(known_keys=("key-a",))
    service = AnalyticsService(
        groundwater_repository=groundwater_repo, station_repository=station_repo
    )

    result = service.get_station_analytics("key-unknown")

    assert result is None
    assert station_repo.requested_keys == ["key-unknown"]
    assert groundwater_repo.calls == 0


def test_station_analytics_fetches_readings_after_the_station_is_found(
    readings: pd.DataFrame,
) -> None:
    groundwater_repo = FakeGroundwaterRepository(readings)
    station_repo = FakeStationRepository(known_keys=("key-a",))
    service = AnalyticsService(
        groundwater_repository=groundwater_repo, station_repository=station_repo
    )

    service.get_station_analytics("key-a")

    assert station_repo.requested_keys == ["key-a"]
    assert groundwater_repo.calls == 1


@pytest.mark.parametrize("requested_key", ["KEY-A", "Key-A", "key-A"])
def test_station_analytics_matching_is_case_sensitive(
    readings: pd.DataFrame, requested_key: str
) -> None:
    service = _service(readings, known_keys=(requested_key,))

    with pytest.raises(ValueError):
        service.get_station_analytics(requested_key)


def test_station_analytics_matching_does_not_strip_whitespace(
    readings: pd.DataFrame,
) -> None:
    service = _service(readings, known_keys=(" key-a ",))

    with pytest.raises(ValueError):
        service.get_station_analytics(" key-a ")


def test_station_analytics_station_without_readings_raises_value_error(
    readings: pd.DataFrame,
) -> None:
    service = _service(readings, known_keys=("key-ghost",))

    with pytest.raises(ValueError):
        service.get_station_analytics("key-ghost")


def test_station_analytics_station_with_empty_readings_raises_value_error() -> None:
    service = _service(_empty_frame(), known_keys=("key-a",))

    with pytest.raises(ValueError):
        service.get_station_analytics("key-a")


def test_station_analytics_key_mapped_to_multiple_station_ids_raises_value_error() -> None:
    frame = _frame(
        [
            ("S1", "shared", "2024-01-01", 1.0),
            ("S2", "shared", "2024-01-02", 2.0),
            ("S3", "own", "2024-01-03", 3.0),
        ]
    )
    service = _service(frame, known_keys=("shared", "own"))

    with pytest.raises(ValueError):
        service.get_station_analytics("shared")


def test_station_analytics_ambiguity_check_ignores_other_station_keys() -> None:
    frame = _frame(
        [
            ("S1", "shared", "2024-01-01", 1.0),
            ("S2", "shared", "2024-01-02", 2.0),
            ("S3", "own", "2024-01-03", 3.0),
        ]
    )

    result = _service(frame, known_keys=("shared", "own")).get_station_analytics("own")

    assert result.reading_count == 1
    assert result.mean_level_m_bgl == pytest.approx(3.0)


def test_station_analytics_missing_station_key_column_raises_value_error(
    readings: pd.DataFrame,
) -> None:
    frame = readings.drop(columns=["station_key"])

    with pytest.raises(ValueError):
        _service(frame, known_keys=("key-a",)).get_station_analytics("key-a")


@pytest.mark.parametrize(
    "station_key", [None, 123, 1.5, ["key-a"], ("key-a",), b"key-a"]
)
def test_station_analytics_non_string_station_key_raises_type_error(
    readings: pd.DataFrame, station_key: object
) -> None:
    groundwater_repo = FakeGroundwaterRepository(readings)
    station_repo = FakeStationRepository(known_keys=("key-a",))
    service = AnalyticsService(
        groundwater_repository=groundwater_repo, station_repository=station_repo
    )

    with pytest.raises(TypeError):
        service.get_station_analytics(station_key)  # type: ignore[arg-type]

    assert station_repo.requested_keys == []
    assert groundwater_repo.calls == 0


@pytest.mark.parametrize("station_key", ["", " ", "   ", "\t", "\n", " \t\n "])
def test_station_analytics_blank_station_key_raises_value_error(
    readings: pd.DataFrame, station_key: str
) -> None:
    groundwater_repo = FakeGroundwaterRepository(readings)
    station_repo = FakeStationRepository(known_keys=("key-a",))
    service = AnalyticsService(
        groundwater_repository=groundwater_repo, station_repository=station_repo
    )

    with pytest.raises(ValueError):
        service.get_station_analytics(station_key)

    assert station_repo.requested_keys == []
    assert groundwater_repo.calls == 0


# --------------------------------------------------------------------------
# Repository errors
# --------------------------------------------------------------------------


@pytest.mark.parametrize("method_name", ["get_overview", "get_level_statistics"])
@pytest.mark.parametrize(
    "error",
    [RuntimeError("repository failure"), FileNotFoundError("data source missing")],
    ids=["runtime-error", "file-not-found"],
)
def test_groundwater_repository_exceptions_propagate_unchanged(
    method_name: str, error: Exception
) -> None:
    service = AnalyticsService(
        groundwater_repository=FakeGroundwaterRepository(error=error),
        station_repository=FakeStationRepository(),
    )

    with pytest.raises(type(error)) as excinfo:
        getattr(service, method_name)()

    assert excinfo.value is error


def test_groundwater_repository_exception_propagates_from_station_analytics() -> None:
    error = RuntimeError("readings unavailable")
    service = AnalyticsService(
        groundwater_repository=FakeGroundwaterRepository(error=error),
        station_repository=FakeStationRepository(known_keys=("key-a",)),
    )

    with pytest.raises(RuntimeError) as excinfo:
        service.get_station_analytics("key-a")

    assert excinfo.value is error


def test_station_repository_exception_propagates_without_fetching_readings(
    readings: pd.DataFrame,
) -> None:
    error = RuntimeError("station lookup failed")
    groundwater_repo = FakeGroundwaterRepository(readings)
    service = AnalyticsService(
        groundwater_repository=groundwater_repo,
        station_repository=FakeStationRepository(error=error),
    )

    with pytest.raises(RuntimeError) as excinfo:
        service.get_station_analytics("key-a")

    assert excinfo.value is error
    assert groundwater_repo.calls == 0


# --------------------------------------------------------------------------
# Data integrity
# --------------------------------------------------------------------------


def test_service_does_not_modify_repository_dataframe(
    readings: pd.DataFrame,
) -> None:
    snapshot = readings.copy(deep=True)
    service = _service(readings, known_keys=("key-a", "key-b", "key-c"))

    service.get_overview()
    service.get_level_statistics()
    service.get_station_analytics("key-a")
    service.get_station_analytics("key-b")
    service.get_station_analytics("key-c")
    service.get_station_analytics("key-unknown")

    assert_frame_equal(readings, snapshot)


def test_service_does_not_modify_dataframe_when_station_analytics_fails(
    readings: pd.DataFrame,
) -> None:
    snapshot = readings.copy(deep=True)
    service = _service(readings, known_keys=("KEY-A", "key-ghost"))

    with pytest.raises(ValueError):
        service.get_station_analytics("KEY-A")
    with pytest.raises(ValueError):
        service.get_station_analytics("key-ghost")
    with pytest.raises(ValueError):
        service.get_station_analytics("   ")

    assert_frame_equal(readings, snapshot)


def test_missing_levels_remain_missing_in_source_dataframe_after_service_calls(
    readings: pd.DataFrame,
) -> None:
    missing_before = int(readings[LEVEL_COLUMN].isna().sum())
    service = _service(readings, known_keys=("key-a", "key-c"))

    service.get_overview()
    service.get_level_statistics()
    service.get_station_analytics("key-a")
    service.get_station_analytics("key-c")

    assert missing_before == 3
    assert int(readings[LEVEL_COLUMN].isna().sum()) == missing_before
    assert int((readings[LEVEL_COLUMN] == 0.0).sum()) == 1


def test_repeated_calls_return_consistent_results(readings: pd.DataFrame) -> None:
    service = _service(readings, known_keys=("key-a",))

    first_overview = service.get_overview()
    second_overview = service.get_overview()
    first_station = service.get_station_analytics("key-a")
    second_station = service.get_station_analytics("key-a")

    assert first_overview == second_overview
    assert first_station == second_station


def test_all_missing_dataset_fabricates_no_statistics_anywhere() -> None:
    frame = _frame(
        [
            ("S1", "key-a", "2024-01-01", np.nan),
            ("S1", "key-a", "2024-01-02", None),
        ]
    )
    service = _service(frame, known_keys=("key-a",))

    overview = service.get_overview()
    stats = service.get_level_statistics()
    station = service.get_station_analytics("key-a")

    assert overview.valid_readings == 0
    assert overview.missing_readings == 2
    assert (stats.mean_level_m_bgl, stats.min_level_m_bgl, stats.max_level_m_bgl) == (
        None,
        None,
        None,
    )
    assert station.reading_count == 2
    assert (
        station.mean_level_m_bgl,
        station.min_level_m_bgl,
        station.max_level_m_bgl,
    ) == (None, None, None)
