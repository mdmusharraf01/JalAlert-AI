"""Naive baseline forecasts for next-observation groundwater depth (m bgl).

Three baselines, each using only readings available at the forecast origin:

* persistence       -> the latest reading (``last_level``)
* historical_mean   -> mean of the station's readings on or before ``origin_date``
* same_season       -> mean of the station's readings on or before ``origin_date``
                       whose calendar month equals ``target_month``

``target_month`` is the only target-side value used, and only as a label for
which season to look up. ``target_level`` and ``target_date`` never enter a
prediction. Stations are always matched by ``station_id``, never by name.

Missing predictions stay NaN and are never imputed. Evaluation is available
two ways: per baseline on whatever rows it can predict (``evaluate_baselines``)
and on the common subset where all three baselines can predict
(``evaluate_baselines_common``). Only the common-subset numbers are directly
comparable across baselines.

No Streamlit dependency, no file I/O, no model training.
"""

from __future__ import annotations

from collections.abc import Iterable

import numpy as np
import pandas as pd

from ml.dataset import (
    DATE_COL,
    LEVEL_COL,
    STATION_COL,
    TARGET_COLUMN,
    _prepare_valid_readings,  # same cleaning rules as the dataset builder
)

# Baseline label -> prediction column name (order = reporting order).
PREDICTION_COLUMNS = {
    "persistence": "prediction_persistence",
    "historical_mean": "prediction_historical_mean",
    "same_season": "prediction_same_season",
}

# Columns add_baseline_predictions needs from the dataset (target_level is NOT read).
_PREDICTION_INPUT_COLUMNS = ["station_id", "origin_date", "target_month", "last_level"]

# Extra columns evaluation needs besides the three prediction columns.
_EVALUATION_INPUT_COLUMNS = ["station_id", "target_date", TARGET_COLUMN]

RESULT_COLUMNS = ["target_year", "baseline", "samples", "stations", "mae", "rmse"]


def _require_columns(df: pd.DataFrame, required: list[str], name: str) -> None:
    """Raise a descriptive error if ``df`` is not a DataFrame or lacks columns."""
    if not isinstance(df, pd.DataFrame):
        raise TypeError(f"{name} must be a pandas DataFrame, got {type(df).__name__}.")
    missing = [c for c in required if c not in df.columns]
    if missing:
        raise ValueError(
            f"{name} is missing required column(s): {missing}. "
            f"Available columns: {list(df.columns)}."
        )


def add_baseline_predictions(dataset: pd.DataFrame, gw: pd.DataFrame) -> pd.DataFrame:
    """Return a copy of ``dataset`` with the three baseline prediction columns.

    Parameters
    ----------
    dataset : pd.DataFrame
        Output of ``build_next_observation_dataset``. Needs ``station_id``,
        ``origin_date``, ``target_month`` and ``last_level``. ``target_level``
        and ``target_date`` are not read.
    gw : pd.DataFrame
        Output of ``load_groundwater()``. Needs ``station_id``, ``record_date``
        and ``groundwater_level_m_bgl``. Cleaned with the same rules as the
        dataset builder (invalid rows dropped, conflicting duplicates raise).

    Returns
    -------
    pd.DataFrame
        Copy of ``dataset`` with float columns ``prediction_persistence``,
        ``prediction_historical_mean`` and ``prediction_same_season`` appended
        (overwritten if already present). Same-season is NaN when the station
        has no reading in the target month on or before the origin. Neither
        input is modified.

    Raises
    ------
    TypeError, ValueError
        For wrong types, missing columns, conflicting duplicate readings, or
        dataset stations that do not appear in ``gw``.
    """
    _require_columns(dataset, _PREDICTION_INPUT_COLUMNS, "dataset")
    _require_columns(gw, [STATION_COL, DATE_COL, LEVEL_COL], "gw")

    out = dataset.copy()

    # Per-station history arrays (date, level, month), keyed by station_id.
    readings = _prepare_valid_readings(gw)
    history = {
        sid: (
            grp[DATE_COL].to_numpy("datetime64[ns]"),
            grp[LEVEL_COL].to_numpy(dtype=float),
            grp[DATE_COL].dt.month.to_numpy(),
        )
        for sid, grp in readings.groupby(STATION_COL, sort=False)
    }

    unknown = sorted(set(out["station_id"].dropna().unique()) - set(history))
    if unknown:
        raise ValueError(
            f"{len(unknown)} dataset station_id value(s) have no valid readings in "
            f"gw (e.g. {unknown[:3]}). Pass the same groundwater data used to "
            "build the dataset."
        )

    n = len(out)
    stations = out["station_id"].to_numpy(dtype=object)
    origin = pd.to_datetime(out["origin_date"], errors="coerce").to_numpy("datetime64[ns]")
    month = pd.to_numeric(out["target_month"], errors="coerce").to_numpy(dtype=float)

    hist_mean = np.full(n, np.nan)
    same_season = np.full(n, np.nan)

    for i in range(n):
        sid = stations[i]
        if sid not in history or np.isnat(origin[i]):
            continue  # missing key metadata -> predictions stay NaN
        dates, levels, months = history[sid]

        available = dates <= origin[i]  # on or before the origin, never after
        if not available.any():
            continue
        hist_mean[i] = levels[available].mean()

        seasonal = available & (months == month[i])  # NaN month matches nothing
        if seasonal.any():
            same_season[i] = levels[seasonal].mean()

    out["prediction_persistence"] = pd.to_numeric(
        out["last_level"], errors="coerce"
    ).astype(float)
    out["prediction_historical_mean"] = hist_mean
    out["prediction_same_season"] = same_season
    return out


