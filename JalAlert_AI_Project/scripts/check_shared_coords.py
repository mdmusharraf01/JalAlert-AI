import pandas as pd
from pathlib import Path

gw = pd.read_csv(Path("data/cleaned/kalaburagi_groundwater_clean.csv"))

# Kaun se coordinates par 1 se zyada station naam hain
names_per_coord = gw.groupby(["Latitude", "Longitude"])["Station"].nunique()
shared = names_per_coord[names_per_coord > 1].reset_index()[["Latitude", "Longitude"]]

# Un coordinates ki saari rows wapas nikalo
rows = gw.merge(shared, on=["Latitude", "Longitude"])
cols = ["Station", "Village", "Latitude", "Longitude"]
print(rows[cols].drop_duplicates().sort_values(["Latitude", "Longitude"]).to_string())