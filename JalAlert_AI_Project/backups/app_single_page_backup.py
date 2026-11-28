import numpy as np
import pandas as pd
import streamlit as st
from pathlib import Path

st.set_page_config(page_title="JalAlert AI | Data Explorer", layout="wide")
ROOT = Path(__file__).parent
DATA = ROOT / "data" / "cleaned"


@st.cache_data
def load(name):
    return pd.read_csv(DATA / name)


gw = load("kalaburagi_groundwater_clean.csv")
stations = load("kalaburagi_groundwater_station_summary.csv")
villages = load("kalaburagi_village_roster_clean.csv")
scarcity = load("kalaburagi_taluk_scarcity_clean.csv")
pws = load("state_pws_fhtc_clean.csv")

# ---------------------------------------------------------------
# Groundwater preparation
# record_date: text -> real date
# station_id: station name + coordinates (two different stations are both
# named "Mallabad", so the name alone is not a unique ID)
# ---------------------------------------------------------------
gw["record_date"] = pd.to_datetime(gw["record_date"])
gw["station_id"] = (
    gw["Station"] + " (" + gw["Latitude"].round(4).astype(str)
    + ", " + gw["Longitude"].round(4).astype(str) + ")"
)

month_names = {1: "Jan", 5: "May", 8: "Aug", 11: "Nov"}

st.title("JalAlert AI - Water Stress Data Explorer")
st.caption("Kalaburagi district | Initial data-exploration MVP. This is not a validated shortage-prediction system.")

with st.sidebar:
    st.header("Scenario assumptions")
    lpcd = st.number_input(
        "Per-capita daily water norm (L/person/day)",
        min_value=1, max_value=200, value=55, step=1,
        help="Editable planning assumption. This is not a measured village supply value.",
    )
    st.caption("Demand values below are estimates using Census 2011 population x selected LPCD.")

c1, c2, c3, c4 = st.columns(4)
c1.metric("Village roster records", f"{len(villages):,}")
c2.metric("Groundwater stations", f"{gw['station_id'].nunique():,}")
c3.metric("Groundwater readings", f"{gw['groundwater_level_m_bgl'].notna().sum():,}")
c4.metric("Taluk scarcity records", f"{len(scarcity):,}")

# ---------------------------------------------------------------
# 1. Estimated village water demand
# ---------------------------------------------------------------
st.subheader("1. Estimated village water demand")
demand = villages[['district', 'taluk_census_2011', 'village_name',
                   'census_village_code', 'population_census_2011']].copy()
demand['estimated_demand_litres_per_day'] = demand['population_census_2011'] * lpcd
demand['estimated_demand_kl_per_day'] = demand['estimated_demand_litres_per_day'] / 1000
st.warning("This is a scenario estimate based on 2011 population. It is NOT actual consumption, available supply, or water deficit.")
sel_taluk = st.selectbox("Filter by taluk", ["All"] + sorted(demand['taluk_census_2011'].dropna().unique().tolist()))
view = demand if sel_taluk == "All" else demand[demand['taluk_census_2011'] == sel_taluk]
st.dataframe(view.sort_values('estimated_demand_litres_per_day', ascending=False),
             width="stretch", hide_index=True)
st.download_button("Download demand estimate CSV", view.to_csv(index=False).encode('utf-8'),
                   "jalalert_demand_estimates.csv", "text/csv")

st.subheader("Taluk-wise population and households (Census 2011)")
taluk_summary = (
    villages.groupby("taluk_census_2011")
    .agg(
        villages=("census_village_code", "count"),
        households=("total_households_census_2011", "sum"),
        population=("population_census_2011", "sum"),
    )
    .reset_index()
    .sort_values("population", ascending=False)
)
taluk_summary["estimated_demand_kl_per_day"] = (taluk_summary["population"] * lpcd / 1000).round(1)
st.dataframe(taluk_summary, hide_index=True, width="stretch")
st.bar_chart(taluk_summary.set_index("taluk_census_2011")["population"])
st.caption(
    f"Total villages in roster: {taluk_summary['villages'].sum():,}. "
    "Population and households are Census 2011 figures. Demand is an estimate, not actual supply or consumption."
)

