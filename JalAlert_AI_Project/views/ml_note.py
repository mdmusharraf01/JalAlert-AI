import streamlit as st

from jalalert.data import LEVEL, load_groundwater, load_scarcity, load_villages
from jalalert.ui import page_header

gw = load_groundwater()
villages = load_villages()
scarcity = load_scarcity()

n_stations = gw["station_id"].nunique()
n_valid = int(gw[LEVEL].notna().sum())
per_station = gw.groupby("station_id")[LEVEL].count()
n_eight_plus = int((per_station >= 8).sum())
n_one = int((per_station == 1).sum())
n_villages = len(villages)
n_scarcity_rows = len(scarcity)
if "village_scarcity_count" in villages.columns:
    n_labelled = int(villages["village_scarcity_count"].notna().sum())
else:
    n_labelled = 0

page_header(
    "Why This App Does Not Predict Shortage",
    "A prediction model needs examples where the answer is already known. "
    "This page shows what examples this project has, and what that allows.",
)

st.markdown("#### What the data contains")
c1, c2, c3, c4 = st.columns(4)
c1.metric("Villages in the roster", f"{n_villages:,}")
c2.metric("Villages with a shortage label", f"{n_labelled:,}")
c3.metric("Taluk-level scarcity records", f"{n_scarcity_rows:,}")
c4.metric("Valid groundwater readings", f"{n_valid:,}")

st.markdown("#### Why a shortage prediction model is not justified")
st.markdown(
    f"""
**1. There is nothing to learn from at village level.** A model that predicts which villages will face
shortage must be shown villages where shortage was recorded and villages where it was not. The roster has
{n_labelled} villages with a shortage label. The scarcity source gives counts for {n_scarcity_rows} taluk and year
combinations, and does not say which villages are affected. Without village labels, any "prediction" would be
a rule we invented, shown as if it were learned.

**2. The groundwater series are short.** The {n_valid:,} valid readings come from {n_stations} stations, over
four years and four rounds a year. Only {n_eight_plus} stations have 8 or more readings, and {n_one} have just one.
Readings in different seasons differ by 1 to 2 m, which is as large as the yearly changes, so the same round
has to be compared across years. That leaves about four values per station and round.

**3. We cannot tell weather from long-term change.** There is no rainfall data in the project yet, so a
rise or fall in depth cannot be separated from a wet or dry year.

**4. Nothing can be checked.** A model is trusted only after it is tested on cases it has not seen.
With so few labelled cases there is nothing to test it against, so any accuracy figure would mean nothing.
"""
)

st.markdown("#### What this app does instead")
st.markdown(
    """
- Shows measured groundwater depth and compares the same month across years.
- Calculates a simple slope per station, flags the ones that change direction when one year is dropped,
  and labels all of them as indicative.
- Shows demand as population multiplied by a litres-per-person value that the user chooses, and says so.
- Lists what is missing, on the Data Availability page, instead of filling it in.

None of this is called AI, and none of it is a shortage score.
"""
)

st.markdown("#### What would have to change")
st.markdown(
    """
- **Village-level shortage records** (which villages, which months), from the district office or a published list.
- **Rainfall by month**, to separate weather from long-term change.
- **Longer groundwater series**, with the same rounds measured every year.
- **A village code match across Census, the Local Government Directory and the water supply data.**

Only after these exist can a model be tried. Even then, the first step would be to compare it against a plain
rule such as last year's value, and to keep it only if it does clearly better on villages it was not trained on.
"""
)

st.page_link("views/availability.py", label="Related: Data Availability")