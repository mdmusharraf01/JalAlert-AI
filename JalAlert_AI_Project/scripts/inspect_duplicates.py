import pandas as pd
from pathlib import Path

DATA = Path("data/cleaned")
gw = pd.read_csv(DATA / "kalaburagi_groundwater_clean.csv")
stations = pd.read_csv(DATA / "kalaburagi_groundwater_station_summary.csv")

print("=== Duplicate station_key in summary ===")
dup_keys = stations[stations["station_key"].duplicated(keep=False)]
print(dup_keys.to_string())

print("\n=== Duplicate station+date rows in readings ===")
dup_rows = gw[gw.duplicated(subset=["station_key", "record_date"], keep=False)]
cols = ["SlNo", "Station", "Village", "record_date",
        "groundwater_level_m_bgl", "Latitude", "Longitude"]
print(dup_rows.sort_values(["station_key", "record_date"])[cols].to_string())

print("\n=== Stations with missing Village in readings ===")
missing_vil = gw[gw["Village"].isna()]
print(missing_vil[["Station", "Block", "Latitude", "Longitude"]]
      .drop_duplicates().to_string())