# ---------------------------------------------------------------
# 2. Groundwater monitoring
# ---------------------------------------------------------------
st.subheader("2. Groundwater monitoring")
st.caption("Groundwater level is in metres below ground level (m bgl). A larger depth value generally means "
           "the water table is deeper at that station; do not interpret it as village supply.")

station_names = sorted(gw['station_id'].dropna().unique().tolist())
selected = st.selectbox("Choose monitoring station", station_names)
g = gw[gw['station_id'] == selected].sort_values('record_date')

if not g.empty:
    st.line_chart(g.set_index('record_date')['groundwater_level_m_bgl'])
    st.dataframe(g[['Station', 'Village', 'record_date', 'groundwater_level_m_bgl', 'Latitude', 'Longitude']],
                 width="stretch", hide_index=True)
else:
    st.info("No readings for this station.")

# ---- Same-season comparison ----
st.markdown("#### Same-season comparison for this station")
if not g.empty:
    gs = g.dropna(subset=['groundwater_level_m_bgl']).copy()
    gs['year'] = gs['record_date'].dt.year
    gs['season'] = gs['record_date'].dt.month.map(month_names)
    season_table = gs.pivot_table(index='season', columns='year',
                                  values='groundwater_level_m_bgl', aggfunc='mean')
    season_table = season_table.reindex([s for s in ["Jan", "May", "Aug", "Nov"] if s in season_table.index])
    if season_table.empty:
        st.info("No valid readings for this station.")
    else:
        st.dataframe(season_table.round(2), width="stretch")
        st.line_chart(season_table.T)
    st.caption(
        "Depth in m bgl: a higher number means a deeper water table. Compare values only within the same row "
        "(same month); Jan, May, Aug and Nov are different seasons. A row with fewer than 3 years is not a trend."
    )


# ---- Indicative trends ----
def direction_check(xs, ys, full_slope):
    """Does the trend direction (deeper / shallower) survive dropping any ONE year?
    Needs 4 yearly values. With only 3, dropping one leaves 2 points, which proves nothing."""
    if len(xs) < 4:
        return "n/a (3 yrs)"
    for k in range(len(xs)):
        s2 = np.polyfit(xs[:k] + xs[k + 1:], ys[:k] + ys[k + 1:], 1)[0]
        if (s2 > 0) != (full_slope > 0):
            return "no"
    return "yes"


@st.cache_data
def compute_trends(df):
    v = df.dropna(subset=['groundwater_level_m_bgl']).copy()
    v['year'] = v['record_date'].dt.year
    v['month'] = v['record_date'].dt.month
    counts = v.groupby('station_id')['groundwater_level_m_bgl'].count()
    v = v[v['station_id'].isin(counts[counts >= 8].index)]
    by = (v.groupby(['station_id', 'month', 'year'])['groundwater_level_m_bgl']
          .mean().reset_index())
    rows = []
    for (sid, month), grp in by.groupby(['station_id', 'month']):
        if grp['year'].nunique() >= 3:
            xs = grp['year'].tolist()
            ys = grp['groundwater_level_m_bgl'].tolist()
            slope = np.polyfit(xs, ys, 1)[0]
            rows.append({'station_id': sid, 'month': month,
                         'years_used': grp['year'].nunique(),
                         'slope_m_per_year': round(slope, 2),
                         'direction_stable': direction_check(xs, ys, slope)})
    return pd.DataFrame(rows, columns=['station_id', 'month', 'years_used',
                                       'slope_m_per_year', 'direction_stable'])


