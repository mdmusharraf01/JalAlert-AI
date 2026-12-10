
"""Permanent regression tests for StationRepository."""

from datetime import datetime

import pandas as pd
import pytest

from backend.repositories.station_repository import (
    StationRepository,
    _REQUIRED_COLUMNS,
)
from backend.schemas.groundwater import GroundwaterStationSummary


def make_row(**overrides):
    """Return one valid station-summary CSV row."""
    row = {
        "station_key": "AFZALPUR1",
        "Station": "Afzalpur",
        "Village": "Afzalpur",
        "latitude": 17.2,
        "longitude": 76.3583,
        "reading_count": 10,
        "first_reading": "2021-01-10",
        "last_reading": "2024-08-25",
        "mean_level_m_bgl": 5.0,
        "min_level_m_bgl": 2.0,
        "max_level_m_bgl": 8.0,
    }
    row.update(overrides)
    return row


def write_csv(tmp_path, rows, filename="stations.csv"):
    """Write test rows to a temporary CSV and return its path."""
    path = tmp_path / filename
    pd.DataFrame(rows).to_csv(path, index=False)
    return path


def make_repository(csv_path):
    """Create a repository pointing to a temporary CSV."""
    repository = StationRepository()
    repository.csv_path = csv_path
    return repository


# ---------------------------------------------------------------------------
# Basic CSV loading and schema conversion
# ---------------------------------------------------------------------------


def test_get_all_stations_returns_validated_station_models(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    stations = repository.get_all_stations()

    assert len(stations) == 1
    assert isinstance(stations[0], GroundwaterStationSummary)
    assert stations[0].station_key == "AFZALPUR1"
    assert stations[0].station == "Afzalpur"
    assert stations[0].village == "Afzalpur"


def test_get_all_stations_returns_empty_list_for_header_only_csv(tmp_path):
    import pandas as pd

    path = tmp_path / "stations.csv"

    columns = [
        "station_key",
        "Station",
        "Village",
        "latitude",
        "longitude",
        "reading_count",
        "first_reading",
        "last_reading",
        "mean_level_m_bgl",
        "min_level_m_bgl",
        "max_level_m_bgl",
    ]

    pd.DataFrame(columns=columns).to_csv(path, index=False)

    repository = make_repository(path)

    stations = repository.get_all_stations()

    assert stations == []


def test_get_all_stations_preserves_csv_row_order(tmp_path):
    rows = [
        make_row(station_key="STATION_C", Station="Station C"),
        make_row(station_key="STATION_A", Station="Station A"),
        make_row(station_key="STATION_B", Station="Station B"),
    ]
    path = write_csv(tmp_path, rows)
    repository = make_repository(path)

    stations = repository.get_all_stations()

    assert [station.station_key for station in stations] == [
        "STATION_C",
        "STATION_A",
        "STATION_B",
    ]


def test_get_all_stations_renames_station_and_village_columns(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    station = repository.get_all_stations()[0]

    assert station.station == "Afzalpur"
    assert station.village == "Afzalpur"
    assert not hasattr(station, "Station")
    assert not hasattr(station, "Village")


def test_get_all_stations_converts_missing_village_to_none(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(Village=None)],
    )
    repository = make_repository(path)

    station = repository.get_all_stations()[0]

    assert station.village is None


def test_get_all_stations_ignores_extra_csv_columns(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(unused_column="extra data")],
    )
    repository = make_repository(path)

    stations = repository.get_all_stations()

    assert len(stations) == 1
    assert stations[0].station_key == "AFZALPUR1"


