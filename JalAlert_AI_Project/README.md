# JalAlert AI — Starter Project

This is a data-exploration MVP built from the four CSV files uploaded in this conversation. It deliberately does **not** claim validated AI shortage prediction.

## Included
- Cleaned Kalaburagi CGWB groundwater readings and station summary.
- Cleaned 918-row village roster (blank supply fields remain blank).
- Cleaned taluk-wise scarcity reports (source inconsistencies preserved).
- Cleaned state PWS/FHTC table parsed from its two-row header.
- Streamlit dashboard for estimated demand scenarios, station-level groundwater readings, taluk scarcity counts and district PWS/FHTC context.
- Data audit report with cleaning rules and limitations.

## Run locally
1. Install Python 3.10 or newer.
2. Open a terminal in this folder.
3. Create/activate a virtual environment (recommended).
4. Run `pip install -r requirements.txt`.
5. Run `streamlit run app.py`.

## Important interpretation rules
- Demand = Census 2011 population × user-selected LPCD. This is an estimate, not measured demand.
- Groundwater is station-level and expressed in metres below ground level (m bgl). Do not assign station values to villages without a defensible spatial method.
- Scarcity records are taluk aggregates; affected village names are not provided.
- PWS/FHTC figures are district-level. Do not distribute these values across villages.
- Missing village supply columns were not filled or fabricated.
- 2026 taluk scarcity counts sum to 286, while one reported district total is 283. This discrepancy is retained and flagged.

## Suggested next development step
Obtain an official village-code crosswalk and village-level source/supply/tanker/shortage records. Then build a documented risk score and test it against actual village-level outcomes before calling it a prediction model.
