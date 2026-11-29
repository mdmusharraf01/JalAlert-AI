"""Random Forest feasibility experiment for next-observation groundwater depth.

EXPERIMENT ONLY: nothing is saved. Run from the project root:

    python -m ml.train

Target: the next valid groundwater reading of a station, in metres below
ground level (m bgl). The horizon is irregular (the gap to the station's next
survey), so this is not a daily or monthly forecast.

Chronological design (no random split, no temporal leakage):
* Test candidates: samples whose ``target_date`` falls in calendar year 2024.
  Rows with a non-finite feature, target or baseline prediction are dropped
  (never imputed); the remainder is the test set.
* Training cutoff: the EARLIEST ``origin_date`` among the filtered test rows.
* Train: samples whose ``target_date`` is strictly before that cutoff.

A single fitted model is used for all test rows, so every training outcome must
be known before the earliest forecast origin in the test set. This guarantees
max(train.target_date) < min(test.origin_date): no training label lies in the
future of any test forecast origin. The cost is a smaller training set.

Model comparison is made on the EXACT same test rows for the Random Forest,
persistence and historical-mean baselines. Same-season is reported in a
separate section because it needs the target month, which the model is not
given as a feature.

Baseline predictions come from ``ml.baselines.add_baseline_predictions``;
no baseline logic is redefined here. 2024 was already inspected during
exploratory analysis, so this is a development-exposed holdout, not a clean
final test. Do not tune hyperparameters against it.
"""

from __future__ import annotations

import sys

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor

from jalalert.data import load_groundwater
from ml.baselines import (
    PREDICTION_COLUMNS,
    add_baseline_predictions,
    evaluate_baselines_common,
)
from ml.dataset import FEATURE_COLUMNS, TARGET_COLUMN, build_next_observation_dataset

# --- Experiment configuration -------------------------------------------------
MIN_HISTORY = 5
TEST_START = pd.Timestamp("2024-01-01")   # inclusive
TEST_END = pd.Timestamp("2025-01-01")     # exclusive

# Exactly the features requested. No station_id, coordinates, target_date,
# target_month, forecast_horizon_days or target_level.
FEATURES = [
    "last_level",
    "previous_level",
    "level_2_back",
    "level_3_back",
    "history_mean",
    "history_std",
    "last_change",
    "days_since_previous",
    "history_count",
    "origin_month",
    "origin_year",
]
FORBIDDEN_FEATURES = {
    "station_id", "target_date", "target_month",
    "forecast_horizon_days", "target_level",
}

# n_estimators and random_state are specified. The remaining settings are
# conservative small-data safeguards fixed in advance (not tuned on 2024):
# a minimum leaf size limits memorising individual stations, and sampling
# half the features per split decorrelates the trees.
RF_PARAMS = dict(
    n_estimators=300,
    random_state=42,
    min_samples_leaf=3,
    max_features=0.5,
    n_jobs=1,
)

MIN_TRAIN_SAMPLES = 100
MIN_TEST_SAMPLES = 30

ML_COLUMN = "prediction_random_forest"
BASELINE_COLUMNS = [
    PREDICTION_COLUMNS["persistence"],
    PREDICTION_COLUMNS["historical_mean"],
]


# --- Helpers ------------------------------------------------------------------
def _finite_mask(df: pd.DataFrame, cols: list[str]) -> np.ndarray:
    """True for rows where every listed column is a finite number."""
    return np.isfinite(df[cols].to_numpy(dtype=float)).all(axis=1)


def _metrics(station_ids, y_true, y_pred) -> dict:
    """Sample count, station count, MAE and RMSE (m bgl)."""
    err = np.asarray(y_pred, dtype=float) - np.asarray(y_true, dtype=float)
    return {
        "samples": int(len(err)),
        "stations": int(pd.Series(list(station_ids)).nunique()),
        "mae": float(np.mean(np.abs(err))),
        "rmse": float(np.sqrt(np.mean(err**2))),
    }


def _improvement_pct(baseline_error: float, model_error: float) -> float:
    """Percentage error reduction vs a baseline (positive = model is better)."""
    if not np.isfinite(baseline_error) or baseline_error <= 0:
        return float("nan")
    return (baseline_error - model_error) / baseline_error * 100.0


def _table(rows: dict[str, dict]) -> str:
    """Format {name: metrics} as a small aligned table."""
    frame = pd.DataFrame(rows).T[["samples", "stations", "mae", "rmse"]]
    frame["samples"] = frame["samples"].astype(int)
    frame["stations"] = frame["stations"].astype(int)
    return frame.round(4).to_string()