def test_get_all_stations_parses_dates_as_python_datetimes(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    station = repository.get_all_stations()[0]

    assert isinstance(station.first_reading, datetime)
    assert isinstance(station.last_reading, datetime)
    assert station.first_reading == datetime(2021, 1, 10)
    assert station.last_reading == datetime(2024, 8, 25)


def test_get_all_stations_preserves_numeric_values(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    station = repository.get_all_stations()[0]

    assert station.latitude == pytest.approx(17.2)
    assert station.longitude == pytest.approx(76.3583)
    assert station.reading_count == 10
    assert station.mean_level_m_bgl == pytest.approx(5.0)
    assert station.min_level_m_bgl == pytest.approx(2.0)
    assert station.max_level_m_bgl == pytest.approx(8.0)


# ---------------------------------------------------------------------------
# File handling
# ---------------------------------------------------------------------------


def test_get_all_stations_raises_file_not_found_error(tmp_path):
    repository = make_repository(tmp_path / "missing.csv")

    with pytest.raises(FileNotFoundError, match="Station summary file not found"):
        repository.get_all_stations()


def test_get_all_stations_reads_configured_csv_path(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    assert repository.csv_path == path
    assert len(repository.get_all_stations()) == 1


# ---------------------------------------------------------------------------
# Required-column validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("missing_column", _REQUIRED_COLUMNS)
def test_get_all_stations_rejects_each_missing_required_column(
    tmp_path, missing_column
):
    row = make_row()
    frame = pd.DataFrame([row]).drop(columns=[missing_column])
    path = tmp_path / "missing_column.csv"
    frame.to_csv(path, index=False)
    repository = make_repository(path)

    with pytest.raises(ValueError, match="missing required columns"):
        repository.get_all_stations()


def test_missing_required_columns_error_names_missing_column(tmp_path):
    frame = pd.DataFrame(
        [
            {
                key: value
                for key, value in make_row().items()
                if key != "station_key"
            }
        ]
    )
    path = tmp_path / "missing_station_key.csv"
    frame.to_csv(path, index=False)
    repository = make_repository(path)

    with pytest.raises(ValueError, match="station_key"):
        repository.get_all_stations()


# ---------------------------------------------------------------------------
# Date parsing and timezone validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "date_column",
    ["first_reading", "last_reading"],
)
def test_get_all_stations_rejects_unparseable_dates(
    tmp_path, date_column
):
    path = write_csv(
        tmp_path,
        [make_row(**{date_column: "not-a-date"})],
    )
    repository = make_repository(path)

    with pytest.raises(
        ValueError,
        match=f"Column '{date_column}'.*cannot be parsed as dates",
    ):
        repository.get_all_stations()


@pytest.mark.parametrize(
    "date_column",
    ["first_reading", "last_reading"],
)
def test_get_all_stations_rejects_timezone_aware_dates(
    tmp_path, date_column
):
    path = write_csv(
        tmp_path,
        [make_row(**{date_column: "2024-08-25T10:00:00+05:30"})],
    )
    repository = make_repository(path)

    with pytest.raises(
        ValueError,
        match=f"Column '{date_column}'.*timezone-naive",
    ):
        repository.get_all_stations()


# ---------------------------------------------------------------------------
# Schema validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("column", "invalid_value"),
    [
        ("latitude", 999),
        ("longitude", 999),
        ("reading_count", 0),
        ("mean_level_m_bgl", float("inf")),
        ("min_level_m_bgl", float("nan")),
        ("station_key", ""),
        ("Station", ""),
    ],
)
def test_get_all_stations_rejects_invalid_schema_values(
    tmp_path, column, invalid_value
):
    path = write_csv(
        tmp_path,
        [make_row(**{column: invalid_value})],
    )
    repository = make_repository(path)

    with pytest.raises(ValueError, match="Invalid station summary at CSV line 2"):
        repository.get_all_stations()


def test_get_all_stations_reports_correct_csv_line_for_invalid_row(tmp_path):
    rows = [
        make_row(station_key="VALID1", Station="Valid Station"),
        make_row(
            station_key="INVALID1",
            Station="Invalid Station",
            latitude=999,
        ),
    ]
    path = write_csv(tmp_path, rows)
    repository = make_repository(path)

    with pytest.raises(
        ValueError,
        match="Invalid station summary at CSV line 3",
    ):
        repository.get_all_stations()


def test_get_all_stations_rejects_first_reading_after_last_reading(tmp_path):
    path = write_csv(
        tmp_path,
        [
            make_row(
                first_reading="2024-08-25",
                last_reading="2021-01-10",
            )
        ],
    )
    repository = make_repository(path)

    with pytest.raises(ValueError, match="Invalid station summary at CSV line 2"):
        repository.get_all_stations()


def test_get_all_stations_rejects_invalid_groundwater_level_ordering(tmp_path):
    path = write_csv(
        tmp_path,
        [
            make_row(
                mean_level_m_bgl=10.0,
                min_level_m_bgl=2.0,
                max_level_m_bgl=8.0,
            )
        ],
    )
    repository = make_repository(path)

    with pytest.raises(ValueError, match="Invalid station summary at CSV line 2"):
        repository.get_all_stations()


# ---------------------------------------------------------------------------
# Station lookup
# ---------------------------------------------------------------------------


def test_get_station_by_key_returns_matching_station(tmp_path):
    path = write_csv(
        tmp_path,
        [
            make_row(station_key="AFZALPUR1"),
            make_row(station_key="ALAND1", Station="Aland"),
        ],
    )
    repository = make_repository(path)

    station = repository.get_station_by_key("ALAND1")

    assert isinstance(station, GroundwaterStationSummary)
    assert station.station_key == "ALAND1"
    assert station.station == "Aland"


def test_get_station_by_key_returns_none_for_unknown_key(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    station = repository.get_station_by_key("UNKNOWN")

    assert station is None


def test_get_station_by_key_is_case_sensitive(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(station_key="AFZALPUR1")],
    )
    repository = make_repository(path)

    station = repository.get_station_by_key("afzalpur1")

    assert station is None


def test_get_station_by_key_does_not_strip_whitespace(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(station_key="AFZALPUR1")],
    )
    repository = make_repository(path)

    station = repository.get_station_by_key(" AFZALPUR1 ")

    assert station is None