@st.cache_data
def season_pair_summary(df):
    """Same station, same year: how much does depth change from one round to the next?"""
    names = {1: "Jan", 5: "May", 8: "Aug", 11: "Nov"}
    pairs = [(1, 8), (1, 11), (8, 11)]
    order = [f"{names[a]} to {names[b]}" for a, b in pairs]
    v = df.dropna(subset=['groundwater_level_m_bgl']).copy()
    v['year'] = v['record_date'].dt.year
    v['month'] = v['record_date'].dt.month
    by = (v.groupby(['station_id', 'year', 'month'])['groundwater_level_m_bgl']
          .mean().reset_index())
    wide = by.pivot_table(index=['station_id', 'year'], columns='month',
                          values='groundwater_level_m_bgl')
    parts = []
    for a, b in pairs:
        both = wide[[a, b]].dropna()
        d = (both[b] - both[a]).rename('change').reset_index()
        d['pair'] = f"{names[a]} to {names[b]}"
        parts.append(d)
    d = pd.concat(parts, ignore_index=True)
    summary = d.groupby('pair').agg(
        station_years=('change', 'count'),
        stations=('station_id', 'nunique'),
        deeper=('change', lambda s: int((s > 0).sum())),
        shallower=('change', lambda s: int((s < 0).sum())),
        median_change_m=('change', 'median'),
    ).reindex(order).reset_index()
    by_year = d.pivot_table(index='pair', columns='year', values='change',
                            aggfunc='median').reindex(order)
    return summary, by_year


trends = compute_trends(gw)

st.markdown("#### Indicative trend for this station")
mine = trends[trends['station_id'] == selected].copy()
if mine.empty:
    st.info("Not enough data for a trend: needs 8+ valid readings and 3+ years in the same month.")
else:
    mine['month'] = mine['month'].map(month_names)
    st.dataframe(mine[['month', 'years_used', 'slope_m_per_year', 'direction_stable']],
                 hide_index=True, width="stretch")
    st.caption("Slope in metres per year. Positive means the water table is getting deeper. "
               "Based on only 3 to 4 yearly values per month. direction_stable = does the direction "
               "(deeper or shallower) stay the same if any single year is dropped? "
               "'no' means one year is deciding the result.")

st.markdown("#### District-wide pattern (indicative only)")
trend_summary = trends.groupby('month')['slope_m_per_year'].agg(
    stations='count',
    deeper=lambda s: int((s > 0).sum()),
    shallower=lambda s: int((s < 0).sum()),
    median_slope='median',
).reset_index()
trend_summary['month'] = trend_summary['month'].map(month_names)
st.dataframe(trend_summary.round(2), hide_index=True, width="stretch")
four_year = trends[trends['direction_stable'] != "n/a (3 yrs)"]
st.caption(
    f"Of {len(four_year)} station-months with 4 years of data, "
    f"{int((four_year['direction_stable'] == 'no').sum())} change direction if any single year is dropped. "
    "Station-months with only 3 years cannot be checked this way."
)
st.warning(
    "This covers only 2021 to 2024. It is not a long-term trend and does not separate "
    "rainfall variation from real decline. May is excluded because it has data for only 2 years "
    "(2022, 2023). The Nov slope uses 3 years. No station is labelled declining or critical."
)

st.markdown("#### Seasonal swing within the same year (indicative)")
swing_summary, swing_by_year = season_pair_summary(gw)
st.dataframe(swing_summary.round(2), hide_index=True, width="stretch")
st.markdown("Median change in depth (m) by year")
st.dataframe(swing_by_year.round(2), width="stretch")
st.caption(
    "Same station, same year, later round minus earlier round. Positive = deeper in the later month, "
    "negative = shallower. The seasonal swing (about 1 to 2 m) is as large as the yearly slopes above, "
    "so values from different months must never be compared as a trend. "
    "No rainfall data is loaded in this project, so the cause of the swing is not tested here."
)

st.markdown("#### Monitoring station locations")
loc = (
    gw.drop_duplicates('station_id')[['station_id', 'Latitude', 'Longitude']]
    .dropna()
    .rename(columns={'Latitude': 'latitude', 'Longitude': 'longitude'})
)
st.map(loc, latitude='latitude', longitude='longitude')
st.caption(
    f"{len(loc)} stations plotted. Latitude range {loc['latitude'].min():.2f} to {loc['latitude'].max():.2f}, "
    f"longitude range {loc['longitude'].min():.2f} to {loc['longitude'].max():.2f}. "
    "Positions are as given in the source and have not been checked against district boundaries. "
    "Three pairs of different stations share the same coordinates (Wadger/Wadgera, Martur/Narnal, "
    "Belamagi/Darga Sirur), so some dots overlap. Their readings differ, so they are kept as separate stations. "
    "Madnal_1 (15.85, 76.00) lies about 160 km from the median station position, roughly twice as far as "
    "any other station, and has no village name. Its coordinates are unverified and are kept as given."
)