def _header(title: str) -> None:
    print("\n" + "=" * 72)
    print(title)
    print("=" * 72)


def split_chronological(data: pd.DataFrame):
    """Leakage-free split driven by the earliest test forecast origin.

    Steps:
      1. Test candidates: ``target_date`` in [2024-01-01, 2025-01-01).
      2. Finite-value filtering of the candidates (features, target, baselines).
      3. ``training_cutoff`` = earliest ``origin_date`` among filtered test rows.
      4. Training candidates: ``target_date`` < ``training_cutoff``, then the
         same finite-value filtering (rows dropped, never imputed).

    Returns
    -------
    train_all, train, test_all, test, training_cutoff
        ``test_all`` is the unfiltered 2024 candidate set (used for the baseline
        cross-check). ``training_cutoff`` is None if there are no test rows.
    """
    target_date = pd.to_datetime(data["target_date"])

    # 1-2. Test candidates, then finite filtering. Test rows are never altered
    # by the cutoff.
    test_all = data[(target_date >= TEST_START) & (target_date < TEST_END)].copy()
    test = test_all[
        _finite_mask(test_all, FEATURES + [TARGET_COLUMN] + BASELINE_COLUMNS)
    ].copy()
    if test.empty:
        return data.iloc[0:0].copy(), data.iloc[0:0].copy(), test_all, test, None

    # 3. Earliest forecast origin among the rows that will actually be scored.
    training_cutoff = pd.to_datetime(test["origin_date"]).min()

    # 4. Training labels must all be known strictly before that origin.
    train_all = data[target_date < training_cutoff].copy()
    train = train_all[_finite_mask(train_all, FEATURES + [TARGET_COLUMN])].copy()
    return train_all, train, test_all, test, training_cutoff


