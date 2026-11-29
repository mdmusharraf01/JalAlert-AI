"""Export the JalAlert-AI groundwater pipeline to static JSON for the Next.js frontend.

Writes two GENERATED SNAPSHOT files (not live data) to frontend/public/data/:

* groundwater-readings.json : every valid historical groundwater reading
* station-baselines.json    : per-station historical-mean baseline estimates

All numbers come from the existing pipeline. This script calls
``jalalert.data.load_groundwater()`` and ``ml.predict.predict_next_observation_baseline``
and does not reimplement any baseline calculation. Nothing is interpolated,
filled, smoothed or synthesised.

The baseline is a historical mean. It is an indicative estimate, NOT a validated
forecast, and NOT a water-shortage or village-level prediction.

Run from anywhere (the repository root is resolved from this file's location):

    python scripts/export_frontend_data.py

Everything is validated before anything is written. If any check fails, the
script exits non-zero and leaves existing output files untouched.
"""

from __future__ import annotations

import json
import logging
import math
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

# --- Paths (resolved from this file, never from the working directory) --------
REPO_ROOT = Path(__file__).resolve().parents[1]
FRONTEND_DIR = REPO_ROOT / "frontend"
OUTPUT_DIR = FRONTEND_DIR / "public" / "data"
READINGS_PATH = OUTPUT_DIR / "groundwater-readings.json"
BASELINES_PATH = OUTPUT_DIR / "station-baselines.json"

# --- Export configuration -----------------------------------------------------
MIN_HISTORY = 5
SCHEMA_VERSION = 1
DISTRICT = "Kalaburagi"
STATE = "Karnataka"
LEVEL_UNIT = "metres below ground level (m bgl)"
SOURCE_DESCRIPTION = (
    "Cleaned Kalaburagi groundwater monitoring dataset "
    "(data/cleaned/kalaburagi_groundwater_clean.csv) as loaded by "
    "jalalert.data.load_groundwater(). Generated snapshot, not live data."
)

# Source columns, kept under their original names.
STATION_COL = "station_id"
DATE_COL = "record_date"
LEVEL_COL = "groundwater_level_m_bgl"
READING_COLUMNS = [
    "station_id",
    "Station",
    "record_date",
    "groundwater_level_m_bgl",
    "Latitude",
    "Longitude",
    "District",
    "State",
    "Tehsil",
    "Block",
    "Village",
]
BASELINE_COLUMNS = [
    "station_id",
    "latest_observed_date",
    "latest_observed_level_m_bgl",
    "predicted_level_m_bgl",
    "observation_count",
    "forecast_method",
    "status",
    "history_std_m",
]

# Audited counts. The export fails if the loaded data does not match them.
EXPECTED_TOTAL_RECORDS = 1209
EXPECTED_VALID_OBSERVATIONS = 1195
EXPECTED_STATIONS = 117
EXPECTED_STATUS_COUNTS = {"ok": 99, "insufficient_history": 18}


class ExportError(RuntimeError):
    """Raised when the data or its validation does not meet expectations."""


# --- Serialization helpers ----------------------------------------------------
def _json_safe(value: Any) -> Any:
    """Convert one value to a strictly JSON-safe Python value.

    NaN, NaT, pd.NA and +/-inf become None. numpy scalars become Python scalars.
    Timestamps become ISO 8601 strings. Unknown types raise instead of being
    silently stringified.
    """
    if value is None or value is pd.NaT or value is pd.NA:
        return None
    if isinstance(value, (bool, np.bool_)):
        return bool(value)
    if isinstance(value, (int, np.integer)):
        return int(value)
    if isinstance(value, (float, np.floating)):
        number = float(value)
        return number if math.isfinite(number) else None
    if isinstance(value, str):  # includes numpy.str_; content is unchanged
        return str(value)
    if isinstance(value, (pd.Timestamp, datetime)):
        return value.isoformat()
    raise TypeError(f"Cannot serialize value {value!r} of type {type(value).__name__}.")


def _records(frame: pd.DataFrame, columns: list[str]) -> list[dict[str, Any]]:
    """DataFrame rows as JSON-safe dicts with the given columns, in order."""
    return [
        {col: _json_safe(row[col]) for col in columns}
        for row in frame[columns].to_dict(orient="records")
    ]


def _write_json_atomically(path: Path, text: str) -> None:
    """Write UTF-8 text via a temporary file, then replace the target."""
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