st.markdown("#### Stations ranked by indicative trend")
month_pick = st.selectbox("Month to compare", ["Jan", "Aug", "Nov"])
name_to_month = {v: k for k, v in month_names.items()}
rank = trends[trends['month'] == name_to_month[month_pick]].copy()

latest = (
    gw.dropna(subset=['groundwater_level_m_bgl'])
    .sort_values('record_date')
    .groupby('station_id')
    .tail(1)[['station_id', 'record_date', 'groundwater_level_m_bgl']]
    .rename(columns={'record_date': 'latest_date',
                     'groundwater_level_m_bgl': 'latest_depth_m_bgl'})
)
latest['latest_month'] = latest['latest_date'].dt.month.map(month_names)
rank = rank.merge(latest, on='station_id', how='left')
rank['latest_date'] = rank['latest_date'].dt.date

only_stable = st.checkbox("Hide stations whose trend direction flips if one year is dropped")
if only_stable:
    rank = rank[rank['direction_stable'] != 'no']
rank = rank.sort_values('slope_m_per_year', ascending=False)

top_n = st.slider("Show top N stations", min_value=5, max_value=50, value=15)
st.dataframe(
    rank.head(top_n)[['station_id', 'years_used', 'slope_m_per_year', 'direction_stable',
                      'latest_date', 'latest_month', 'latest_depth_m_bgl']],
    hide_index=True, width="stretch",
)
st.caption(
    "Sorted by slope (metres per year, positive = water table getting deeper) for the chosen month only. "
    "This is a sort order, not a risk score. Each slope uses only 3 to 4 yearly values, and one unusual "
    "reading can change it a lot (see direction_stable). Check any station here in the dropdown above "
    "(same-season table) before drawing any conclusion. latest_depth is the most recent reading of any "
    "month, so compare it only with other readings from the same month (latest_month)."
)

# ---------------------------------------------------------------
# 3. Taluk-wise reported scarcity
# ---------------------------------------------------------------
st.subheader("3. Taluk-wise reported scarcity")
years = sorted(scarcity['reporting_year'].dropna().astype(int).unique().tolist())
year = st.selectbox("Reporting year", years, index=len(years) - 1 if years else 0)
s = scarcity[scarcity['reporting_year'] == year].copy()
st.bar_chart(s.set_index('taluk_as_reported')['scarcity_count'])
st.dataframe(
    s[['reporting_year', 'taluk_as_reported', 'scarcity_count', 'district_total_reported',
       'district_total_sum_of_taluk_counts', 'affected_village_names', 'data_notes']],
    width="stretch", hide_index=True,
)

sum_of_taluks = int(s['scarcity_count'].sum())
reported_total = int(s['district_total_reported'].iloc[0]) if not s.empty else None
if reported_total is not None and sum_of_taluks != reported_total:
    st.warning(
        f"Source records show taluk counts summing to {sum_of_taluks} while the reported district total is "
        f"{reported_total}. Treat this as an unresolved source inconsistency."
    )
st.caption("Taluk-level counts only. The source does not identify the affected villages; "
           "no village has been labelled scarce in this app.")