# --- Experiment ---------------------------------------------------------------
def main() -> int:
    # Guard against accidental leakage through the feature list.
    assert not (set(FEATURES) & FORBIDDEN_FEATURES), "Forbidden column used as feature."
    assert set(FEATURES) <= set(FEATURE_COLUMNS), "Feature not provided by ml.dataset."

    gw = load_groundwater()
    dataset = build_next_observation_dataset(gw, min_history=MIN_HISTORY)
    data = add_baseline_predictions(dataset, gw)

    _header("DATASET")
    print(f"min_history={MIN_HISTORY}: {len(data)} samples, "
          f"{data['station_id'].nunique()} stations")

    train_all, train, test_all, test, training_cutoff = split_chronological(data)
    if test.empty:
        print("ERROR: no valid 2024 test rows; cannot run the experiment.")
        return 1
    if train.empty:
        print(f"ERROR: no training samples have target_date before the training "
              f"cutoff ({training_cutoff.date()}); cannot train a model.")
        return 1

    # Strict temporal-integrity check: every training outcome is known before
    # every test forecast origin.
    max_train_target = pd.to_datetime(train["target_date"]).max()
    min_test_origin = pd.to_datetime(test["origin_date"]).min()
    assert max_train_target < min_test_origin, (
        f"Temporal leakage: max train target_date {max_train_target.date()} is not "
        f"strictly before min test origin_date {min_test_origin.date()}."
    )

    _header("CHRONOLOGICAL SPLIT (leakage-free)")
    print(f"Training cutoff (earliest test origin_date): {training_cutoff.date()}")
    print(f"Maximum training target_date               : {max_train_target.date()}")
    print(f"Minimum test origin_date                   : {min_test_origin.date()}")
    print(f"Train: {len(train)} samples, {train['station_id'].nunique()} stations "
          f"| target_date {pd.to_datetime(train['target_date']).min().date()} to "
          f"{max_train_target.date()} "
          f"(dropped {len(train_all) - len(train)} non-finite rows)")
    print(f"Test : {len(test)} samples, {test['station_id'].nunique()} stations "
          f"| target_date {pd.to_datetime(test['target_date']).min().date()} to "
          f"{pd.to_datetime(test['target_date']).max().date()} "
          f"(dropped {len(test_all) - len(test)} non-finite rows)")
    print(f"Test forecast horizon (days): median {test['forecast_horizon_days'].median():.0f}, "
          f"min {test['forecast_horizon_days'].min()}, max {test['forecast_horizon_days'].max()}")

    small_train = len(train) < MIN_TRAIN_SAMPLES
    if small_train:
        print(f"WARNING: only {len(train)} training samples (< {MIN_TRAIN_SAMPLES}) "
              "after the strict leakage-free cutoff. The model is NOT reliable; "
              "treat any result below as a feasibility check only.")
    if len(test) < MIN_TEST_SAMPLES:
        print(f"WARNING: only {len(test)} test samples (< {MIN_TEST_SAMPLES}). "
              "Metrics will be very noisy.")

    # Fit and predict.
    model = RandomForestRegressor(**RF_PARAMS)
    model.fit(train[FEATURES].to_numpy(dtype=float), train[TARGET_COLUMN].to_numpy(dtype=float))
    test[ML_COLUMN] = model.predict(test[FEATURES].to_numpy(dtype=float))

    # Main comparison: identical rows for all three methods.
    _header("MAIN COMPARISON: SAME TEST ROWS FOR ALL THREE (2024, m bgl)")
    y = test[TARGET_COLUMN]
    sid = test["station_id"]
    results = {
        "random_forest": _metrics(sid, y, test[ML_COLUMN]),
        "persistence": _metrics(sid, y, test[PREDICTION_COLUMNS["persistence"]]),
        "historical_mean": _metrics(sid, y, test[PREDICTION_COLUMNS["historical_mean"]]),
    }
    print(_table(results))

    print("\nImprovement of Random Forest (positive = RF error is lower):")
    for name in ("persistence", "historical_mean"):
        mae_gain = _improvement_pct(results[name]["mae"], results["random_forest"]["mae"])
        rmse_gain = _improvement_pct(results[name]["rmse"], results["random_forest"]["rmse"])
        print(f"  vs {name:<16} MAE {mae_gain:+.1f}%   RMSE {rmse_gain:+.1f}%")

    # Cross-check against the existing baseline evaluation (common subset).
    ref = evaluate_baselines_common(test_all, target_years=(2024,)).set_index("baseline")
    if int(ref.loc["persistence", "samples"]) == results["persistence"]["samples"]:
        ok = all(
            np.isclose(ref.loc[b, "mae"], results[b]["mae"])
            and np.isclose(ref.loc[b, "rmse"], results[b]["rmse"])
            for b in ("persistence", "historical_mean")
        )
        print(f"\nCross-check vs ml.baselines.evaluate_baselines_common: "
              f"{'baseline metrics match' if ok else 'MISMATCH, investigate'}")
    else:
        print("\nCross-check skipped: baseline common subset has a different row count "
              f"({int(ref.loc['persistence', 'samples'])} vs {results['persistence']['samples']}).")

    # Same-season: separate, conditional on knowing the target month.
    _header("SAME-SEASON (CONDITIONAL: needs the target month in advance)")
    ss_col = PREDICTION_COLUMNS["same_season"]
    ss = test[np.isfinite(test[ss_col].to_numpy(dtype=float))]
    if ss.empty:
        print("No test rows have a same-season prediction.")
    else:
        ss_results = {
            "same_season": _metrics(ss["station_id"], ss[TARGET_COLUMN], ss[ss_col]),
            "random_forest": _metrics(ss["station_id"], ss[TARGET_COLUMN], ss[ML_COLUMN]),
        }
        print(_table(ss_results))
        if len(ss) < len(test):
            print(f"({len(test) - len(ss)} test rows have no prior same-month reading "
                  "and are excluded from this table only.)")
        print("Same-season uses the target month as a lookup key. The Random Forest is "
              "not given that month as a feature, so this comparison is not like-for-like.")
        print(f"RF vs same_season: MAE "
              f"{_improvement_pct(ss_results['same_season']['mae'], ss_results['random_forest']['mae']):+.1f}%   "
              f"RMSE "
              f"{_improvement_pct(ss_results['same_season']['rmse'], ss_results['random_forest']['rmse']):+.1f}%")

    # Feature importances (impurity-based; descriptive only).
    _header("FEATURE IMPORTANCES (impurity-based, descriptive only)")
    importances = pd.Series(model.feature_importances_, index=FEATURES).sort_values(ascending=False)
    print(importances.round(4).to_string())

    # Neutral summary.
    _header("SUMMARY")
    beats_both = all(
        results["random_forest"]["mae"] < results[b]["mae"]
        for b in ("persistence", "historical_mean")
    )
    print("RF MAE is lower than both persistence and historical mean on these rows."
          if beats_both else
          "RF MAE is NOT lower than both persistence and historical mean on these rows.")
    if small_train:
        print("The training set is below the minimum size, so the model is not "
              "considered reliable regardless of the numbers above.")
    print("Caveats: single split; one year; samples from one station are not independent; "
          "2024 was inspected during exploration, so this is a development-exposed holdout; "
          "no confidence intervals are computed. Do not claim ML success from this alone.")
    return 0


if __name__ == "__main__":
    sys.exit(main())