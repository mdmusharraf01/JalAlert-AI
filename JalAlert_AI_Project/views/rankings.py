import streamlit as st

from jalalert.data import NOT_CHECKABLE, compute_trends, load_groundwater, rank_table
from jalalert.ui import bar_chart, page_header

gw = load_groundwater()
trends = compute_trends(gw)

page_header(
    "Station Rankings",
    "Stations sorted by how much depth changed per year in the same month. This is a sort order to help "
    "decide where to look first. It is not a risk score and no station is labelled declining or critical.",
)

# ---- Filters ----
f1, f2, f3 = st.columns([1, 2, 2])
month_pick = f1.selectbox("Month to compare", ["Jan", "Aug", "Nov"])
top_n = f2.slider("Show top N stations", min_value=5, max_value=50, value=15)
only_stable = f3.checkbox("Hide stations whose trend direction flips if one year is dropped")

base = rank_table(trends, gw, month_pick)
rank = base[base["direction_stable"] != "no"] if only_stable else base
shown = rank.head(top_n)

# ---- Summary for the chosen month ----
checkable = base[base["direction_stable"] != NOT_CHECKABLE]
flips = int((checkable["direction_stable"] == "no").sum())
s1, s2, s3, s4 = st.columns(4)
s1.metric("Stations with a trend", f"{len(base)}")
s2.metric("Water table getting deeper", f"{int((base['slope_m_per_year'] > 0).sum())}")
s3.metric("Water table getting shallower", f"{int((base['slope_m_per_year'] < 0).sum())}")
s4.metric(
    "Direction decided by one year",
    f"{flips} of {len(checkable)}" if len(checkable) else "n/a (3 years only)",
    help="Stations whose direction reverses when any single year is dropped. Needs 4 years of data.",
)

if shown.empty:
    st.info("No stations match these filters.")
else:
    # ---- Chart and table ----
    st.markdown("#### Slope by station")
    bar_chart(
        shown[["station_id", "slope_m_per_year", "years_used", "direction_stable"]],
        "station_id",
        "slope_m_per_year",
        "Slope (m per year). Positive = water table getting deeper",
        tooltip=["station_id", "slope_m_per_year", "years_used", "direction_stable"],
    )

    st.markdown("#### Details")
    st.dataframe(
        shown[["station_id", "years_used", "slope_m_per_year", "direction_stable",
               "latest_date", "latest_month", "latest_depth_m_bgl"]],
        hide_index=True,
        width="stretch",
    )

    # ---- Jump to the station page ----
    st.markdown("#### Look at one of these stations")
    j1, j2 = st.columns([3, 1])
    jump = j1.selectbox("Station", shown["station_id"].tolist(), label_visibility="collapsed")
    if j2.button("Open in Groundwater Monitoring"):
        st.session_state["focus_station"] = jump
        st.switch_page("views/groundwater.py")

st.caption(
    "Sorted by slope (metres per year, positive = water table getting deeper) for the chosen month only. "
    "Each slope uses only 3 to 4 yearly values, and one unusual reading can change it a lot, which is what "
    "direction_stable shows. Check any station on the Groundwater Monitoring page before drawing a conclusion. "
    "latest_depth is the most recent reading of any month, so compare it only with readings from the same "
    "month (latest_month)."
)
st.page_link("views/groundwater.py", label="Back to Groundwater Monitoring")
