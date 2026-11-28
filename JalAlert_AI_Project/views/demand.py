import streamlit as st

from jalalert.data import demand_table, load_villages, taluk_population_summary
from jalalert.ui import bar_chart, page_header

villages = load_villages()

page_header(
    "Village Water Demand",
    "A scenario estimate of daily water demand: Census 2011 population multiplied by a per-capita norm you choose.",
)
st.warning(
    "This is a scenario estimate based on 2011 population. It is NOT actual consumption, available supply, "
    "or water deficit."
)

# ---- Filters ----
f1, f2, f3 = st.columns([1, 1, 2])
lpcd = f1.number_input(
    "Per-capita daily water norm (L/person/day)",
    min_value=1, max_value=200, value=55, step=1,
    help="Editable planning assumption. This is not a measured village supply value.",
)
taluk_options = ["All"] + sorted(villages["taluk_census_2011"].dropna().unique().tolist())
sel_taluk = f2.selectbox("Taluk (Census 2011 name)", taluk_options)
query = f3.text_input("Search village name", placeholder="Type part of a village name")

demand = demand_table(villages, lpcd)
view = demand if sel_taluk == "All" else demand[demand["taluk_census_2011"] == sel_taluk]
if query.strip():
    view = view[view["village_name"].str.contains(query.strip(), case=False, na=False, regex=False)]

# ---- Summary for the current selection ----
m1, m2, m3 = st.columns(3)
m1.metric("Villages shown", f"{len(view):,}")
m2.metric("Census 2011 population", f"{int(view['population_census_2011'].sum()):,}")
m3.metric("Estimated demand (kL/day)", f"{view['estimated_demand_kl_per_day'].sum():,.0f}")

tab_villages, tab_taluks = st.tabs(["Village table", "Taluk summary"])

with tab_villages:
    if view.empty:
        st.info("No villages match these filters.")
    else:
        st.dataframe(
            view.sort_values("estimated_demand_litres_per_day", ascending=False),
            width="stretch",
            hide_index=True,
        )
        st.download_button(
            "Download demand estimate CSV",
            view.to_csv(index=False).encode("utf-8"),
            "jalalert_demand_estimates.csv",
            "text/csv",
        )

with tab_taluks:
    taluk_summary = taluk_population_summary(villages, lpcd)
    st.dataframe(taluk_summary, hide_index=True, width="stretch")
    bar_chart(
        taluk_summary[["taluk_census_2011", "population"]],
        "taluk_census_2011",
        "population",
        "Census 2011 population",
    )
    st.caption(
        f"Total villages in roster: {taluk_summary['villages'].sum():,}. "
        "Population and households are Census 2011 figures. Demand is an estimate, not actual supply or "
        "consumption. The taluk summary always covers all taluks, whatever filter is set above."
    )

st.caption("The village roster has no measured supply data, so no deficit can be calculated.")
st.page_link("views/scarcity.py", label="Related: Taluk-wise Scarcity")
