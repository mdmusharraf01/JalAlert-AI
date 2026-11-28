import streamlit as st

from jalalert.data import (
    LEVEL,
    MONTH_NAMES,
    compute_trends,
    four_year_counts,
    load_groundwater,
    season_pair_summary,
    trend_summary,
)
from jalalert.ui import get_palette, page_header

gw = load_groundwater()
trends = compute_trends(gw)

page_header(
    "Groundwater Monitoring",
    "Readings from the monitoring stations: one station at a time, the same-season comparison, "
    "the district-wide pattern and the station map.",
)

with st.expander("How to read groundwater depth"):
    st.markdown(
        "- Values are depths in metres below ground level (m bgl).\n"
        "- A larger number means the water table is deeper at that station.\n"
        "- Readings exist for four rounds only: January, May, August and November.\n"
        "- A reading describes that station. It is not a village supply value.\n"
        "- Compare values only from the same month. Different months are different seasons."
    )

# ---- Filters: tehsil narrows the station list ----
tehsils = ["All"] + sorted(gw["Tehsil"].dropna().unique().tolist())
f1, f2 = st.columns([1, 2])
tehsil = f1.selectbox("Tehsil", tehsils)
pool = gw if tehsil == "All" else gw[gw["Tehsil"] == tehsil]
station_names = sorted(pool["station_id"].dropna().unique().tolist())

# The Station Rankings page can send the user here with a station already chosen.
focus = st.session_state.get("focus_station")
start = station_names.index(focus) if focus in station_names else 0
selected = f2.selectbox("Monitoring station", station_names, index=start)
st.session_state["focus_station"] = selected

g = gw[gw["station_id"] == selected].sort_values("record_date")
valid_g = g.dropna(subset=[LEVEL])

# ---- Selected station summary ----
if valid_g.empty:
    st.info("This station has no valid readings.")
else:
    village = g["Village"].dropna().iloc[0] if g["Village"].notna().any() else "not recorded in source"
    newest = valid_g.iloc[-1]
    s1, s2, s3, s4 = st.columns(4)
    s1.metric("Village (as recorded)", village)
    s2.metric("Valid readings", f"{len(valid_g)} of {len(g)}")
    s3.metric("First to last reading", f"{g['record_date'].min():%b %Y} to {g['record_date'].max():%b %Y}")
    s4.metric(
        "Most recent depth (m bgl)",
        f"{newest[LEVEL]:.2f}",
        help=f"Reading of {newest['record_date']:%d %b %Y}. Compare it only with the same month of other years.",
    )

tab_station, tab_season, tab_district, tab_map = st.tabs(
    ["Station readings", "Seasonal view and trend", "District pattern", "Station map"]
)

# ---- Tab 1: raw readings ----
with tab_station:
    if g.empty:
        st.info("No readings for this station.")
    else:
        st.line_chart(g.set_index("record_date")[LEVEL], color=get_palette()["primary"])
        st.caption("Depth in m bgl. A higher point means a deeper water table. Gaps are rounds with no recorded value.")
        st.dataframe(
            g[["Station", "Village", "record_date", LEVEL, "Latitude", "Longitude"]],
            width="stretch",
            hide_index=True,
        )

# ---- Tab 2: same-season comparison and indicative trend ----
with tab_season:
    st.markdown("#### Same-season comparison for this station")
    if not g.empty:
        gs = valid_g.copy()
        gs["year"] = gs["record_date"].dt.year
        gs["season"] = gs["record_date"].dt.month.map(MONTH_NAMES)
        season_table = gs.pivot_table(index="season", columns="year", values=LEVEL, aggfunc="mean")
        season_table = season_table.reindex([m for m in MONTH_NAMES.values() if m in season_table.index])
        if season_table.empty:
            st.info("No valid readings for this station.")
        else:
            st.dataframe(season_table.round(2), width="stretch")
            st.line_chart(season_table.T)
        st.caption(
            "Depth in m bgl: a higher number means a deeper water table. Compare values only within the same "
            "row (same month); Jan, May, Aug and Nov are different seasons. A row with fewer than 3 years "
            "is not a trend."
        )

    st.markdown("#### Indicative trend for this station")
    mine = trends[trends["station_id"] == selected].copy()
    if mine.empty:
        st.info("Not enough data for a trend: needs 8+ valid readings and 3+ years in the same month.")
    else:
        mine["month"] = mine["month"].map(MONTH_NAMES)
        st.dataframe(
            mine[["month", "years_used", "slope_m_per_year", "direction_stable"]],
            hide_index=True,
            width="stretch",
        )
        st.caption(
            "Slope in metres per year. Positive means the water table is getting deeper. Based on only 3 to 4 "
            "yearly values per month. direction_stable asks: does the direction (deeper or shallower) stay the "
            "same if any single year is dropped? 'no' means one year is deciding the result."
        )

# ---- Tab 3: district-wide pattern ----
with tab_district:
    st.markdown("#### District-wide pattern (indicative only)")
    st.dataframe(trend_summary(trends).round(2), hide_index=True, width="stretch")
    n_four, n_flip = four_year_counts(trends)
    st.caption(
        f"Of {n_four} station-months with 4 years of data, {n_flip} change direction if any single year is "
        "dropped. Station-months with only 3 years cannot be checked this way."
    )
    st.warning(
        "This covers only 2021 to 2024. It is not a long-term trend and does not separate rainfall variation "
        "from real decline. May is excluded because it has data for only 2 years (2022, 2023). The Nov slope "
        "uses 3 years. No station is labelled declining or critical."
    )

    st.markdown("#### Seasonal swing within the same year (indicative)")
    swing_summary, swing_by_year = season_pair_summary(gw)
    st.dataframe(swing_summary.round(2), hide_index=True, width="stretch")
    st.markdown("Median change in depth (m) by year")
    st.dataframe(swing_by_year.round(2), width="stretch")
    st.caption(
        "Same station, same year, later round minus earlier round. Positive = deeper in the later month, "
        "negative = shallower. The seasonal swing (about 1 to 2 m) is as large as the yearly slopes, so values "
        "from different months must never be compared as a trend. No rainfall data is loaded in this project, "
        "so the cause of the swing is not tested here."
    )

# ---- Tab 4: map ----
with tab_map:
    loc = (
        gw.drop_duplicates("station_id")[["station_id", "Latitude", "Longitude"]]
        .dropna()
        .rename(columns={"Latitude": "latitude", "Longitude": "longitude"})
    )
    loc["color"] = [get_palette()["accent"] if sid == selected else get_palette()["primary"] for sid in loc["station_id"]]
    st.map(loc, latitude="latitude", longitude="longitude", color="color")
    st.caption(
        f"{len(loc)} stations plotted. The orange dot is the station selected above. "
        f"Latitude range {loc['latitude'].min():.2f} to {loc['latitude'].max():.2f}, "
        f"longitude range {loc['longitude'].min():.2f} to {loc['longitude'].max():.2f}. "
        "Positions are as given in the source and have not been checked against district boundaries. "
        "Three pairs of different stations share the same coordinates (Wadger/Wadgera, Martur/Narnal, "
        "Belamagi/Darga Sirur), so some dots overlap. Their readings differ, so they are kept as separate "
        "stations. Madnal_1 (15.85, 76.00) lies about 160 km from the median station position, roughly twice "
        "as far as any other station, and has no village name. Its coordinates are unverified and are kept "
        "as given."
    )