def test_get_station_by_key_preserves_exact_whitespace_in_valid_key(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(station_key=" AFZALPUR1 ")],
    )
    repository = make_repository(path)

    station = repository.get_station_by_key(" AFZALPUR1 ")

    assert station is not None
    assert station.station_key == " AFZALPUR1 "


def test_get_station_by_key_rejects_duplicate_matching_keys(tmp_path):
    rows = [
        make_row(station_key="AFZALPUR1", Station="Station A"),
        make_row(station_key="AFZALPUR1", Station="Station B"),
    ]
    path = write_csv(tmp_path, rows)
    repository = make_repository(path)

    with pytest.raises(
        ValueError,
        match="matches 2 stations",
    ):
        repository.get_station_by_key("AFZALPUR1")


def test_get_station_by_key_allows_duplicate_keys_when_not_queried(tmp_path):
    rows = [
        make_row(station_key="DUPLICATE", Station="Station A"),
        make_row(station_key="DUPLICATE", Station="Station B"),
        make_row(station_key="UNIQUE", Station="Unique Station"),
    ]
    path = write_csv(tmp_path, rows)
    repository = make_repository(path)

    station = repository.get_station_by_key("UNIQUE")

    assert station is not None
    assert station.station_key == "UNIQUE"


# ---------------------------------------------------------------------------
# Lookup input validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "station_key",
    [None, 123, 1.5, True, [], {}],
)
def test_get_station_by_key_rejects_non_string_keys(
    tmp_path, station_key
):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    with pytest.raises(TypeError, match="station_key must be a string"):
        repository.get_station_by_key(station_key)


@pytest.mark.parametrize(
    "station_key",
    ["", " ", "   ", "\t", "\n"],
)
def test_get_station_by_key_rejects_empty_or_whitespace_keys(
    tmp_path, station_key
):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    with pytest.raises(
        ValueError,
        match="station_key must not be empty or whitespace only",
    ):
        repository.get_station_by_key(station_key)


def test_get_station_by_key_validates_key_before_reading_csv(tmp_path):
    repository = make_repository(tmp_path / "missing.csv")

    with pytest.raises(TypeError):
        repository.get_station_by_key(123)

    with pytest.raises(ValueError):
        repository.get_station_by_key(" ")

# ---------------------------------------------------------------------------
# Data integrity
# ---------------------------------------------------------------------------


def test_get_all_stations_does_not_modify_source_csv(tmp_path):
    rows = [
        make_row(station_key="A"),
        make_row(station_key="B", Station="Station B"),
    ]
    path = write_csv(tmp_path, rows)
    original_contents = path.read_bytes()
    repository = make_repository(path)

    repository.get_all_stations()

    assert path.read_bytes() == original_contents


def test_repeated_repository_calls_return_consistent_results(tmp_path):
    path = write_csv(
        tmp_path,
        [
            make_row(station_key="A"),
            make_row(station_key="B", Station="Station B"),
        ],
    )
    repository = make_repository(path)

    first = repository.get_all_stations()
    second = repository.get_all_stations()

    assert first == second
    assert first is not second


def test_lookup_and_list_calls_return_consistent_station_data(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    listed = repository.get_all_stations()[0]
    looked_up = repository.get_station_by_key("AFZALPUR1")

    assert looked_up == listed
