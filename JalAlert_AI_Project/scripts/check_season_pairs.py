import pandas as pd
from pathlib import Path

gw = pd.read_csv(Path("data/cleaned/kalaburagi_groundwater_clean.csv"))
gw["record_date"] = pd.to_datetime(gw["record_date"])
gw["station_id"] = (gw["Station"] + " (" + gw["Latitude"].round(4).astype(str)
                    + ", " + gw["Longitude"].round(4).astype(str) + ")")

v = gw.dropna(subset=["groundwater_level_m_bgl"]).copy()
v["year"] = v["record_date"].dt.year
v["month"] = v["record_date"].dt.month

# Ek station + saal + mahine ki ek value
by = (v.groupby(["station_id", "year", "month"])["groundwater_level_m_bgl"]
      .mean().reset_index())
wide = by.pivot_table(index=["station_id", "year"], columns="month",
                      values="groundwater_level_m_bgl")

pairs = [(1, 8), (1, 11), (8, 11)]
for a, b in pairs:
    both = wide[[a, b]].dropna()
    diff = both[b] - both[a]
    print(f"\nMonth {a} -> month {b} (same year, same station)")
    print("  station-years with both readings:", len(both))
    print("  stations covered:", both.index.get_level_values("station_id").nunique())
    print("  depth got larger (+):", int((diff > 0).sum()),
          "| got smaller (-):", int((diff < 0).sum()),
          "| median change (m):", round(diff.median(), 2))
    print("  per year (count, median change):")
    print(diff.groupby(level="year").agg(["count", "median"]).round(2).to_string())