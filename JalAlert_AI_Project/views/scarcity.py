import streamlit as st

from jalalert.data import load_scarcity, load_villages, scarcity_year_totals, taluk_name_check
from jalalert.ui import bar_chart, page_header

scarcity = load_scarcity()
villages = load_villages()

page_header(
    "Taluk-wise Scarcity",
    "Scarcity counts as reported by the source, by taluk and year. The source gives counts only. "
    "It does not name the affected villages.",
)

# ---- Filter ----
years = sorted(scarcity["reporting_year"].dropna().astype(int).unique().tolist())
year = st.selectbox("Reporting year", years, index=len(years) - 1 if years else 0)
s = scarcity[scarcity["reporting_year"] == year].copy()
taluk_sum, reported_total = scarcity_year_totals(s)

m1, m2, m3 = st.columns(3)
m1.metric("Taluks listed", f"{len(s)}")
m2.metric("Sum of taluk counts", f"{taluk_sum}")
m3.metric("District total as reported", f"{reported_total}" if reported_total is not None else "n/a")

if reported_total is not None and taluk_sum != reported_total:
    st.warning(
        f"Source records show taluk counts summing to {taluk_sum} while the reported district total is "
        f"{reported_total}. Treat this as an unresolved source inconsistency."
    )

tab_counts, tab_names = st.tabs(["Reported scarcity", "Taluk name check"])

with tab_counts:
    if s.empty:
        st.info("No records for this year.")
    else:
        bar_chart(
            s[["taluk_as_reported", "scarcity_count"]],
            "taluk_as_reported",
            "scarcity_count",
            "Scarcity count reported by the source",
        )
        st.dataframe(
            s[["reporting_year", "taluk_as_reported", "scarcity_count", "district_total_reported",
               "district_total_sum_of_taluk_counts", "affected_village_names", "data_notes"]],
            width="stretch",
            hide_index=True,
        )
    st.caption(
        "Taluk-level counts only. The source does not identify the affected villages; "
        "no village has been labelled scarce in this app."
    )

with tab_names:
    st.markdown("#### Taluk name check: roster vs scarcity source")
    st.dataframe(taluk_name_check(villages, scarcity), hide_index=True, width="stretch")
    st.warning(
        "Roster taluks follow Census 2011 boundaries; the scarcity source uses a different taluk list. "
        "Some names look like spelling or renaming differences, but this has not been verified. "
        "Population and scarcity counts are therefore NOT joined or compared by taluk."
    )

st.page_link("views/demand.py", label="Related: Village Water Demand")
st.page_link("views/data_quality.py", label="Related: Data Quality")
