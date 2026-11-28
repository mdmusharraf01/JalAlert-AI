"""Data loading and calculations for JalAlert AI.

The formulas in this file are the same ones that lived in the old single-page
app.py. They were only moved here so that every page can reuse them. Nothing
is filled in, estimated or invented: where the source has no value, the value
stays missing.
"""
from pathlib import Path

import numpy as np
import pandas as pd
import streamlit as st

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data" / "cleaned"

LEVEL = "groundwater_level_m_bgl"
MONTH_NAMES = {1: "Jan", 5: "May", 8: "Aug", 11: "Nov"}
NOT_CHECKABLE = "n/a (3 yrs)"

# Unverified guesses about renamed or respelled taluks. Display only, never used to join data.
POSSIBLE_ALIASES = {
    "GULBARGA": "KALABURAGI", "KALABURAGI": "GULBARGA",
    "CHITAPUR": "CHITTAPUR", "CHITTAPUR": "CHITAPUR",
}


# ---------------------------------------------------------------
# Loading
# ---------------------------------------------------------------
@st.cache_data
def load_csv(name):
    return pd.read_csv(DATA_DIR / name)


@st.cache_data
def load_groundwater():
    """Readings with a real date column and a unique station_id.

    Two different stations are both named "Mallabad", so the name alone is not a
    unique ID. station_id = name + rounded coordinates.
    """
    gw = load_csv("kalaburagi_groundwater_clean.csv")
    gw["record_date"] = pd.to_datetime(gw["record_date"])
    gw["station_id"] = (
        gw["Station"] + " (" + gw["Latitude"].round(4).astype(str)
        + ", " + gw["Longitude"].round(4).astype(str) + ")"
    )
    return gw


def load_villages():
    return load_csv("kalaburagi_village_roster_clean.csv")


def load_scarcity():
    return load_csv("kalaburagi_taluk_scarcity_clean.csv")


def load_pws():
    return load_csv("state_pws_fhtc_clean.csv")


# ---------------------------------------------------------------
# Village water demand (scenario estimate)
# ---------------------------------------------------------------
def demand_table(villages, lpcd):
    demand = villages[['district', 'taluk_census_2011', 'village_name',
                       'census_village_code', 'population_census_2011']].copy()
    demand['estimated_demand_litres_per_day'] = demand['population_census_2011'] * lpcd
    demand['estimated_demand_kl_per_day'] = demand['estimated_demand_litres_per_day'] / 1000
    return demand


def taluk_population_summary(villages, lpcd):
    summary = (
        villages.groupby("taluk_census_2011")
        .agg(
            villages=("census_village_code", "count"),
            households=("total_households_census_2011", "sum"),
            population=("population_census_2011", "sum"),
        )
        .reset_index()
        .sort_values("population", ascending=False)
    )
    summary["estimated_demand_kl_per_day"] = (summary["population"] * lpcd / 1000).round(1)
    return summary


# ---------------------------------------------------------------
# Groundwater trends
# ---------------------------------------------------------------
def direction_check(xs, ys, full_slope):
    """Does the trend direction (deeper / shallower) survive dropping any ONE year?
    Needs 4 yearly values. With only 3, dropping one leaves 2 points, which proves nothing."""
    if len(xs) < 4:
        return NOT_CHECKABLE
    for k in range(len(xs)):
        s2 = np.polyfit(xs[:k] + xs[k + 1:], ys[:k] + ys[k + 1:], 1)[0]
        if (s2 > 0) != (full_slope > 0):
            return "no"
    return "yes"


@st.cache_data
def compute_trends(df):
    v = df.dropna(subset=[LEVEL]).copy()
    v['year'] = v['record_date'].dt.year
    v['month'] = v['record_date'].dt.month
    counts = v.groupby('station_id')[LEVEL].count()
    v = v[v['station_id'].isin(counts[counts >= 8].index)]
    by = v.groupby(['station_id', 'month', 'year'])[LEVEL].mean().reset_index()
    rows = []
    for (sid, month), grp in by.groupby(['station_id', 'month']):
        if grp['year'].nunique() >= 3:
            xs = grp['year'].tolist()
            ys = grp[LEVEL].tolist()
            slope = np.polyfit(xs, ys, 1)[0]
            rows.append({'station_id': sid, 'month': month,
                         'years_used': grp['year'].nunique(),
                         'slope_m_per_year': round(slope, 2),
                         'direction_stable': direction_check(xs, ys, slope)})
    return pd.DataFrame(rows, columns=['station_id', 'month', 'years_used',
                                       'slope_m_per_year', 'direction_stable'])


def trend_summary(trends):
    summary = trends.groupby('month')['slope_m_per_year'].agg(
        stations='count',
        deeper=lambda s: int((s > 0).sum()),
        shallower=lambda s: int((s < 0).sum()),
        median_slope='median',
    ).reset_index()
    summary['month'] = summary['month'].map(MONTH_NAMES)
    return summary


