import pandas as pd
from pathlib import Path

DATA = Path("data/cleaned")
villages = pd.read_csv(DATA / "kalaburagi_village_roster_clean.csv")
scarcity = pd.read_csv(DATA / "kalaburagi_taluk_scarcity_clean.csv")

roster_taluks = set(villages["taluk_key"].dropna().unique())
scarcity_taluks = set(scarcity["taluk_key"].dropna().unique())

print("Roster taluks   :", sorted(roster_taluks))
print("Scarcity taluks :", sorted(scarcity_taluks))
print("\nIn roster only  :", sorted(roster_taluks - scarcity_taluks))
print("In scarcity only:", sorted(scarcity_taluks - roster_taluks))
print("In both         :", sorted(roster_taluks & scarcity_taluks))