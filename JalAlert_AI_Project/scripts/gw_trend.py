import numpy as np
import pandas as pd
from pathlib import Path

gw = pd.read_csv(Path("data/cleaned/kalaburagi_groundwater_clean.csv"))
gw["record_date"] = pd.to_datetime(gw["record_date"])
gw["station_id"] = (gw["Station"] + " (" + gw["Latitude"].round(4).astype(str)
                    + ", " + gw["Longitude"].round(4).astype(str) + ")")

valid = gw.dropna(subset=["groundwater_level_m_bgl"]).copy()
valid["year"] = valid["record_date"].dt.year
valid["month"] = valid["record_date"].dt.month

# Sirf wahi stations jinki 8+ valid readings hain
counts = valid.groupby("station_id")["groundwater_level_m_bgl"].count()
eligible = counts[counts >= 8].index
print("Eligible stations (8+ readings):", len(eligible))
valid = valid[valid["station_id"].isin(eligible)]

# Ek station + mahina + saal ki ek hi value (agar do hon to average)
by = (valid.groupby(["station_id", "month", "year"])["groundwater_level_m_bgl"]
      .mean().reset_index())

rows = []
for (sid, month), g in by.groupby(["station_id", "month"]):
    if g["year"].nunique() >= 3:
        slope = np.polyfit(g["year"], g["groundwater_level_m_bgl"], 1)[0]
        rows.append({"station_id": sid, "month": month,
                     "n_years": g["year"].nunique(),
                     "slope_m_per_year": round(slope, 2)})

trend = pd.DataFrame(rows)
trend.to_csv("gw_trend_by_season.csv", index=False)

print("\nStation-season trends computed:", len(trend))
summary = trend.groupby("month")["slope_m_per_year"].agg(
    stations="count",
    deeper=lambda s: (s > 0).sum(),
    shallower=lambda s: (s < 0).sum(),
    median_slope="median",
)
print("\n=== Summary by month (slope > 0 means water table going deeper) ===")
print(summary.to_string())

print("\nEligible stations with no month having 3+ years:",
      len(set(eligible) - set(trend["station_id"])))