def _normalize_years(target_years: int | Iterable[int]) -> list[int]:
    """Validate target years; return unique ints in the order given."""
    if isinstance(target_years, (int, np.integer)) and not isinstance(target_years, bool):
        target_years = [target_years]
    try:
        years = list(target_years)
    except TypeError:
        raise TypeError("target_years must be an int or an iterable of ints.") from None
    if not years:
        raise ValueError("target_years must not be empty.")
    for y in years:
        if isinstance(y, bool) or not isinstance(y, (int, np.integer)):
            raise TypeError(f"target_years must contain integers, got {y!r}.")
    return list(dict.fromkeys(int(y) for y in years))


def _evaluation_frame(df: pd.DataFrame) -> pd.DataFrame:
    """Validate input and return a numeric frame with a ``target_year`` column."""
    _require_columns(df, _EVALUATION_INPUT_COLUMNS + list(PREDICTION_COLUMNS.values()),
                     "dataset_with_predictions")
    frame = pd.DataFrame(
        {
            "station_id": df["station_id"].to_numpy(dtype=object),
            "target_year": pd.to_datetime(df["target_date"], errors="coerce")
            .dt.year.to_numpy(dtype=float),
            TARGET_COLUMN: pd.to_numeric(df[TARGET_COLUMN], errors="coerce").to_numpy(dtype=float),
        }
    )
    for col in PREDICTION_COLUMNS.values():
        frame[col] = pd.to_numeric(df[col], errors="coerce").to_numpy(dtype=float)
    return frame


def _error_metrics(sub: pd.DataFrame, pred_col: str) -> dict:
    """Sample/station counts plus MAE and RMSE (NaN when there are no rows)."""
    if sub.empty:
        return {"samples": 0, "stations": 0, "mae": np.nan, "rmse": np.nan}
    err = sub[pred_col].to_numpy() - sub[TARGET_COLUMN].to_numpy()
    return {
        "samples": int(len(sub)),
        "stations": int(sub["station_id"].nunique()),
        "mae": float(np.mean(np.abs(err))),
        "rmse": float(np.sqrt(np.mean(err**2))),
    }


def _summarize(frame: pd.DataFrame, years: list[int], common_only: bool) -> pd.DataFrame:
    """One row per (year, baseline); optionally restricted to the common subset."""
    pred_cols = list(PREDICTION_COLUMNS.values())
    target_ok = np.isfinite(frame[TARGET_COLUMN].to_numpy())
    all_preds_ok = np.isfinite(frame[pred_cols].to_numpy()).all(axis=1)

    rows = []
    for year in years:
        in_year = frame["target_year"].to_numpy() == year
        for label, col in PREDICTION_COLUMNS.items():
            if common_only:
                mask = in_year & target_ok & all_preds_ok
            else:
                mask = in_year & target_ok & np.isfinite(frame[col].to_numpy())
            rows.append(
                {"target_year": year, "baseline": label, **_error_metrics(frame[mask], col)}
            )

    return pd.DataFrame(rows, columns=RESULT_COLUMNS).astype(
        {"target_year": "int64", "samples": "int64", "stations": "int64",
         "mae": "float64", "rmse": "float64"}
    )


def evaluate_baselines(
    dataset_with_predictions: pd.DataFrame,
    target_years: int | Iterable[int] = (2023, 2024),
) -> pd.DataFrame:
    """MAE/RMSE per target year and baseline, each on the rows it can predict.

    WARNING: baselines may be scored on different samples here (for example,
    same-season can be unavailable where persistence is available). Do not rank
    baselines from this table when sample counts differ. Use
    ``evaluate_baselines_common`` for a like-for-like comparison.

    Parameters
    ----------
    dataset_with_predictions : pd.DataFrame
        Output of ``add_baseline_predictions``.
    target_years : int or iterable of int, default (2023, 2024)
        Calendar years of ``target_date`` to report.

    Returns
    -------
    pd.DataFrame
        Columns ``target_year, baseline, samples, stations, mae, rmse``, one row
        per year and baseline (3 per year). Metrics use only rows where both
        ``target_level`` and that baseline's prediction are finite. A year with
        no valid rows gives ``samples=0`` and NaN metrics. Units are m bgl.
    """
    years = _normalize_years(target_years)
    return _summarize(_evaluation_frame(dataset_with_predictions), years, common_only=False)


def evaluate_baselines_common(
    dataset_with_predictions: pd.DataFrame,
    target_years: int | Iterable[int] = (2023, 2024),
) -> pd.DataFrame:
    """MAE/RMSE per target year and baseline on the COMMON subset.

    The common subset is every row where ``target_level`` and all three baseline
    predictions are finite, so all baselines are scored on identical samples
    (``samples`` and ``stations`` match across baselines within a year). This is
    the fair comparison table.

    Returns
    -------
    pd.DataFrame
        Same columns as ``evaluate_baselines``.
    """
    years = _normalize_years(target_years)
    return _summarize(_evaluation_frame(dataset_with_predictions), years, common_only=True)