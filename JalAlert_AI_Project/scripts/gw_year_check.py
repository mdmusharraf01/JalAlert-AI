import pandas as pd
from pathlib import Path

gw = pd.read_csv(Path("data/cleaned/kalaburagi_groundwater_clean.csv"))
gw["record_date"] = pd.to_datetime(gw["record_date"])

valid = gw.dropna(subset=["groundwater_level_m_bgl"]).copy()
valid["year"] = valid["record_date"].dt.year
valid["month"] = valid["record_date"].dt.month

print("=== Number of readings: month x year ===")
print(pd.crosstab(valid["month"], valid["year"]).to_string())

print("\n=== Median depth in m bgl: month x year ===")
print(
    valid.pivot_table(
        index="month", columns="year",
        values="groundwater_level_m_bgl", aggfunc="median",
    ).round(2).to_string()
)

print("\n=== Distinct reading dates ===")
print(sorted(valid["record_date"].dt.strftime("%Y-%m-%d").unique()))