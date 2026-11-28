import streamlit as st

from jalalert.data import load_csv
from jalalert.ui import page_header

page_header(
    "About & Data Limitations",
    "What this application is for, what it deliberately does not do, and which data is still missing.",
)

tab_about, tab_limits, tab_files, tab_next = st.tabs(
    ["About", "Data limitations", "Data files", "Data still needed"]
)

with tab_about:
    st.markdown(
        """
JalAlert AI is a data explorer for village-level water stress in Kalaburagi district, Karnataka. It brings
together groundwater monitoring readings, the Census 2011 village roster, taluk scarcity reports and district
piped water figures, and shows each one with its limits.

**Current honest scope:** data explorer, demand estimation scenarios, groundwater trend inspection, and
taluk scarcity reporting.

**What it does not do:** it does not predict shortages, score villages or label any village as scarce.
There are no village-level shortage records to learn from, and the village roster holds no supply data.
Validated risk scoring and tanker allocation simulation can only be added after the assumptions are written
down and the missing inputs are collected.
        """
    )

with tab_limits:
    st.markdown(
        """
- No measured village-wise water supply or consumption values are present in the uploaded village roster.
- No complete village-level shortage labels are available.
- Groundwater values belong to monitoring stations, not automatically to every nearby village.
- Census population is from 2011; demand is therefore estimated.
- Taluk names in the roster (Census 2011) and the scarcity source do not match, so they are not joined.
- The PWS / FHTC figures are district-level and are not joined onto individual villages.
- Groundwater trends rest on only 4 years (2021 to 2024) and several are decided by a single year.
- Readings exist for four rounds only (Jan, May, Aug, Nov), so different months must not be compared as a trend.
- Tanker capacities, trip logs, source yields and road travel times are not available for real allocation
  optimization.
        """
    )

with tab_files:
    files = [
        ("kalaburagi_groundwater_clean.csv", "Groundwater Monitoring, Station Rankings, Data Quality, Overview"),
        ("kalaburagi_village_roster_clean.csv", "Village Water Demand, Data Quality, Overview"),
        ("kalaburagi_taluk_scarcity_clean.csv", "Taluk-wise Scarcity, Data Quality, Overview"),
        ("state_pws_fhtc_clean.csv", "PWS / FHTC Analysis, Overview"),
        ("kalaburagi_groundwater_station_summary.csv",
         "Not used by any page. Station statistics are calculated from the readings instead."),
    ]
    rows = []
    for name, used_in in files:
        df = load_csv(name)
        rows.append({"file": name, "rows": len(df), "columns": df.shape[1], "used in": used_in})
    st.dataframe(rows, hide_index=True, width="stretch")
    st.caption("Files are read from data/cleaned. The app never changes them.")

with tab_next:
    st.markdown(
        """
In order of priority:

1. Village-wise actual water supply.
2. Supply frequency and hours.
3. Tanker deployment and quantity.
4. Village-level water shortage incidents.
5. Water source status and yield.
6. Historical rainfall with dates and locations.
7. An official village-code mapping between datasets.

Prefer government sources and check each file against its original publication before adding it.
        """
    )
