
"""Permanent regression tests for GroundwaterRepository."""

import pandas as pd
import pytest

from backend.repositories.groundwater_repository import (
    GroundwaterRepository,
    _REQUIRED_COLUMNS,
)


def make_row(**overrides):
    """Return one valid groundwater-reading CSV row."""
    row = {
        "Station": "Afzalpur",
        "Latitude": 17.20004,
        "Longitude": 76.35834,
        "record_date": "2024-08-25",
        "groundwater_level_m_bgl": 5.25,
        "Village": "Afzalpur",
        "Block": "Afzalpur",
        "RL_MSL": 450.5,
    }
    row.update(overrides)
    return row


def write_csv(tmp_path, rows, filename="groundwater.csv"):
    """Write test rows to a temporary CSV and return its path."""
    path = tmp_path / filename
    pd.DataFrame(rows).to_csv(path, index=False)
    return path


def make_repository(csv_path):
    """Create a repository pointing to a temporary CSV."""
    repository = GroundwaterRepository()
    repository.csv_path = csv_path
    return repository


# ---------------------------------------------------------------------------
# Basic CSV loading
# ---------------------------------------------------------------------------


def test_get_all_readings_returns_dataframe(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert isinstance(result, pd.DataFrame)
    assert len(result) == 1


def test_get_all_readings_preserves_all_original_columns(tmp_path):
    row = make_row(custom_column="preserved")
    path = write_csv(tmp_path, [row])
    repository = make_repository(path)

    result = repository.get_all_readings()

    for column in row:
        assert column in result.columns

    assert result.loc[0, "custom_column"] == "preserved"


def test_get_all_readings_adds_station_id_column(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert "station_id" in result.columns


def test_get_all_readings_preserves_csv_row_order(tmp_path):
    rows = [
        make_row(Station="Station C"),
        make_row(Station="Station A"),
        make_row(Station="Station B"),
    ]
    path = write_csv(tmp_path, rows)
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert result["Station"].tolist() == [
        "Station C",
        "Station A",
        "Station B",
    ]


def test_get_all_readings_returns_empty_dataframe_for_header_only_csv(
    tmp_path,
):
    path = tmp_path / "groundwater.csv"

    pd.DataFrame(columns=list(_REQUIRED_COLUMNS)).to_csv(
        path,
        index=False,
    )

    repository = make_repository(path)

    result = repository.get_all_readings()

    assert isinstance(result, pd.DataFrame)
    assert result.empty
    assert "station_id" in result.columns


# ---------------------------------------------------------------------------
# Required-column validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("missing_column", _REQUIRED_COLUMNS)
def test_missing_required_column_raises_value_error(
    tmp_path, missing_column
):
    row = make_row()
    del row[missing_column]

    path = write_csv(tmp_path, [row])
    repository = make_repository(path)

    with pytest.raises(ValueError, match=missing_column):
        repository.get_all_readings()


def test_missing_required_columns_are_reported_together(tmp_path):
    row = make_row()
    del row["Station"]
    del row["Latitude"]

    path = write_csv(tmp_path, [row])
    repository = make_repository(path)

    with pytest.raises(ValueError) as exc_info:
        repository.get_all_readings()

    message = str(exc_info.value)
    assert "Station" in message
    assert "Latitude" in message


# ---------------------------------------------------------------------------
# Date parsing
# ---------------------------------------------------------------------------


def test_get_all_readings_parses_record_date(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert pd.api.types.is_datetime64_any_dtype(result["record_date"])
    assert result.loc[0, "record_date"] == pd.Timestamp("2024-08-25")


def test_invalid_record_date_raises_value_error(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(record_date="not-a-valid-date")],
    )
    repository = make_repository(path)

    with pytest.raises(ValueError):
        repository.get_all_readings()


def test_missing_record_date_remains_missing(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(record_date=None)],
    )
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert pd.isna(result.loc[0, "record_date"])


# ---------------------------------------------------------------------------
# Station ID generation
# ---------------------------------------------------------------------------


def test_station_id_uses_station_name_and_rounded_coordinates(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    result = repository.get_all_readings()

    expected = "Afzalpur (17.2, 76.3583)"
    assert result.loc[0, "station_id"] == expected


def test_station_id_rounds_coordinates_to_four_decimal_places(tmp_path):
    path = write_csv(
        tmp_path,
        [
            make_row(
                Latitude=17.234567,
                Longitude=76.987654,
            )
        ],
    )
    repository = make_repository(path)

    result = repository.get_all_readings()

    expected = (
        "Afzalpur ("
        + str(round(17.234567, 4))
        + ", "
        + str(round(76.987654, 4))
        + ")"
    )
    assert result.loc[0, "station_id"] == expected


def test_same_station_name_with_different_coordinates_has_different_ids(
    tmp_path,
):
    rows = [
        make_row(Station="Mallabad", Latitude=17.1, Longitude=76.2),
        make_row(Station="Mallabad", Latitude=17.2, Longitude=76.3),
    ]
    path = write_csv(tmp_path, rows)
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert result.loc[0, "station_id"] != result.loc[1, "station_id"]


def test_same_name_and_rounded_coordinates_produce_same_station_id(
    tmp_path,
):
    rows = [
        make_row(
            Station="Mallabad",
            Latitude=17.20001,
            Longitude=76.30001,
        ),
        make_row(
            Station="Mallabad",
            Latitude=17.20002,
            Longitude=76.30002,
        ),
    ]
    path = write_csv(tmp_path, rows)
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert result.loc[0, "station_id"] == result.loc[1, "station_id"]


def test_station_id_matches_existing_data_loader_logic(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    result = repository.get_all_readings()

    expected = (
        result["Station"]
        + " ("
        + result["Latitude"].round(4).astype(str)
        + ", "
        + result["Longitude"].round(4).astype(str)
        + ")"
    )

    pd.testing.assert_series_equal(
        result["station_id"],
        expected.rename("station_id"),
    )


# ---------------------------------------------------------------------------
# Missing values and source-data preservation
# ---------------------------------------------------------------------------


def test_missing_groundwater_level_remains_missing(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(groundwater_level_m_bgl=None)],
    )
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert pd.isna(result.loc[0, "groundwater_level_m_bgl"])


def test_negative_groundwater_level_is_preserved(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(groundwater_level_m_bgl=-1.5)],
    )
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert result.loc[0, "groundwater_level_m_bgl"] == pytest.approx(-1.5)


def test_missing_coordinates_remain_missing_in_original_columns(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(Latitude=None, Longitude=None)],
    )
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert pd.isna(result.loc[0, "Latitude"])
    assert pd.isna(result.loc[0, "Longitude"])


def test_source_csv_is_not_modified(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    original = path.read_bytes()

    repository = make_repository(path)
    repository.get_all_readings()

    assert path.read_bytes() == original


def test_repeated_repository_calls_return_consistent_results(tmp_path):
    path = write_csv(tmp_path, [make_row()])
    repository = make_repository(path)

    first = repository.get_all_readings()
    second = repository.get_all_readings()

    pd.testing.assert_frame_equal(first, second)


# ---------------------------------------------------------------------------
# File handling
# ---------------------------------------------------------------------------


def test_missing_csv_file_raises_file_not_found_error(tmp_path):
    path = tmp_path / "missing.csv"
    repository = make_repository(path)

    with pytest.raises(FileNotFoundError, match="Groundwater readings file"):
        repository.get_all_readings()


def test_repository_reads_configured_csv_path(tmp_path):
    path = write_csv(
        tmp_path,
        [make_row(Station="Custom Station")],
    )
    repository = make_repository(path)

    result = repository.get_all_readings()

    assert result.loc[0, "Station"] == "Custom Station"
