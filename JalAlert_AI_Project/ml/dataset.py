"""Next-observation groundwater forecasting dataset for JalAlert-AI.

Builds one sample per (station, next valid observation). Features come only
from that station's readings strictly before the target, and the forecast
origin is the latest of those readings. Units are metres below ground level
(m bgl); larger values mean a deeper water table.

Column groups in the returned DataFrame, in this order:

* METADATA_COLUMNS: identification and reporting only. Never use as features.
* FEATURE_COLUMNS: the only columns that may be passed to a model.
* TARGET_COLUMN: the groundwater level at the target date.

The target date, forecast horizon, target month and target level are
outcome-side information and are deliberately excluded from FEATURE_COLUMNS.
Coordinates and station identifiers are also excluded from the features.

This module reads no files and has no Streamlit dependency.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

# --- Input column names (as produced by jalalert.data.load_groundwater) -------
STATION_COL = "station_id"
DATE_COL = "record_date"
LEVEL_COL = "groundwater_level_m_bgl"
REQUIRED_INPUT_COLUMNS = [STATION_COL, DATE_COL, LEVEL_COL]

# --- Output column groups -----------------------------------------------------
METADATA_COLUMNS = [
    "station_id",
    "origin_date",
    "target_date",
    "forecast_horizon_days",
    "target_month",
]

FEATURE_COLUMNS = [
    "last_level",            # reading at the forecast origin
    "previous_level",        # reading one observation before the origin
    "level_2_back",          # reading two observations before the origin
    "level_3_back",          # reading three observations before the origin
    "history_mean",          # mean of all readings up to and including origin
    "history_std",           # sample std (ddof=1) of the same readings
    "last_change",           # last_level - previous_level
    "days_since_previous",   # days between origin and the reading before it
    "history_count",         # number of valid readings up to origin
    "origin_month",          # calendar month of the origin date
    "origin_year",           # calendar year of the origin date
]

TARGET_COLUMN = "target_level"

DATASET_COLUMNS = METADATA_COLUMNS + FEATURE_COLUMNS + [TARGET_COLUMN]

_DTYPES = {
    "station_id": "str",
    "origin_date": "datetime64[ns]",
    "target_date": "datetime64[ns]",
    "forecast_horizon_days": "int64",
    "target_month": "int64",
    "last_level": "float64",
    "previous_level": "float64",
    "level_2_back": "float64",
    "level_3_back": "float64",
    "history_mean": "float64",
    "history_std": "float64",
    "last_change": "float64",
    "days_since_previous": "float64",
    "history_count": "int64",
    "origin_month": "int64",
    "origin_year": "int64",
    "target_level": "float64",
}


def _validate_inputs(gw: pd.DataFrame, min_history: int) -> None:
    """Raise a descriptive error if the arguments are unusable."""
    if not isinstance(gw, pd.DataFrame):
        raise TypeError(f"gw must be a pandas DataFrame, got {type(gw).__name__}.")

    if isinstance(min_history, bool) or not isinstance(min_history, (int, np.integer)):
        raise TypeError(
            f"min_history must be an integer, got {type(min_history).__name__}."
        )
    if min_history < 1:
        raise ValueError(f"min_history must be >= 1, got {min_history}.")

    missing = [c for c in REQUIRED_INPUT_COLUMNS if c not in gw.columns]
    if missing:
        raise ValueError(
            f"Groundwater DataFrame is missing required column(s): {missing}. "
            f"Available columns: {list(gw.columns)}."
        )


def _prepare_valid_readings(gw: pd.DataFrame) -> pd.DataFrame:
    """Return valid readings sorted by station and date, one row per station-date.

    Rows with a missing station ID, unparseable date, or missing/non-finite
    groundwater level are dropped. Nothing is imputed. Exact duplicate
    station-date readings are collapsed; conflicting duplicates raise an error
    because choosing between them would be arbitrary.
    """
    base = gw[REQUIRED_INPUT_COLUMNS].reset_index(drop=True)

    df = pd.DataFrame(
        {
            STATION_COL: base[STATION_COL],
            DATE_COL: pd.to_datetime(base[DATE_COL], errors="coerce").dt.normalize(),
            LEVEL_COL: pd.to_numeric(base[LEVEL_COL], errors="coerce"),
        }
    )

    station_ok = (
        df[STATION_COL].notna()
        & df[STATION_COL].astype("string").str.strip().ne("").fillna(False).astype(bool)
    )
    date_ok = df[DATE_COL].notna()
    level_ok = np.isfinite(df[LEVEL_COL].to_numpy(dtype=float))

    valid = df[station_ok.to_numpy() & date_ok.to_numpy() & level_ok].copy()

    key = [STATION_COL, DATE_COL]
    dup_mask = valid.duplicated(subset=key, keep=False)
    if dup_mask.any():
        per_key = valid[dup_mask].groupby(key)[LEVEL_COL].nunique()
        conflicting = per_key[per_key > 1]
        if len(conflicting) > 0:
            examples = [
                f"{sid} @ {pd.Timestamp(d).date()}"
                for sid, d in conflicting.index[:5]
            ]
            raise ValueError(
                f"{len(conflicting)} station-date key(s) have conflicting "
                f"groundwater values (e.g. {examples}). Resolve these upstream; "
                "they will not be averaged or picked silently."
            )
        valid = valid.drop_duplicates(subset=key, keep="first")

    return valid.sort_values(key, kind="mergesort").reset_index(drop=True)


def _station_samples(
    station_id: str,
    dates: pd.DatetimeIndex,
    levels: np.ndarray,
    min_history: int,
) -> list[dict]:
    """Build all next-observation samples for one station.

    ``dates``/``levels`` are this station's valid readings in chronological
    order. For the target at position k, features use only ``levels[:k]``
    (strictly earlier readings); the origin is position k-1.
    """
    records: list[dict] = []
    n = len(levels)

    for k in range(min_history, n):
        history = levels[:k]          # strictly before the target
        origin_date = dates[k - 1]
        target_date = dates[k]

        last_level = float(levels[k - 1])
        previous_level = float(levels[k - 2]) if k >= 2 else np.nan
        level_2_back = float(levels[k - 3]) if k >= 3 else np.nan
        level_3_back = float(levels[k - 4]) if k >= 4 else np.nan

        records.append(
            {
                # metadata
                "station_id": station_id,
                "origin_date": origin_date,
                "target_date": target_date,
                "forecast_horizon_days": int((target_date - origin_date).days),
                "target_month": int(target_date.month),
                # features
                "last_level": last_level,
                "previous_level": previous_level,
                "level_2_back": level_2_back,
                "level_3_back": level_3_back,
                "history_mean": float(history.mean()),
                "history_std": float(history.std(ddof=1)) if k >= 2 else np.nan,
                "last_change": last_level - previous_level if k >= 2 else np.nan,
                "days_since_previous": (
                    float((origin_date - dates[k - 2]).days) if k >= 2 else np.nan
                ),
                "history_count": int(k),
                "origin_month": int(origin_date.month),
                "origin_year": int(origin_date.year),
                # target
                "target_level": float(levels[k]),
            }
        )
    return records


def _empty_dataset() -> pd.DataFrame:
    """Empty DataFrame with the standard columns and dtypes."""
    return pd.DataFrame(
        {col: pd.Series(dtype=_DTYPES[col]) for col in DATASET_COLUMNS}
    )


def build_next_observation_dataset(
    gw: pd.DataFrame, min_history: int = 5
) -> pd.DataFrame:
    """Build the station-level next-observation forecasting dataset.

    Each row is one station's next valid reading (the target), predicted from
    that station's earlier valid readings. Horizons are irregular (the gap to
    the next available survey), so this is NOT a daily or monthly forecast.

    Parameters
    ----------
    gw : pd.DataFrame
        Output of ``jalalert.data.load_groundwater()``. Must contain
        ``station_id``, ``record_date`` and ``groundwater_level_m_bgl``.
        Never modified.
    min_history : int, default 5
        Minimum number of prior valid readings required before a reading can
        become a target. Must be >= 1. With min_history < 4, lag/spread
        features that need more history are NaN rather than filled.

    Returns
    -------
    pd.DataFrame
        Columns are ``DATASET_COLUMNS`` (metadata, then features, then
        ``target_level``), sorted by ``station_id`` and ``target_date``.
        Empty (with the same columns) if no station has enough history.
        Use only ``FEATURE_COLUMNS`` as model inputs.

    Raises
    ------
    TypeError, ValueError
        For invalid arguments, missing columns, or conflicting duplicate
        station-date readings.
    """
    _validate_inputs(gw, min_history)
    valid = _prepare_valid_readings(gw)

    records: list[dict] = []
    for station_id, grp in valid.groupby(STATION_COL, sort=True):
        records.extend(
            _station_samples(
                station_id=station_id,
                dates=pd.DatetimeIndex(grp[DATE_COL]),
                levels=grp[LEVEL_COL].to_numpy(dtype=float),
                min_history=int(min_history),
            )
        )

    if not records:
        return _empty_dataset()

    dataset = pd.DataFrame(records, columns=DATASET_COLUMNS).astype(_DTYPES)
    return dataset.sort_values(
        ["station_id", "target_date"], kind="mergesort"
    ).reset_index(drop=True)