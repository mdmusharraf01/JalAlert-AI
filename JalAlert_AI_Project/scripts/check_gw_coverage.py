import pandas as pd
from pathlib import Path

gw = pd.read_csv(Path("data/cleaned/kalaburagi_groundwater_clean.csv"))
gw["record_date"] = pd.to_datetime(gw["record_date"])
gw["station_id"] = (gw["Station"] + " (" + gw["Latitude"].round(4).astype(str)
                    + ", " + gw["Longitude"].round(4).astype(str) + ")")

valid = gw.dropna(subset=["groundwater_level_m_bgl"]).copy()
valid["year"] = valid["record_date"].dt.year
valid["month"] = valid["record_date"].dt.month

print("Valid readings:", len(valid))

print("\n=== Readings per month ===")
print(valid["month"].value_counts().sort_index().to_string())

print("\n=== Readings per year ===")
print(valid["year"].value_counts().sort_index().to_string())

per_station = valid.groupby("station_id").agg(
    n_readings=("groundwater_level_m_bgl", "count"),
    n_years=("year", "nunique"),
    first=("record_date", "min"),
    last=("record_date", "max"),
)
per_station["span_years"] = ((per_station["last"] - per_station["first"]).dt.days / 365).round(1)

print("\n=== Valid readings per station ===")
print(per_station["n_readings"].describe().round(1).to_string())
print(per_station["n_readings"].value_counts().sort_index().to_string())

print("\nStations with at least 8 readings:", (per_station["n_readings"] >= 8).sum())
print("Stations covering at least 3 different years:", (per_station["n_years"] >= 3).sum())
print("Stations with span of at least 3 years:", (per_station["span_years"] >= 3).sum())