# --- Pipeline access ----------------------------------------------------------
def _load_pipeline():
    """Import the existing pipeline. Returns (load_groundwater, predict, method, disclaimer)."""
    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))
    # Streamlit's cache decorators warn when used outside `streamlit run`.
    logging.getLogger("streamlit").setLevel(logging.ERROR)
    try:
        from jalalert.data import load_groundwater
        from ml.predict import (
            DISCLAIMER,
            FORECAST_METHOD,
            predict_next_observation_baseline,
        )
    except ImportError as exc:
        raise ExportError(
            f"Could not import the existing pipeline ({exc}). Run this script with the "
            "same Python environment as the dashboard."
        ) from exc
    return load_groundwater, predict_next_observation_baseline, FORECAST_METHOD, DISCLAIMER


# --- Readings -----------------------------------------------------------------
def _build_readings(gw: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Valid readings (valid station, date and level) plus facts about the full data.

    Returns (readings, facts). ``readings`` is sorted by station_id and date and
    contains READING_COLUMNS only. The input DataFrame is not modified.
    """
    missing = [c for c in READING_COLUMNS if c not in gw.columns]
    if missing:
        raise ExportError(
            f"Groundwater data is missing required column(s): {missing}. "
            f"Available columns: {list(gw.columns)}."
        )

    df = gw[READING_COLUMNS].copy()

    ids = df[STATION_COL]
    station_ok = (
        ids.notna()
        & ids.astype("string").str.strip().ne("").fillna(False).astype(bool)
    ).to_numpy(dtype=bool)

    levels = pd.to_numeric(df[LEVEL_COL], errors="coerce")
    level_ok = np.isfinite(levels.to_numpy(dtype=float, na_value=np.nan))

    dates = pd.to_datetime(df[DATE_COL], errors="coerce")
    date_ok = dates.notna().to_numpy(dtype=bool)

    keep = station_ok & date_ok & level_ok

    readings = df[keep].copy()
    readings[DATE_COL] = dates[keep].dt.normalize().dt.strftime("%Y-%m-%d")
    readings[LEVEL_COL] = levels[keep]
    readings = readings.sort_values(
        [STATION_COL, DATE_COL], kind="mergesort"
    ).reset_index(drop=True)

    if readings.duplicated(subset=[STATION_COL, DATE_COL]).any():
        raise ExportError(
            "Duplicate station_id + record_date readings found among valid rows. "
            "Resolve them upstream; this export will not choose between them."
        )

    facts = {
        "total_records": int(len(df)),
        "valid_level_count": int(level_ok.sum()),
        "unique_stations": int(df.loc[station_ok, STATION_COL].nunique()),
        "station_ids": set(df.loc[station_ok, STATION_COL].astype(str)),
        "districts": {str(v).strip() for v in df["District"].dropna().unique()},
        "states": {str(v).strip() for v in df["State"].dropna().unique()},
    }
    return readings, facts


# --- Validation ---------------------------------------------------------------
def _validate(
    gw_facts: dict[str, Any],
    readings: pd.DataFrame,
    baselines: pd.DataFrame,
    forecast_method: str,
) -> list[tuple[str, bool, str]]:
    """Run every check. Returns (name, passed, detail) tuples; never raises on a failed check."""
    status_counts = {str(k): int(v) for k, v in baselines["status"].value_counts().items()}
    predicted_present = baselines["predicted_level_m_bgl"].notna().to_numpy(dtype=bool)
    status_is_ok = (baselines["status"] == "ok").to_numpy(dtype=bool)

    checks: list[tuple[str, bool, str]] = []

    def check(name: str, actual: Any, expected: Any) -> None:
        checks.append((name, actual == expected, f"actual={actual!r}, expected={expected!r}"))

    check("total records", gw_facts["total_records"], EXPECTED_TOTAL_RECORDS)
    check("valid groundwater levels", gw_facts["valid_level_count"], EXPECTED_VALID_OBSERVATIONS)
    check("exported valid readings", len(readings), EXPECTED_VALID_OBSERVATIONS)
    check("unique stations", gw_facts["unique_stations"], EXPECTED_STATIONS)
    check("baseline rows", len(baselines), EXPECTED_STATIONS)
    check("baseline status counts", status_counts, EXPECTED_STATUS_COUNTS)
    check(
        "baseline stations equal source stations",
        set(baselines["station_id"].astype(str)),
        gw_facts["station_ids"],
    )
    check(
        "forecast_method values",
        set(baselines["forecast_method"].astype(str)),
        {forecast_method},
    )
    check(
        "sum of observation_count equals valid readings",
        int(baselines["observation_count"].sum()),
        len(readings),
    )
    check(
        "estimate present only when status is ok",
        bool((predicted_present == status_is_ok).all()),
        True,
    )
    check("district values (case-insensitive)", {d.casefold() for d in gw_facts["districts"]}, {DISTRICT.casefold()})
    check("state values (case-insensitive)", {s.casefold() for s in gw_facts["states"]}, {STATE.casefold()})
    return checks


# --- Main ---------------------------------------------------------------------
def main() -> int:
    try:
        if not FRONTEND_DIR.is_dir():
            raise ExportError(f"Frontend directory not found: {FRONTEND_DIR}")

        load_groundwater, predict, forecast_method, disclaimer = _load_pipeline()

        # The existing loader may use paths relative to the project root.
        os.chdir(REPO_ROOT)

        gw = load_groundwater()
        if not isinstance(gw, pd.DataFrame):
            raise ExportError(f"load_groundwater() returned {type(gw).__name__}, not a DataFrame.")

        readings, gw_facts = _build_readings(gw)

        baselines = predict(gw, min_history=MIN_HISTORY)
        absent = [c for c in BASELINE_COLUMNS if c not in baselines.columns]
        if absent:
            raise ExportError(
                f"predict_next_observation_baseline output is missing column(s): {absent}. "
                f"Available columns: {list(baselines.columns)}."
            )
        baselines = baselines[BASELINE_COLUMNS].copy()
        baselines["latest_observed_date"] = pd.to_datetime(
            baselines["latest_observed_date"], errors="coerce"
        ).dt.strftime("%Y-%m-%d")

        # --- Validate everything before writing anything -----------------------
        print("Validation")
        checks = _validate(gw_facts, readings, baselines, forecast_method)
        for name, passed, detail in checks:
            print(f"  [{'PASS' if passed else 'FAIL'}] {name}: {detail}")
        failed = [name for name, passed, _ in checks if not passed]
        if failed:
            raise ExportError(
                f"{len(failed)} validation check(s) failed: {failed}. Nothing was written."
            )

        # --- Build payloads (summary values computed from the loaded data) -----
        status_counts = {
            str(k): int(v) for k, v in baselines["status"].value_counts().items()
        }
        summary = {
            "total_records": gw_facts["total_records"],
            "valid_observations": gw_facts["valid_level_count"],
            "unavailable_observations": gw_facts["total_records"] - gw_facts["valid_level_count"],
            "unique_stations": gw_facts["unique_stations"],
            "date_range": {
                "start": str(readings[DATE_COL].min()),
                "end": str(readings[DATE_COL].max()),
                "basis": "valid readings",
            },
            "baseline_status_counts": status_counts,
        }
        generated_at = (
            datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        )

        def metadata(dataset: str) -> dict[str, Any]:
            return {
                "schema_version": SCHEMA_VERSION,
                "dataset": dataset,
                "generated_at": generated_at,
                "data_kind": "generated_snapshot",
                "source": SOURCE_DESCRIPTION,
                "district": DISTRICT,
                "state": STATE,
                "groundwater_level_unit": LEVEL_UNIT,
                "min_history": MIN_HISTORY,
                "forecast_method": forecast_method,
                "disclaimer": disclaimer,
            }

        readings_payload = {
            "metadata": metadata("groundwater_readings"),
            "summary": summary,
            "readings": _records(readings, READING_COLUMNS),
        }
        baselines_payload = {
            "metadata": metadata("station_baselines"),
            "summary": summary,
            "stations": _records(baselines, BASELINE_COLUMNS),
        }

        # Strict JSON: any stray NaN/inf raises ValueError here, before any write.
        readings_text = json.dumps(
            readings_payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        )
        baselines_text = json.dumps(
            baselines_payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        )
        if len(json.loads(readings_text)["readings"]) != len(readings):
            raise ExportError("Readings JSON round-trip row count mismatch.")
        if len(json.loads(baselines_text)["stations"]) != len(baselines):
            raise ExportError("Baselines JSON round-trip row count mismatch.")

        # --- Write ---------------------------------------------------------------
        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        _write_json_atomically(READINGS_PATH, readings_text)
        _write_json_atomically(BASELINES_PATH, baselines_text)

        print("\nExport complete (generated snapshot, not live data)")
        print(f"  {READINGS_PATH}  ({len(readings)} readings, {len(readings_text.encode('utf-8')):,} bytes)")
        print(f"  {BASELINES_PATH}  ({len(baselines)} stations, {len(baselines_text.encode('utf-8')):,} bytes)")
        print(f"  generated_at: {generated_at}")
        print(f"  date range  : {summary['date_range']['start']} to {summary['date_range']['end']}")
        print(f"  status      : {status_counts}")
        return 0

    except ExportError as exc:
        print(f"\nEXPORT FAILED: {exc}", file=sys.stderr)
        return 1
    except (TypeError, ValueError) as exc:
        print(f"\nEXPORT FAILED (serialization or data error): {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())