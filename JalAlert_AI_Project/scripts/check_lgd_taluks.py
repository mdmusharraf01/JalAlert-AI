import pandas as pd

# 1. Teen files padho
roster = pd.read_csv("data/cleaned/kalaburagi_village_roster_clean.csv")
scarcity = pd.read_csv("data/cleaned/kalaburagi_taluk_scarcity_clean.csv")
lgd = pd.read_csv("data/raw/kalaburagi_lgd_subdistrict_crosswalk.csv")


# 2. Naam ko ek jaisa banao (capital letters, extra space hatao) taaki sirf spelling ka farak dikhe
def clean_names(series):
    return set(series.astype(str).str.strip().str.upper())


census_names = clean_names(roster["taluk_census_2011"])
scarcity_names = clean_names(scarcity["taluk_as_reported"])
lgd_names = clean_names(lgd["subdistrict"])

# 3. Har list print karo
print("Census 2011 roster:", len(census_names), sorted(census_names))
print("Scarcity source   :", len(scarcity_names), sorted(scarcity_names))
print("LGD file          :", len(lgd_names), sorted(lgd_names))

# 4. Tulna
print()
print("Scarcity aur LGD dono me:", sorted(scarcity_names & lgd_names))
print("Sirf scarcity me        :", sorted(scarcity_names - lgd_names))
print("Sirf LGD me             :", sorted(lgd_names - scarcity_names))
print()
print("Roster aur LGD dono me:", sorted(census_names & lgd_names))
print("Sirf roster me        :", sorted(census_names - lgd_names))
print("Sirf LGD me (roster ke hisaab se):", sorted(lgd_names - census_names))