def four_year_counts(trends):
    """(station-months with 4 years of data, how many of them change direction if one year is dropped)"""
    four = trends[trends['direction_stable'] != NOT_CHECKABLE]
    return len(four), int((four['direction_stable'] == 'no').sum())


@st.cache_data
def season_pair_summary(df):
    """Same station, same year: how much does depth change from one round to the next?"""
    pairs = [(1, 8), (1, 11), (8, 11)]
    order = [f"{MONTH_NAMES[a]} to {MONTH_NAMES[b]}" for a, b in pairs]
    v = df.dropna(subset=[LEVEL]).copy()
    v['year'] = v['record_date'].dt.year
    v['month'] = v['record_date'].dt.month
    by = v.groupby(['station_id', 'year', 'month'])[LEVEL].mean().reset_index()
    wide = by.pivot_table(index=['station_id', 'year'], columns='month', values=LEVEL)
    parts = []
    for a, b in pairs:
        both = wide[[a, b]].dropna()
        d = (both[b] - both[a]).rename('change').reset_index()
        d['pair'] = f"{MONTH_NAMES[a]} to {MONTH_NAMES[b]}"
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


def latest_readings(gw):
    latest = (
        gw.dropna(subset=[LEVEL])
        .sort_values('record_date')
        .groupby('station_id')
        .tail(1)[['station_id', 'record_date', LEVEL]]
        .rename(columns={'record_date': 'latest_date', LEVEL: 'latest_depth_m_bgl'})
    )
    latest['latest_month'] = latest['latest_date'].dt.month.map(MONTH_NAMES)
    return latest


def rank_table(trends, gw, month_label):
    """Trend rows for one month, sorted by slope (a sort order, not a risk score)."""
    month_number = {name: num for num, name in MONTH_NAMES.items()}[month_label]
    rank = trends[trends['month'] == month_number].copy()
    rank = rank.merge(latest_readings(gw), on='station_id', how='left')
    rank['latest_date'] = rank['latest_date'].dt.date
    return rank.sort_values('slope_m_per_year', ascending=False)


# ---------------------------------------------------------------
# Station identity and reading rounds (data quality)
# ---------------------------------------------------------------
def stations_sharing_name(gw):
    loc = gw.drop_duplicates('station_id')[['Station', 'station_id', 'Village', 'Latitude', 'Longitude']]
    n = loc.groupby('Station')['station_id'].transform('nunique')
    return loc[n > 1].sort_values(['Station', 'Latitude'])


def stations_sharing_coordinates(gw):
    loc = gw.drop_duplicates('station_id')[['Station', 'Village', 'Latitude', 'Longitude']]
    n = loc.groupby(['Latitude', 'Longitude'])['Station'].transform('nunique')
    return loc[n > 1].sort_values(['Latitude', 'Longitude'])


def reading_rounds(gw):
    v = gw.dropna(subset=[LEVEL]).copy()
    v['year'] = v['record_date'].dt.year
    v['round'] = v['record_date'].dt.month.map(MONTH_NAMES)
    table = pd.crosstab(v['round'], v['year'])
    return table.reindex([m for m in MONTH_NAMES.values() if m in table.index])


def missing_table(df):
    t = pd.DataFrame({
        "missing_count": df.isna().sum(),
        "missing_pct": (df.isna().mean() * 100).round(1),
    })
    t = t[t["missing_count"] > 0]
    return t.reset_index().rename(columns={"index": "column"})


def empty_columns(df):
    return [c for c in df.columns if df[c].isna().all()]


# ---------------------------------------------------------------
# Taluk scarcity
# ---------------------------------------------------------------
def scarcity_year_totals(year_rows):
    """(sum of taluk counts, reported district total or None) for one reporting year."""
    total = int(year_rows['scarcity_count'].sum())
    reported = int(year_rows['district_total_reported'].iloc[0]) if not year_rows.empty else None
    return total, reported


def taluk_name_check(villages, scarcity):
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
    check["possible_same_place_unverified"] = check["taluk_key"].map(POSSIBLE_ALIASES)
    return check


# ---------------------------------------------------------------
# PWS / FHTC
# ---------------------------------------------------------------
def pws_comparison(pws):
    """District comparison. Both percentages are plain ratios of two source columns."""
    d = pws.copy()
    d['households_with_tap_pct'] = (
        d['households_with_tap_connection'] / d['total_households'].where(d['total_households'] > 0) * 100
    ).round(1)
    d['villages_100pct_fhtc_pct'] = (
        d['villages_100pct_fhtc'] / d['total_villages'].where(d['total_villages'] > 0) * 100
    ).round(1)
    d['highlight'] = np.where(d['district_key'] == 'KALABURAGI', 'Kalaburagi', 'Other districts')
    return d
