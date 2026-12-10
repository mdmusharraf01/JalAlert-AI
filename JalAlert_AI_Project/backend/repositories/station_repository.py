"""Repository for the cleaned Kalaburagi station summary data.

Reads ``data/cleaned/kalaburagi_groundwater_station_summary.csv`` with pandas and
returns validated ``GroundwaterStationSummary`` models. Source values are passed
through unchanged: nothing is recalculated, aggregated, imputed or normalised.
There is no caching and no Streamlit dependency.
"""

from pathlib import Path
from typing import Any

import pandas as pd
from pydantic import ValidationError

from backend.schemas.groundwater import GroundwaterStationSummary

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
_RELATIVE_CSV_PATH = Path("data") / "cleaned" / "kalaburagi_groundwater_station_summary.csv"

_REQUIRED_COLUMNS = (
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
)
_COLUMN_RENAMES = {"Station": "station", "Village": "village"}
_DATE_COLUMNS = ("first_reading", "last_reading")


def _to_native(value: Any) -> Any:
    """Return ``None`` for missing values (NaN/NaT/None) and a Python ``datetime`` for timestamps.

    Any other value is returned unchanged, so a missing village stays ``None``
    rather than becoming ``"nan"`` or an empty string.
    """
    if pd.isna(value):
        return None
    if isinstance(value, pd.Timestamp):
        return value.to_pydatetime()
    return value


class StationRepository:
    """Read access to the station summary CSV."""

    csv_path: Path = _PROJECT_ROOT / _RELATIVE_CSV_PATH

    def get_all_stations(self) -> list[GroundwaterStationSummary]:
        """Return every station summary, in CSV order, each validated by the schema.

        Only the columns of the schema are read; ``Station`` and ``Village`` are
        renamed to ``station`` and ``village``. Dates are parsed as
        timezone-naive datetimes. Missing values become ``None``.

        Raises:
            FileNotFoundError: If the CSV file does not exist.
            ValueError: If required columns are missing, a date column cannot be
                parsed (or is timezone-aware), or a row fails schema validation.
        """
        if not self.csv_path.is_file():
            raise FileNotFoundError(
                f"Station summary file not found: {_RELATIVE_CSV_PATH.as_posix()}"
            )

        frame = pd.read_csv(self.csv_path)

        missing = [column for column in _REQUIRED_COLUMNS if column not in frame.columns]
        if missing:
            raise ValueError(
                f"Station summary file {_RELATIVE_CSV_PATH.as_posix()} is missing "
                f"required columns: {', '.join(missing)}"
            )

        frame = frame[list(_REQUIRED_COLUMNS)].rename(columns=_COLUMN_RENAMES)

        for column in _DATE_COLUMNS:
            try:
                parsed = pd.to_datetime(frame[column])
            except (ValueError, TypeError) as exc:
                raise ValueError(
                    f"Column '{column}' in {_RELATIVE_CSV_PATH.as_posix()} contains "
                    "values that cannot be parsed as dates."
                ) from exc
            if isinstance(parsed.dtype, pd.DatetimeTZDtype):
                raise ValueError(
                    f"Column '{column}' in {_RELATIVE_CSV_PATH.as_posix()} must be "
                    "timezone-naive but contains time zone information."
                )
            frame[column] = parsed

        stations: list[GroundwaterStationSummary] = []
        for position, record in enumerate(frame.to_dict(orient="records")):
            row = {key: _to_native(value) for key, value in record.items()}
            try:
                stations.append(GroundwaterStationSummary(**row))
            except ValidationError as exc:
                problems = "; ".join(
                    f"{'.'.join(str(part) for part in error['loc'])}: {error['msg']}"
                    for error in exc.errors()
                )
                # CSV line number: +2 for the header line and 1-based counting.
                raise ValueError(
                    f"Invalid station summary at CSV line {position + 2}: {problems}"
                ) from exc
        return stations

    def get_station_by_key(self, station_key: str) -> GroundwaterStationSummary | None:
        """Return the station whose ``station_key`` exactly equals the given key, or ``None``.

        The key is matched exactly as given (case-sensitive, no stripping or
        other normalisation).

        Raises:
            TypeError: If ``station_key`` is not a string.
            ValueError: If ``station_key`` is empty or whitespace only, or if more
                than one station has this key (the match would be ambiguous).
            FileNotFoundError: If the CSV file does not exist.
        """
        if not isinstance(station_key, str):
            raise TypeError(f"station_key must be a string, got {type(station_key).__name__}.")
        if not station_key.strip():
            raise ValueError("station_key must not be empty or whitespace only.")

        matches = [s for s in self.get_all_stations() if s.station_key == station_key]
        if len(matches) > 1:
            raise ValueError(
                f"station_key {station_key!r} matches {len(matches)} stations; "
                "it does not identify a single station."
            )
        return matches[0] if matches else None