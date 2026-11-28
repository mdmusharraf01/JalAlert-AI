import sys
import numpy as np
import pandas as pd
from pathlib import Path

D = Path("data/cleaned")
LV = "groundwater_level_m_bgl"
tally = {"PASS": 0, "FAIL": 0}


def check(label, ok, detail=""):
    s = "PASS" if ok else "FAIL"
    tally[s] += 1
    print(f"[{s}] {label} {detail}")


def info(label, detail=""):
    print(f"[MANUAL] {label} {detail}")


def slope(xs, ys):
    mx = sum(xs) / len(xs)
    my = sum(ys) / len(ys)
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    den = sum((x - mx) ** 2 for x in xs)
    return num / den


gw = pd.read_csv(D / "kalaburagi_groundwater_clean.csv")
vil = pd.read_csv(D / "kalaburagi_village_roster_clean.csv")
sc = pd.read_csv(D / "kalaburagi_taluk_scarcity_clean.csv")
pws = pd.read_csv(D / "state_pws_fhtc_clean.csv")

# ---------------- A. loading and integrity ----------------
print("\n== A. Data loading and integrity ==")
need = {
    "groundwater": (gw, ["Station", "Village", "Latitude", "Longitude", "record_date", LV, "RL_MSL"]),
    "roster": (vil, ["district", "taluk_census_2011", "village_name", "census_village_code",
                     "population_census_2011", "total_households_census_2011", "taluk_key"]),
    "scarcity": (sc, ["reporting_year", "taluk_as_reported", "scarcity_count", "district_total_reported",
                      "affected_village_names", "taluk_key"]),
    "pws": (pws, ["district_key"]),
}
bad = False
for name, (df, cols) in need.items():
    miss = [c for c in cols if c not in df.columns]
    check(f"{name}: columns the app uses exist", not miss, str(miss))
    bad = bad or bool(miss)
if bad:
    sys.exit("Fix missing columns first.")

gw["record_date"] = pd.to_datetime(gw["record_date"], errors="coerce")
check("dates: no unreadable dates", gw["record_date"].isna().sum() == 0, f"bad={gw['record_date'].isna().sum()}")
for df, col in [(gw, "Latitude"), (gw, "Longitude"), (gw, LV), (vil, "population_census_2011"),
                (vil, "total_households_census_2011"), (sc, "scarcity_count")]:
    check(f"numeric dtype: {col}", pd.api.types.is_numeric_dtype(df[col]))
check("groundwater depth never negative", (gw[LV].dropna() >= 0).all(), f"min={gw[LV].min()}")

gw["station_id"] = (gw["Station"] + " (" + gw["Latitude"].round(4).astype(str)
                    + ", " + gw["Longitude"].round(4).astype(str) + ")")
check("station_id: no NaN", gw["station_id"].notna().all())
check("station_id: 117 physical stations", gw["station_id"].nunique() == 117, f"found={gw['station_id'].nunique()}")
check("one lat/long pair per station_id", gw.groupby("station_id")[["Latitude", "Longitude"]].nunique().max().max() == 1)
check("no duplicate station_id + date rows", gw.duplicated(["station_id", "record_date"]).sum() == 0,
      f"dups={gw.duplicated(['station_id', 'record_date']).sum()}")
v = gw.dropna(subset=[LV]).copy()
v["year"] = v["record_date"].dt.year
v["month"] = v["record_date"].dt.month
multi = v.groupby(["station_id", "month", "year"]).size()
check("max 1 valid reading per station/month/year (so mean() hides nothing)", (multi > 1).sum() == 0,
      f"cases={(multi > 1).sum()}")
check("only months 1,5,8,11 exist", set(v["month"].unique()) <= {1, 5, 8, 11}, str(sorted(v["month"].unique())))
check("gw rows 1209, valid 1195, missing 14", (len(gw), len(v), gw[LV].isna().sum()) == (1209, 1195, 14),
      f"found={(len(gw), len(v), int(gw[LV].isna().sum()))}")

