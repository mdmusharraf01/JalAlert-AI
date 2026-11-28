import numpy as np
import pandas as pd

gw = pd.read_csv("data/cleaned/kalaburagi_groundwater_clean.csv")

stn = (
    gw.drop_duplicates(["Station", "Latitude", "Longitude"])
    [["Station", "Village", "Latitude", "Longitude"]]
    .dropna(subset=["Latitude", "Longitude"])
    .copy()
)

mlat = stn["Latitude"].median()
mlon = stn["Longitude"].median()

dlat = (stn["Latitude"] - mlat) * 111
dlon = (stn["Longitude"] - mlon) * 111 * np.cos(np.radians(mlat))
stn["km_from_center"] = np.sqrt(dlat**2 + dlon**2).round(1)

print("Stations:", len(stn))
print("Median center:", round(mlat, 3), round(mlon, 3))
print()
print(stn.sort_values("km_from_center", ascending=False).head(8).to_string(index=False))