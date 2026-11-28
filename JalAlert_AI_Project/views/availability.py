import pandas as pd
import streamlit as st

from jalalert.data import LEVEL, load_groundwater, load_villages
from jalalert.ui import page_header

gw = load_groundwater()
villages = load_villages()

n_stations = gw["station_id"].nunique()
n_valid = int(gw[LEVEL].notna().sum())
first_year = gw["record_date"].min().year
last_year = gw["record_date"].max().year
n_villages = len(villages)

page_header(
    "Data Availability",
    "For each indicator this project could use: do we have it, how good is it, and what is needed to get it. "
    "No score or ranking is calculated from this table.",
)

# One row per indicator. Status is one of: Measured, Estimated, Assumption, Missing.
rows = [
    {
        "Indicator": "Groundwater depth",
        "Level": "Station",
        "Status": "Measured",
        "What we have": f"{n_valid:,} valid readings at {n_stations} stations, {first_year} to {last_year}, "
                        "four rounds a year (Jan, May, Aug, Nov).",
        "Source": "CGWB manual quarterly readings",
        "Needed next": "Readings after Aug 2024 are not in the source file.",
    },
    {
        "Indicator": "Groundwater same-month trend",
        "Level": "Station",
        "Status": "Estimated",
        "What we have": "A slope calculated from the measured readings. Four years only, so indicative.",
        "Source": "Calculated in this app",
        "Needed next": "More years of data, and rainfall to separate it from yearly variation.",
    },
    {
        "Indicator": "Village population and households",
        "Level": "Village",
        "Status": "Measured",
        "What we have": f"{n_villages} villages, Census 2011 figures.",
        "Source": "Census 2011",
        "Needed next": "Figures are from 2011. A newer source, if one exists.",
    },
    {
        "Indicator": "Village water demand",
        "Level": "Village",
        "Status": "Assumption",
        "What we have": "Population multiplied by a litres-per-person-per-day value that the user sets. "
                        "The default is 55.",
        "Source": "Calculated in this app",
        "Needed next": "Actual supply per person, to compare against.",
    },
    {
        "Indicator": "Villages at risk of scarcity (count)",
        "Level": "Taluk",
        "Status": "Estimated",
        "What we have": "Counts per taluk for 2025 and 2026, as published by the source. "
                        "2026 taluk counts add up to 286, the source reports 283.",
        "Source": "A press note (shared as an attachment) and a news report, March 2026",
        "Needed next": "The original government document, and the list of affected villages.",
    },
    {
        "Indicator": "Piped water supply and tap coverage",
        "Level": "District",
        "Status": "Measured",
        "What we have": "District-level totals only. An administrative record, not village-level.",
        "Source": "PWS and FHTC coverage file",
        "Needed next": "Village-level figures, and reconciling 856 villages here with 918 in the roster.",
    },
    {
        "Indicator": "Village-wise tap connections",
        "Level": "Village",
        "Status": "Missing",
        "What we have": "The roster columns exist but are empty.",
        "Source": "Jal Jeevan Mission village information (to be checked)",
        "Needed next": "Village data matched to the roster by census village code.",
    },
    {
        "Indicator": "Supply frequency and hours",
        "Level": "Village",
        "Status": "Missing",
        "What we have": "Nothing. The roster columns are empty.",
        "Source": "No verified source found yet",
        "Needed next": "A source, probably the district water supply office.",
    },
    {
        "Indicator": "Actual supply per person",
        "Level": "Village",
        "Status": "Missing",
        "What we have": "Nothing. The roster column is empty.",
        "Source": "No verified source found yet",
        "Needed next": "A source for litres supplied, not only tap connections.",
    },
    {
        "Indicator": "Water source type and scheme",
        "Level": "Village",
        "Status": "Missing",
        "What we have": "Nothing. The roster columns are empty.",
        "Source": "Jal Jeevan Mission village information (to be checked)",
        "Needed next": "Village data matched by census village code.",
    },
    {
        "Indicator": "Which villages face shortage",
        "Level": "Village",
        "Status": "Missing",
        "What we have": "Not published in any source we have. No village can be called short of water.",
        "Source": "None",
        "Needed next": "A published village list, or field reports.",
    },
    {
        "Indicator": "Tanker deployment",
        "Level": "Village",
        "Status": "Missing",
        "What we have": "Nothing.",
        "Source": "No verified source found yet",
        "Needed next": "Records from the district office. Capacity, trips and distance for any simulation.",
    },
    {
        "Indicator": "Source yield",
        "Level": "Village",
        "Status": "Missing",
        "What we have": "Nothing.",
        "Source": "No verified source found yet",
        "Needed next": "A source for borewell and scheme yield.",
    },
    {
        "Indicator": "Rainfall",
        "Level": "Taluk or hobli",
        "Status": "Missing",
        "What we have": "Nothing in the project yet.",
        "Source": "KSNDMC (to be requested)",
        "Needed next": "Monthly or daily rainfall. Annual totals are too coarse for the four reading rounds.",
    },
    {
        "Indicator": "Census village code to LGD village code",
        "Level": "Village",
        "Status": "Missing",
        "What we have": "Only a list of 11 taluks (subdistricts) with their LGD codes.",
        "Source": "Local Government Directory (to be downloaded)",
        "Needed next": "The village-level directory file.",
    },
    {
        "Indicator": "Mapping of 7 Census taluks to 11 current taluks",
        "Level": "Village",
        "Status": "Missing",
        "What we have": "Taluk names only. Boundaries changed, so names alone do not give the mapping.",
        "Source": "Follows from the village-level directory",
        "Needed next": "The village-level directory file.",
    },
]
table = pd.DataFrame(rows)

counts = table["Status"].value_counts()
m1, m2, m3, m4 = st.columns(4)
m1.metric("Measured", int(counts.get("Measured", 0)))
m2.metric("Estimated", int(counts.get("Estimated", 0)))
m3.metric("Assumption", int(counts.get("Assumption", 0)))
m4.metric("Missing", int(counts.get("Missing", 0)))

choice = st.radio(
    "Show",
    ["All", "Measured", "Estimated", "Assumption", "Missing"],
    horizontal=True,
)
shown = table if choice == "All" else table[table["Status"] == choice]

if shown.empty:
    st.info("No indicator has this status.")
else:
    st.dataframe(shown, hide_index=True, width="stretch")

with st.expander("What the four statuses mean"):
    st.markdown(
        "- **Measured:** a value recorded by an instrument or kept in an official record.\n"
        "- **Estimated:** worked out from other data, or an estimate published by the source and not checked here.\n"
        "- **Assumption:** a value we chose. The user can change it.\n"
        "- **Missing:** no data in hand. Nothing is filled in."
    )
st.caption("Update this table by hand when new data is added. A row moves from Missing to Measured only after the source is checked.")