# ---------------- B. demand ----------------
print("\n== B. Village water demand ==")
pop = vil["population_census_2011"]
info("villages with missing population", f"{int(pop.isna().sum())} of {len(vil)} (app sums skip them silently)")
check("no negative population", (pop.dropna() >= 0).all())
for lp in (40, 55, 70):
    manual = sum(p * lp for p in pop.dropna())
    check(f"total demand at {lp} LPCD: loop vs pandas", np.isclose(manual, (pop * lp).sum()), f"{manual:,.0f} L/day")
check("taluk population sums = total", np.isclose(vil.groupby("taluk_census_2011")["population_census_2011"].sum().sum(), pop.sum()))
check("census_village_code unique", vil["census_village_code"].is_unique)
check("roster has 918 villages", len(vil) == 918, f"found={len(vil)}")
check("every village has a taluk", vil["taluk_census_2011"].notna().all())

# ---------------- C/D/E/F. trends ----------------
print("\n== C/D/E/F. Trends (manual least-squares vs app method) ==")
cnt = v.groupby("station_id").size()
rows = []
for sid in cnt[cnt >= 8].index:
    s = v[v["station_id"] == sid]
    for m in (1, 5, 8, 11):
        yearly = {}
        for y, val in zip(s[s["month"] == m]["year"], s[s["month"] == m][LV]):
            yearly.setdefault(int(y), []).append(val)
        if len(yearly) >= 3:
            xs = sorted(yearly)
            ys = [sum(yearly[y]) / len(yearly[y]) for y in xs]
            rows.append({"station_id": sid, "month": m, "years": len(xs), "slope": slope(xs, ys), "xs": xs, "ys": ys})
man = pd.DataFrame(rows)

by = v[v["station_id"].isin(cnt[cnt >= 8].index)].groupby(["station_id", "month", "year"])[LV].mean().reset_index()
app_rows = []
for (sid, m), grp in by.groupby(["station_id", "month"]):
    if grp["year"].nunique() >= 3:
        app_rows.append({"station_id": sid, "month": m, "years_used": grp["year"].nunique(),
                         "app_slope": round(np.polyfit(grp["year"], grp[LV], 1)[0], 2)})
app = pd.DataFrame(app_rows)
j = man.merge(app, on=["station_id", "month"], how="outer", indicator=True)
check("same station/month rows in both methods", (j["_merge"] == "both").all(), f"rows={len(j)}")
both = j[j["_merge"] == "both"]
check("years_used = real number of yearly values", (both["years"] == both["years_used"]).all())
check("slope: manual formula vs polyfit (max diff <= 0.0051)", (both["slope"] - both["app_slope"]).abs().max() <= 0.0051,
      f"maxdiff={(both['slope'] - both['app_slope']).abs().max():.4f}")
check("May has no trend rows (only 2 years)", 5 not in set(man["month"]))

a1 = man[(man["station_id"].str.startswith("Afzalpur1 (")) & (man["month"] == 1)]
if len(a1):
    r = a1.iloc[0]
    check("Afzalpur1 Jan: 4 years, slope 2.465", r["years"] == 4 and abs(r["slope"] - 2.465) < 0.01,
          f"years={r['years']} slope={r['slope']:.3f} ys={r['ys']}")
else:
    info("Afzalpur1 not found in trend rows")

expected = {1: (88, 83, 5, 0.80), 8: (84, 74, 10, 0.58), 11: (83, 80, 3, 1.25)}
print("\nDistrict-wide summary (compare with the browser table):")
for m, (n, d, sh, med) in expected.items():
    s = man[man["month"] == m]["slope"]
    got = (len(s), int((s > 0).sum()), int((s < 0).sum()), round(float(s.median()), 2))
    check(f"month {m}: stations/deeper/shallower/median match earlier verified", got[:3] == (n, d, sh) and abs(got[3] - med) <= 0.01, f"got={got}")
    info(f"month {m}: slopes exactly 0", int((s == 0).sum()))

print("\nOutlier sensitivity (drop one year at a time, 4-year months only):")
frag = []
for _, r in man[man["years"] == 4].iterrows():
    for k in range(4):
        xs = [x for i, x in enumerate(r["xs"]) if i != k]
        ys = [y for i, y in enumerate(r["ys"]) if i != k]
        s3 = slope(xs, ys)
        frag.append({"station_id": r["station_id"], "month": r["month"], "full": round(r["slope"], 2),
                     "without_year": r["xs"][k], "slope_without": round(s3, 2),
                     "sign_flip": (s3 > 0) != (r["slope"] > 0)})