# ---- Taluk name check ----
st.markdown("#### Taluk name check: roster vs scarcity source")
roster_t = set(villages["taluk_key"].dropna().unique())
scar_t = set(scarcity["taluk_key"].dropna().unique())
check = pd.DataFrame({"taluk_key": sorted(roster_t | scar_t)})
check["in_roster_census_2011"] = check["taluk_key"].isin(roster_t)
check["in_scarcity_source"] = check["taluk_key"].isin(scar_t)
check["status"] = check.apply(
    lambda r: "same name in both" if r["in_roster_census_2011"] and r["in_scarcity_source"]
    else ("roster only" if r["in_roster_census_2011"] else "scarcity source only"),
    axis=1,
)
possible_alias = {
    "GULBARGA": "KALABURAGI", "KALABURAGI": "GULBARGA",
    "CHITAPUR": "CHITTAPUR", "CHITTAPUR": "CHITAPUR",
}
check["possible_same_place_unverified"] = check["taluk_key"].map(possible_alias)
st.dataframe(check, hide_index=True, width="stretch")
st.warning(
    "Roster taluks follow Census 2011 boundaries; the scarcity source uses a different taluk list. "
    "Some names look like spelling or renaming differences, but this has not been verified. "
    "Population and scarcity counts are therefore NOT joined or compared by taluk."
)

# ---------------------------------------------------------------
# 4. District PWS / FHTC context
# ---------------------------------------------------------------
st.subheader("4. District PWS / FHTC context")
kal = pws[pws['district_key'] == 'KALABURAGI']
if not kal.empty:
    st.dataframe(kal.drop(columns=['district_key']), width="stretch", hide_index=True)
st.info("PWS/FHTC figures are district-level. They are not joined onto individual villages.")

# ---------------------------------------------------------------
# Data quality report
# ---------------------------------------------------------------
st.subheader("Data quality report")
st.caption("Calculated live from the CSV files. Missing means the source has no value; nothing has been filled in.")


def missing_table(df):
    t = pd.DataFrame({
        "missing_count": df.isna().sum(),
        "missing_pct": (df.isna().mean() * 100).round(1),
    })
    t = t[t["missing_count"] > 0]
    return t.reset_index().rename(columns={"index": "column"})


empty_roster_cols = [c for c in villages.columns if villages[c].isna().all()]

q1, q2, q3, q4 = st.columns(4)
q1.metric("Physical stations", f"{gw['station_id'].nunique():,}")
q2.metric("Missing groundwater readings", f"{gw['groundwater_level_m_bgl'].isna().sum():,}")
q3.metric("Roster columns 100% empty", f"{len(empty_roster_cols)} of {villages.shape[1]}")
q4.metric("Readings date range", f"{gw['record_date'].min().year} to {gw['record_date'].max().year}")

tab1, tab2, tab3 = st.tabs(["Groundwater", "Village roster", "Taluk scarcity"])
with tab1:
    st.dataframe(missing_table(gw), hide_index=True)
    st.caption("RL_MSL is completely empty and is not used anywhere in this app.")
with tab2:
    st.write("Columns with no data at all:")
    st.write(empty_roster_cols)
    st.caption("Village-level supply, frequency, source and shortage fields are all empty in the roster.")
with tab3:
    totals = scarcity.groupby("reporting_year").agg(
        sum_of_taluk_counts=("scarcity_count", "sum"),
        reported_district_total=("district_total_reported", "first"),
    ).reset_index()
    st.dataframe(totals, hide_index=True)
    st.caption("Where these two numbers differ, the source is inconsistent. We keep both and do not correct it.")

# ---------------------------------------------------------------
# 5. Limitations
# ---------------------------------------------------------------
st.subheader("5. Data limitations before any prediction")
st.markdown("""
- No measured village-wise water supply or consumption values are present in the uploaded village roster.
- No complete village-level shortage labels are available.
- Groundwater values belong to monitoring stations, not automatically to every nearby village.
- Census population is from 2011; demand is therefore estimated.
- Taluk names in the roster (Census 2011) and the scarcity source do not match, so they are not joined.
- Groundwater trends rest on only 4 years (2021 to 2024) and several are decided by a single year.
- Tanker capacities, trip logs, source yields and road travel times are not available for real allocation optimization.

**Current honest scope:** data explorer + demand estimation scenarios + groundwater trend inspection + taluk scarcity reporting. Add validated risk scoring and allocation simulation only after documenting assumptions and acquiring missing inputs.
""")
