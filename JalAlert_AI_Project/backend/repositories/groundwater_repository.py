"""Repository for the cleaned Kalaburagi groundwater readings.

Reads ``data/cleaned/kalaburagi_groundwater_clean.csv`` with pandas and adds the
derived ``station_id`` column. It does not import Streamlit, and it does not
cache, impute or modify any source value.
"""

from pathlib import Path

import pandas as pd

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
_RELATIVE_CSV_PATH = Path("data") / "cleaned" / "kalaburagi_groundwater_clean.csv"

_REQUIRED_COLUMNS = (
    "Station",
    "Latitude",
    "Longitude",
    "record_date",
    "groundwater_level_m_bgl",
)


class GroundwaterRepository:
    """Read access to the cleaned groundwater readings CSV."""

    csv_path: Path = _PROJECT_ROOT / _RELATIVE_CSV_PATH

    def get_all_readings(self) -> pd.DataFrame:
        """Return every reading row, with ``record_date`` parsed and ``station_id`` added.

        All original columns are preserved. ``station_id`` is built exactly as in
        ``jalalert/data.py``: the station name plus the latitude and longitude
        rounded to 4 decimals. Missing groundwater levels, coordinates and dates
        stay missing; nothing is imputed.

        Returns:
            A new DataFrame with the source columns plus ``station_id``.

        Raises:
            FileNotFoundError: If the CSV file does not exist.
            ValueError: If required source columns are missing, or if
                ``record_date`` contains a value that cannot be parsed as a date.
        """
        if not self.csv_path.is_file():
            raise FileNotFoundError(
                f"Groundwater readings file not found: {_RELATIVE_CSV_PATH.as_posix()}"
            )

        gw = pd.read_csv(self.csv_path)

        missing = [column for column in _REQUIRED_COLUMNS if column not in gw.columns]
        if missing:
            raise ValueError(
                f"Groundwater readings file {_RELATIVE_CSV_PATH.as_posix()} is missing "
                f"required columns: {', '.join(missing)}"
            )

        gw["record_date"] = pd.to_datetime(gw["record_date"])
        gw["station_id"] = (
            gw["Station"] + " (" + gw["Latitude"].round(4).astype(str)
            + ", " + gw["Longitude"].round(4).astype(str) + ")"
        )
        return gw