"""Groundwater Baseline Estimates page.

Shows the historical mean of each monitoring station's earlier recorded
groundwater depths (m bgl). This is a baseline estimate only: not a validated
machine-learning prediction, not a village-level estimate, not a water-shortage
prediction, and it implies no target survey date.

All numbers come from ml.predict.predict_next_observation_baseline. Nothing is
trained or loaded from disk here, and nothing is written.
"""

import pandas as pd
import streamlit as st

from jalalert.data import LEVEL, load_groundwater  # noqa: F401  (LEVEL not used here)
from jalalert.ui import page_header
from ml.predict import DISCLAIMER, predict_next_observation_baseline

MIN_HISTORY = 5  # threshold used in the back-test; not user-adjustable
STATION_KEY = "baseline_estimate_station"


def _fmt_level(value) -> str:
    """Format a depth in m bgl, or 'n/a' when missing."""
    return "n/a" if pd.isna(value) else f"{value:.2f} m bgl"


def _fmt_date(value) -> str:
    """Format an observation date, or 'n/a' when missing."""
    return "n/a" if pd.isna(value) else pd.Timestamp(value).strftime("%d %b %Y")


page_header(
    "Groundwater Baseline Estimates",
    "Historical station-level estimates based on recorded groundwater readings. "
    "These are not validated machine-learning predictions.",
)

# Data: the existing loader (cached by jalalert.data); estimates are a cheap
# loop over the stations, with no training or model loading.
gw = load_groundwater()
result = predict_next_observation_baseline(gw, min_history=MIN_HISTORY)

# Prominent disclaimer, above all numbers.
st.warning(DISCLAIMER, icon="⚠️")

if result.empty:
    st.info("No monitoring stations are available in the groundwater data.")
    st.stop()

# --- KPI cards (computed from the data, never hardcoded) -------------------
n_total = len(result)
n_ok = int((result["status"] == "ok").sum())
n_insufficient = int((result["status"] == "insufficient_history").sum())
n_other = n_total - n_ok - n_insufficient

k1, k2, k3 = st.columns(3)
k1.metric("Total stations", f"{n_total:,}")
k2.metric("Available estimates", f"{n_ok:,}")
k3.metric(
    "Insufficient history",
    f"{n_insufficient:,}",
    help=f"Stations with fewer than {MIN_HISTORY} valid readings. "
         "No estimate is shown for them.",
)
if n_other:
    st.caption(f"{n_other} station(s) have another status and are listed in the table below.")

# --- Station selector (exact station_id strings) ---------------------------
st.subheader("Selected station")
station_options = result["station_id"].tolist()  # already sorted, exact IDs
selected = st.selectbox(
    "Station (exact station ID: name and coordinates)",
    options=station_options,
    key=STATION_KEY,
)
row = result.loc[result["station_id"] == selected].iloc[0]

st.caption(f"Station ID: {row['station_id']}")

if row["status"] == "ok":
    st.metric(
        "Historical mean estimate",
        _fmt_level(row["predicted_level_m_bgl"]),
        help="Mean of all earlier valid readings at this station. "
             "Larger values mean a deeper water table.",
    )
elif row["status"] == "insufficient_history":
    st.info(
        f"No baseline estimate for this station: it has {int(row['observation_count'])} "
        f"valid reading(s), and at least {MIN_HISTORY} are required. "
        "The recorded observations are shown below."
    )
else:
    st.info(f"No baseline estimate for this station (status: {row['status']}).")

c1, c2, c3 = st.columns(3)
c1.metric("Latest observed level", _fmt_level(row["latest_observed_level_m_bgl"]))
c2.metric("Latest observation date", _fmt_date(row["latest_observed_date"]))
c3.metric("Observation count", f"{int(row['observation_count'])}")

st.metric(
    "Historical variability (standard deviation)",
    _fmt_level(row["history_std_m"]),
    help="Sample standard deviation of this station's past readings. It describes "
         "how much past readings varied. It is NOT a prediction interval.",
)
st.caption(
    "Historical variability describes past readings only. It is not a prediction "
    "interval and does not bound the next observation."
)

# --- Station-wise table (insufficient-history stations stay visible) -------
st.subheader("All stations")
table_columns = [
    "station_id",
    "status",
    "predicted_level_m_bgl",
    "latest_observed_level_m_bgl",
    "latest_observed_date",
    "observation_count",
    "history_std_m",
]
table = result[table_columns].copy()  # copy: never mutate the original result

st.dataframe(
    table,
    hide_index=True,
    width="stretch",
    column_config={
        "station_id": st.column_config.TextColumn("Station ID", width="large"),
        "status": st.column_config.TextColumn("Status"),
        "predicted_level_m_bgl": st.column_config.NumberColumn(
            "Historical mean estimate (m bgl)", format="%.2f"
        ),
        "latest_observed_level_m_bgl": st.column_config.NumberColumn(
            "Latest observed level (m bgl)", format="%.2f"
        ),
        "latest_observed_date": st.column_config.DateColumn(
            "Latest observation date", format="YYYY-MM-DD"
        ),
        "observation_count": st.column_config.NumberColumn(
            "Observation count", format="%d"
        ),
        "history_std_m": st.column_config.NumberColumn(
            "Historical variability, SD (m)", format="%.2f"
        ),
    },
)
st.caption(
    "Blank estimates mean the station has too little history. Missing values are "
    "never replaced with zero. Click a column header to sort."
)