fr = pd.DataFrame(frag)
if len(fr):
    flipped = fr[fr["sign_flip"]].drop_duplicates(["station_id", "month"])
    info("station/months whose trend SIGN flips if one year is dropped", f"{len(flipped)} of {len(man[man['years'] == 4])}")
    fr["change"] = (fr["full"] - fr["slope_without"]).abs()
    print(fr.sort_values("change", ascending=False).head(5).to_string(index=False))

print("\nThree stations to cross-check in the browser (Jan ranking: top, middle, bottom):")
jan = man[man["month"] == 1].sort_values("slope", ascending=False).reset_index(drop=True)
last = v.sort_values("record_date").groupby("station_id").tail(1).set_index("station_id")
for i in (0, len(jan) // 2, len(jan) - 1):
    r = jan.iloc[i]
    lr = last.loc[r["station_id"]]
    print(f"rank {i + 1}: {r['station_id']} | years {r['xs']} | values {[round(y, 2) for y in r['ys']]} | "
          f"slope {r['slope']:.2f} | latest {lr['record_date'].date()} {lr[LV]}")

# ---------------- G. scarcity ----------------
print("\n== G. Taluk scarcity ==")
exp_sc = {2025: (253, 253), 2026: (286, 283)}
for y, grp in sc.groupby("reporting_year"):
    tot = grp["district_total_reported"].dropna().unique()
    check(f"{int(y)}: one reported district total", len(tot) == 1, str(tot))
    ssum = int(grp["scarcity_count"].sum())
    info(f"{int(y)}: sum of taluks vs reported", f"{ssum} vs {tot}")
    if int(y) in exp_sc and len(tot) == 1:
        check(f"{int(y)}: source values preserved", (ssum, int(tot[0])) == exp_sc[int(y)], f"{(ssum, int(tot[0]))}")
check("affected_village_names fully empty (nothing fabricated)", sc["affected_village_names"].isna().all())

# ---------------- H. taluk names ----------------
print("\n== H. Taluk names ==")
rk, sk = set(vil["taluk_key"].dropna()), set(sc["taluk_key"].dropna())
check("taluk_key has no blanks", vil["taluk_key"].notna().all() and sc["taluk_key"].notna().all())
check("exact name matches = 5", len(rk & sk) == 5, str(sorted(rk & sk)))
info("roster only", sorted(rk - sk))
info("scarcity only", sorted(sk - rk))
mis = (vil["taluk_key"] != vil["taluk_census_2011"].str.upper().str.strip()).sum()
info("roster rows where taluk_key differs from upper(strip(name))", int(mis))

# ---------------- I. PWS ----------------
print("\n== I. PWS/FHTC ==")
keys = sorted(k for k in pws["district_key"].dropna().unique() if "KAL" in k or "GULB" in k)
info("district keys that look like Kalaburagi", keys)
kal = pws[pws["district_key"] == "KALABURAGI"]
loop = [i for i, k in zip(pws.index, pws["district_key"]) if k == "KALABURAGI"]
check("KALABURAGI filter: pandas vs loop", list(kal.index) == loop, f"rows={len(kal)}")
print(kal.drop(columns=["district_key"]).T.to_string())

# ---------------- J. data quality ----------------
print("\n== J. Data quality ==")
empty = [c for c in vil.columns if vil[c].notna().sum() == 0]
check("empty roster columns: 14 of 29", (len(empty), vil.shape[1]) == (14, 29), f"found={(len(empty), vil.shape[1])}")
check("RL_MSL completely empty", gw["RL_MSL"].notna().sum() == 0)
for c in gw.columns:
    n = sum(1 for x in gw[c] if pd.isna(x))
    if n:
        check(f"gw missing count {c}", n == int(gw[c].isna().sum()), f"{n} ({n / len(gw) * 100:.1f}%)")

print(f"\nTOTAL: {tally['PASS']} PASS, {tally['FAIL']} FAIL")