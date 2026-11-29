"""Baseline next-observation groundwater estimate for JalAlert-AI.

For each monitoring station this returns the HISTORICAL MEAN of its valid
readings on or before a chosen date, as an estimate of the station's next
recorded depth to groundwater (m bgl, larger = deeper).

What this is NOT
----------------
* Not a validated machine-learning forecast. A Random Forest was tested and
  rejected; the historical mean was the strongest simple baseline in
  chronological back-testing, but its errors were still substantial.
* Not a water-shortage prediction, and not a village-level estimate.
* Not a dated forecast. Surveys are irregular and the next survey date is
  unknown, so no target date or horizon is produced.

Rules followed
--------------
* Only readings dated on or before ``as_of_date`` are used (all readings if it
  is None). Later observations can never influence a result.
* Stations are keyed by ``station_id`` (name + rounded coordinates, as built by
  ``jalalert.data.load_groundwater``), never by station name alone.
* Missing readings are never imputed. Stations with too little history get a
  NaN prediction and an explanatory status instead of a number.
* Cleaning rules are shared with ``ml.dataset`` / ``ml.baselines``, so for the
  same station and date this equals ``prediction_historical_mean``.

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
    _prepare_valid_readings,  # same cleaning rules as the dataset builder
)

FORECAST_METHOD = "historical_mean_baseline"
DEFAULT_MIN_HISTORY = 5  # threshold used in the back-test

DISCLAIMER = (
    "Baseline estimate only: the mean of this station's earlier recorded "
    "groundwater depths (m bgl). It is not a validated machine-learning "
    "forecast and not a water-shortage prediction. No target date is implied "
    "because the next survey date is unknown, and back-test errors were "
    "substantial, so treat values as indicative."
)

# Status values.
STATUS_OK = "ok"
STATUS_INSUFFICIENT = "insufficient_history"   # fewer than min_history readings
STATUS_NO_HISTORY = "no_history"               # no usable reading on/before as_of_date
STATUS_UNKNOWN = "unknown_station"             # requested id not present in gw

OUTPUT_COLUMNS = [
    "station_id",
    "latest_observed_date",
    "latest_observed_level_m_bgl",
    "predicted_level_m_bgl",      # historical mean; NaN unless status == "ok"
    "observation_count",
    "forecast_method",
    "status",
    "history_std_m",              # descriptive spread (ddof=1); NOT a prediction interval
]


def _validate(gw: pd.DataFrame, min_history: int) -> None:
    """Raise a descriptive error for unusable arguments."""
    if not isinstance(gw, pd.DataFrame):
        raise TypeError(f"gw must be a pandas DataFrame, got {type(gw).__name__}.")
    if isinstance(min_history, bool) or not isinstance(min_history, (int, np.integer)):
        raise TypeError(f"min_history must be an integer, got {type(min_history).__name__}.")
    if min_history < 1:
        raise ValueError(f"min_history must be >= 1, got {min_history}.")
    missing = [c for c in (STATION_COL, DATE_COL, LEVEL_COL) if c not in gw.columns]
    if missing:
        raise ValueError(
            f"Groundwater DataFrame is missing required column(s): {missing}. "
            f"Available columns: {list(gw.columns)}."
        )


def _validate_station_ids(station_ids) -> list[str]:
    """Validate a user-supplied collection of station IDs.

    Accepts any iterable (list, tuple, set, generator, Series, ...) whose
    elements are all non-empty, non-blank ``str`` values. Returns the IDs as
    plain ``str`` with duplicates removed and first-seen order preserved. IDs
    are otherwise left exactly as given (no stripping or reformatting).

    Raises
    ------
    TypeError
        If ``station_ids`` is a single string/bytes value, is not iterable, or
        contains None or any non-string element.
    ValueError
        If any element is an empty or whitespace-only string.
    """
    if isinstance(station_ids, (str, bytes, bytearray)):
        raise TypeError(
            "station_ids must be an iterable of station ID strings, not a single "
            f"{type(station_ids).__name__} value. Wrap it in a list, e.g. [station_id]."
        )
    try:
        items = list(station_ids)
    except TypeError:
        raise TypeError(
            "station_ids must be an iterable of station ID strings, got "
            f"{type(station_ids).__name__}."
        ) from None

    for position, item in enumerate(items):
        if item is None:
            raise TypeError(f"station_ids[{position}] is None; expected a non-empty string.")
        if not isinstance(item, str):
            raise TypeError(
                f"station_ids[{position}] must be a string, got {type(item).__name__} "
                f"({item!r})."
            )
        if item.strip() == "":
            raise ValueError(
                f"station_ids[{position}] is blank; station IDs must be non-empty strings."
            )

    # str(...) turns str subclasses (e.g. numpy.str_) into plain str without
    # changing their content; dict.fromkeys de-duplicates and keeps order.
    return list(dict.fromkeys(str(item) for item in items))


def _parse_as_of(as_of_date) -> pd.Timestamp | None:
    """Return a tz-naive, day-normalised cutoff, or None for 'use everything'.

    Raises
    ------
    ValueError
        If the value cannot be interpreted as a date (including NaT, empty or
        unparseable strings, out-of-range dates, booleans and bare numbers) or
        if it is timezone-aware.
    """
    if as_of_date is None:
        return None

    # Bare numbers would be silently read as nanoseconds since 1970; reject them.
    if isinstance(as_of_date, (bool, np.bool_, int, float, np.integer, np.floating)):
        raise ValueError(
            f"as_of_date {as_of_date!r} is not a valid date. Use a date-like value "
            "such as '2024-03-31' or datetime.date(2024, 3, 31)."
        )

    try:
        cutoff = pd.Timestamp(as_of_date)
    except (ValueError, TypeError, OverflowError) as exc:
        # pandas' OutOfBoundsDatetime and dateutil's ParserError are ValueErrors.
        raise ValueError(f"as_of_date {as_of_date!r} is not a valid date.") from exc

    if pd.isna(cutoff):
        raise ValueError(f"as_of_date {as_of_date!r} is not a valid date.")
    if cutoff.tzinfo is not None:
        raise ValueError("as_of_date must be timezone-naive (dates in the data are).")
    return cutoff.normalize()


def _all_station_ids(gw: pd.DataFrame) -> list[str]:
    """Sorted unique station IDs present in gw, as plain strings.

    Null and blank (empty or whitespace-only) IDs are excluded. Valid IDs are
    returned exactly as stored, so coordinate formatting is untouched. This
    never builds or alters station identity; it only reads ``station_id``.
    """
    found: set[str] = set()
    for value in pd.unique(gw[STATION_COL]):
        if pd.api.types.is_scalar(value) and pd.isna(value):
            continue
        sid = str(value)
        if sid.strip() == "":
            continue
        found.add(sid)
    return sorted(found)


def predict_next_observation_baseline(
    gw: pd.DataFrame,
    as_of_date=None,
    min_history: int = DEFAULT_MIN_HISTORY,
    station_ids: Iterable[str] | None = None,
) -> pd.DataFrame:
    """Historical-mean estimate of each station's next recorded depth (m bgl).

    Parameters
    ----------
    gw : pd.DataFrame
        Output of ``jalalert.data.load_groundwater()``. Never modified.
    as_of_date : date-like, optional
        Forecast origin. Only readings dated on or before this day are used.
        None uses every reading in ``gw``. Must be timezone-naive.
    min_history : int, default 5
        Minimum valid readings required to issue a prediction.
    station_ids : iterable of str, optional
        Restrict to these station IDs. Must contain only non-empty strings;
        order is preserved and duplicates removed. Unknown IDs are returned
        with status ``unknown_station``. None means every station in ``gw``.

    Returns
    -------
    pd.DataFrame
        One row per station with ``OUTPUT_COLUMNS``. ``predicted_level_m_bgl``
        is NaN unless ``status == "ok"``. Latest-observation fields and the
        observation count are reported whenever any history exists, even if it
        is too short for a prediction. ``DISCLAIMER`` is stored in
        ``result.attrs["disclaimer"]``; show it wherever values are displayed.
        No target date is produced.

    Raises
    ------
    TypeError, ValueError
        For invalid ``gw``, ``min_history``, ``as_of_date`` or ``station_ids``
        (see ``_validate_station_ids`` and ``_parse_as_of``).
    """
    _validate(gw, min_history)
    cutoff = _parse_as_of(as_of_date)
    requested = None if station_ids is None else _validate_station_ids(station_ids)

    # Valid readings only; optionally truncated so later data cannot be used.
    readings = _prepare_valid_readings(gw)
    if cutoff is not None:
        readings = readings[readings[DATE_COL] <= cutoff]

    # Keys are plain strings so lookups match _all_station_ids exactly.
    history = {
        str(sid): (grp[DATE_COL].to_numpy("datetime64[ns]"), grp[LEVEL_COL].to_numpy(dtype=float))
        for sid, grp in readings.groupby(STATION_COL, sort=False)
    }

    known = set(_all_station_ids(gw))
    targets = sorted(known) if requested is None else requested

    records = []
    for sid in targets:
        row = {
            "station_id": sid,
            "latest_observed_date": pd.NaT,
            "latest_observed_level_m_bgl": np.nan,
            "predicted_level_m_bgl": np.nan,
            "observation_count": 0,
            "forecast_method": FORECAST_METHOD,
            "status": STATUS_UNKNOWN if sid not in known else STATUS_NO_HISTORY,
            "history_std_m": np.nan,
        }
        if sid in history:
            dates, levels = history[sid]  # chronological, all on/before the cutoff
            n = len(levels)
            row["latest_observed_date"] = pd.Timestamp(dates[-1])
            row["latest_observed_level_m_bgl"] = float(levels[-1])
            row["observation_count"] = int(n)
            row["history_std_m"] = float(levels.std(ddof=1)) if n >= 2 else np.nan
            if n >= min_history:
                row["predicted_level_m_bgl"] = float(levels.mean())
                row["status"] = STATUS_OK
            else:
                row["status"] = STATUS_INSUFFICIENT  # no prediction, never padded
        records.append(row)

    result = pd.DataFrame(records, columns=OUTPUT_COLUMNS).astype(
        {
            "latest_observed_date": "datetime64[ns]",
            "latest_observed_level_m_bgl": "float64",
            "predicted_level_m_bgl": "float64",
            "observation_count": "int64",
            "history_std_m": "float64",
        }
    )
    result.attrs["disclaimer"] = DISCLAIMER
    result.attrs["as_of_date"] = None if cutoff is None else str(cutoff.date())
    result.attrs["min_history"] = int(min_history)
    return result


def predict_station(
    gw: pd.DataFrame,
    station_id: str,
    as_of_date=None,
    min_history: int = DEFAULT_MIN_HISTORY,
) -> dict:
    """Baseline estimate for one station as a plain dict (same fields as above).

    The dict also carries ``disclaimer``. An unknown ``station_id`` returns
    status ``unknown_station`` rather than raising. A non-string or blank
    ``station_id`` raises TypeError/ValueError.
    """
    if not isinstance(station_id, str):
        raise TypeError(f"station_id must be a string, got {type(station_id).__name__}.")
    row = predict_next_observation_baseline(
        gw, as_of_date=as_of_date, min_history=min_history, station_ids=[station_id]
    ).iloc[0].to_dict()
    row["disclaimer"] = DISCLAIMER
    return row