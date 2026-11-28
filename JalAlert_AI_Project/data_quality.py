import streamlit as st

from jalalert.data import (
    LEVEL,
    empty_columns,
    load_groundwater,
    load_scarcity,
    load_villages,
    missing_table,
    reading_rounds,
    stations_sharing_coordinates,
    stations_sharing_name,
)
from jalalert.ui import page_header

gw = load_groundwater()
villages = load_villages()
scarcity = load_scarcity()

page_header(
    "Data Quality",
    "What is missing, what is ambiguous and what is inconsistent in the source data. "
    "Everything here is calculated live from the CSV files. Missing means the source has no value; "
    "nothing has been filled in.",
)

empty_roster = empty_columns(villages)

m1, m2, m3, m4 = st.columns(4)
m1.metric("Physical stations", f"{gw['station_id'].nunique():,}")
m2.metric("Missing groundwater readings", f"{int(gw[LEVEL].isna().sum()):,}")
m3.metric("Roster columns 100% empty", f"{len(empty_roster)} of {villages.shape[1]}")
m4.metric("Readings date range", f"{gw['record_date'].min().year} to {gw['record_date'].max().year}")

tab_gw, tab_ids, tab_rounds, tab_roster, tab_scarcity = st.tabs(
    ["Groundwater", "Station identity", "Reading rounds", "Village roster", "Taluk scarcity"]
)

with tab_gw:
    st.dataframe(missing_table(gw), hide_index=True, width="stretch")
    st.caption("RL_MSL is completely empty and is not used anywhere in this app.")
    st.info(
        "**Source check.** The January readings of the Mashal, Sasargaon and Afzalpur1 stations "
        "were compared with the CGWB raw file and match it exactly, so the cleaning did not change them. "
        "This does not show that the readings are correct in the field. "
        "The source file ends in Aug 2024, although its name says 2025."
    )

with tab_ids:
    st.markdown("#### Station names used by more than one location")
    same_name = stations_sharing_name(gw)
    if same_name.empty:
        st.info("Every station name belongs to exactly one location.")
    else:
        st.dataframe(same_name, hide_index=True, width="stretch")
    st.caption(
        "Where one name covers two locations, the name alone is not a unique ID. "
        "The app identifies a station by name plus coordinates, and the readings of the two stay separate."
    )

    st.markdown("#### Different stations at identical coordinates")
    same_place = stations_sharing_coordinates(gw)
    if same_place.empty:
        st.info("No two stations share coordinates.")
    else:
        st.dataframe(same_place, hide_index=True, width="stretch")
    st.caption(
        "Their readings differ, so they are kept as separate stations. Their dots overlap on the map."
    )

with tab_rounds:
    st.markdown("#### Valid readings by round and year")
    st.dataframe(reading_rounds(gw), width="stretch")
    st.caption(
        "Readings exist for four rounds only. A zero means that round was not measured that year, which is why "
        "May cannot support a trend. Only compare the same round across years."
    )

with tab_roster:
    st.dataframe(missing_table(villages), hide_index=True, width="stretch")
    st.caption(
        "Village-level supply, frequency, source and shortage fields are all empty in the roster. "
        "No village can be called short of water from this data."
    )
    st.caption(
        "918 villages, but 32 village names appear more than once. "
        "Villages must be matched by census village code, never by name."
    )

with tab_scarcity:
    totals = scarcity.groupby("reporting_year").agg(
        sum_of_taluk_counts=("scarcity_count", "sum"),
        reported_district_total=("district_total_reported", "first"),
    ).reset_index()
    st.dataframe(totals, hide_index=True, width="stretch")
    st.caption("Where these two numbers differ, the source is inconsistent. We keep both and do not correct it.")
    st.dataframe(missing_table(scarcity), hide_index=True, width="stretch")
    st.info(
        "**Taluk names (checked by hand on 28 Nov 2026).** The scarcity source uses 11 taluks. "
        "10 of them match the Local Government Directory list exactly; only Jevargi is spelled "
        "Jewargi in the directory. The village roster uses the 7 taluks of Census 2011, so the two "
        "are still not joined."
    )
    st.info(
        "**Where these counts come from.** The roster file names a press note, shared as an attachment, "
        "and a news report from March 2026. The original government document has not been checked."
    )

st.page_link("views/about.py", label="Related: About & Data Limitations")