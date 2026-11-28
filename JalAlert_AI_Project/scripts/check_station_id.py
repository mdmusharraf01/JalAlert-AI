import pandas as pd
from pathlib import Path

gw = pd.read_csv(Path("data/cleaned/kalaburagi_groundwater_clean.csv"))

# Ek station ki pehchaan: naam + coordinates
gw["station_id"] = (
    gw["Station"] + " (" + gw["Latitude"].round(4).astype(str)
    + ", " + gw["Longitude"].round(4).astype(str) + ")"
)

print("Unique station_key:", gw["station_key"].nunique())
print("Unique station_id :", gw["station_id"].nunique())

# Kya koi naam ek se zyada coordinates par hai?
per_name = gw.groupby("Station")["station_id"].nunique()
print("\nNames with more than one location:")
print(per_name[per_name > 1].to_string())

# Kya same coordinates par alag naam hain?
per_coord = gw.groupby(["Latitude", "Longitude"])["Station"].nunique()
print("\nCoordinates shared by more than one name:", (per_coord > 1).sum())