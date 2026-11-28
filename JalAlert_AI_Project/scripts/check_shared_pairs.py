import pandas as pd

gw = pd.read_csv("data/cleaned/kalaburagi_groundwater_clean.csv")
gw["record_date"] = pd.to_datetime(gw["record_date"])

pairs = [("Wadger", "Wadgera"), ("Martur", "Narnal"), ("Belamagi", "Darga Sirur")]

for a, b in pairs:
    x = gw[gw["Station"] == a][["record_date", "groundwater_level_m_bgl"]]
    x = x.rename(columns={"groundwater_level_m_bgl": a})
    y = gw[gw["Station"] == b][["record_date", "groundwater_level_m_bgl"]]
    y = y.rename(columns={"groundwater_level_m_bgl": b})
    m = x.merge(y, on="record_date", how="outer").sort_values("record_date")
    print(a, "vs", b)
    print(m.to_string(index=False))
    print()