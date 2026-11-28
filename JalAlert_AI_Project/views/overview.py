import streamlit as st

from jalalert.data import (
    LEVEL,
    compute_trends,
    empty_columns,
    load_groundwater,
    load_pws,
    load_scarcity,
    load_villages,
    stations_sharing_name,
    taluk_name_check,
    trend_summary,
)
from jalalert.ui import page_header

gw = load_groundwater()
villages = load_villages()
scarcity = load_scarcity()
pws = load_pws()
trends = compute_trends(gw)

page_header(
    "Overview",
    "What the data covers and what it cannot tell us yet. Detailed tables and charts are on the pages "
    "listed in the sidebar.",
)

# ---- Key project statistics ----
m1, m2, m3, m4 = st.columns(4)
m1.metric("Village roster records", f"{len(villages):,}")
m2.metric("Groundwater monitoring stations", f"{gw['station_id'].nunique():,}")
m3.metric("Valid groundwater readings", f"{int(gw[LEVEL].notna().sum()):,}")
m4.metric("Taluk scarcity records", f"{len(scarcity):,}")

st.markdown("")

# ---- Three short summaries ----
c1, c2, c3 = st.columns(3)

with c1.container(border=True):
    st.markdown("**Groundwater monitoring**")
    first, last = gw["record_date"].min(), gw["record_date"].max()
    st.markdown(f"{gw['station_id'].nunique()} stations, readings from {first:%b %Y} to {last:%b %Y}.")
    st.markdown(f"{int(gw[LEVEL].isna().sum())} readings have no recorded depth.")
    ts = trend_summary(trends)
    if not ts.empty:
        parts = ", ".join(f"{r.month} {r.deeper} of {r.stations}" for r in ts.itertuples())
        st.markdown(f"Stations where the same-month water table is getting deeper: {parts}.")
    st.caption("Indicative only. Based on four years of data.")
    st.page_link("views/groundwater.py", label="Open Groundwater Monitoring")

with c2.container(border=True):
    latest_year = int(scarcity["reporting_year"].max())
    s = scarcity[scarcity["reporting_year"] == latest_year]
    st.markdown(f"**Taluk scarcity ({latest_year})**")
    if s.empty:
        st.markdown("No scarcity records for this year.")
    else:
        taluk_sum = int(s["scarcity_count"].sum())
        reported = int(s["district_total_reported"].iloc[0])
        st.markdown(f"Taluk counts add up to {taluk_sum}. The source reports a district total of {reported}.")
        top = s.sort_values("scarcity_count", ascending=False).iloc[0]
        st.markdown(f"Highest taluk count: {top['taluk_as_reported']} ({int(top['scarcity_count'])}).")
    st.caption("The source does not name the affected villages.")
    st.page_link("views/scarcity.py", label="Open Taluk-wise Scarcity")

with c3.container(border=True):
    st.markdown("**District PWS / FHTC**")
    kal = pws[pws["district_key"] == "KALABURAGI"]
    if kal.empty:
        st.markdown("No Kalaburagi row was found in the PWS / FHTC file.")
    else:
        r = kal.iloc[0]
        st.markdown(
            f"{int(r['total_villages']):,} villages, of which {int(r['villages_with_pws']):,} "
            "have a piped water supply scheme (PWS)."
        )
        st.markdown(
            f"{int(r['villages_100pct_fhtc']):,} villages are at 100% FHTC; "
            f"{int(r['villages_below_100pct_fhtc']):,} are below 100%."
        )
        tap, total = int(r["households_with_tap_connection"]), int(r["total_households"])
        share = f" ({tap / total * 100:.1f}%)" if total else ""
        st.markdown(f"{tap:,} of {total:,} households have a tap connection{share}.")
    st.caption("District-level figures. Not village-level.")
    st.page_link("views/pws.py", label="Open PWS / FHTC Analysis")

st.markdown("")

# ---- Important data-quality warnings (calculated live) ----
issues = []
empty = empty_columns(villages)
issues.append(
    f"{len(empty)} of {villages.shape[1]} village roster columns are completely empty. "
    "There is no village-level supply, source or shortage data yet."
)
issues.append(f"{int(gw[LEVEL].isna().sum())} groundwater readings have no recorded depth. Nothing has been filled in.")
for year, grp in scarcity.groupby("reporting_year"):
    reported_values = grp["district_total_reported"].dropna().unique()
    taluk_sum = int(grp["scarcity_count"].sum())
    if len(reported_values) == 1 and taluk_sum != int(reported_values[0]):
        issues.append(
            f"{int(year)}: taluk scarcity counts add up to {taluk_sum}, but the source reports a district "
            f"total of {int(reported_values[0])}. Both numbers are kept as given."
        )
status_counts = taluk_name_check(villages, scarcity)["status"].value_counts()
issues.append(
    "The roster and the scarcity source use different taluk lists "
    f"({status_counts.get('same name in both', 0)} names match exactly, "
    f"{status_counts.get('roster only', 0)} roster only, "
    f"{status_counts.get('scarcity source only', 0)} scarcity source only), so they are not joined."
)
shared_names = stations_sharing_name(gw)["Station"].nunique()
if shared_names:
    issues.append(
        f"{shared_names} station name(s) belong to two different locations, so stations are identified "
        "by name plus coordinates."
    )
issues.append("Groundwater trends use 2021 to 2024 only and cannot separate rainfall variation from long-term change.")

st.warning("**Read before using any number**\n\n" + "\n".join(f"- {text}" for text in issues))
st.page_link("views/data_quality.py", label="See the full data quality report")

# ---- Quick navigation ----
st.subheader("Go to detailed analysis")
destinations = [
    ("views/groundwater.py", "Groundwater Monitoring", "Station readings, seasonal view, district pattern and map."),
    ("views/rankings.py", "Station Rankings", "Stations sorted by same-month trend, with a stability check."),
    ("views/demand.py", "Village Water Demand", "Scenario demand estimate from Census 2011 population."),
    ("views/scarcity.py", "Taluk-wise Scarcity", "Reported scarcity counts and the taluk name check."),
    ("views/pws.py", "PWS / FHTC Analysis", "District piped water and tap connection figures."),
    ("views/data_quality.py", "Data Quality", "Missing data, station identity and reading rounds."),
    ("views/about.py", "About & Data Limitations", "Scope, limitations and the data still needed."),
]
columns = st.columns(4)
for i, (path, label, blurb) in enumerate(destinations):
    with columns[i % 4]:
        st.page_link(path, label=label)
        st.caption(blurb)
