import streamlit as st

from jalalert.data import load_pws, load_villages, pws_comparison
from jalalert.ui import bar_chart, page_header

pws = load_pws()
villages = load_villages()

page_header(
    "PWS / FHTC Analysis",
    "Piped water supply scheme (PWS) and functional household tap connection (FHTC) figures. "
    "These are district-level numbers from the state file. They are not village-level data.",
)

kal = pws[pws["district_key"] == "KALABURAGI"]

tab_kal, tab_compare = st.tabs(["Kalaburagi", "Compare districts"])

with tab_kal:
    if kal.empty:
        st.error("No Kalaburagi row was found in the PWS / FHTC file.")
    else:
        r = kal.iloc[0]
        m1, m2, m3, m4 = st.columns(4)
        m1.metric("Total villages (state file)", f"{int(r['total_villages']):,}")
        m2.metric("Villages with a PWS", f"{int(r['villages_with_pws']):,}")
        m3.metric("Villages at 100% FHTC", f"{int(r['villages_100pct_fhtc']):,}")
        m4.metric("Villages below 100% FHTC", f"{int(r['villages_below_100pct_fhtc']):,}")

        tap, total = int(r["households_with_tap_connection"]), int(r["total_households"])
        share = f" ({tap / total * 100:.1f}%)" if total else ""
        st.markdown(f"**{tap:,}** of **{total:,}** households have a tap connection{share}.")

        st.dataframe(kal.drop(columns=["district_key"]), width="stretch", hide_index=True)
        st.info("PWS/FHTC figures are district-level. They are not joined onto individual villages.")
        st.caption(
            f"The village roster has {len(villages):,} villages while this file counts "
            f"{int(r['total_villages']):,}. The two counts are not reconciled and no village-code "
            "crosswalk is available."
        )

with tab_compare:
    comparison = pws_comparison(pws)
    options = {
        "Households with a tap connection (%)": "households_with_tap_pct",
        "Villages at 100% FHTC (%)": "villages_100pct_fhtc_pct",
    }
    label = st.selectbox("Compare districts by", list(options.keys()))
    column = options[label]
    plot = comparison.dropna(subset=[column])[["district", column, "highlight"]].sort_values(
        column, ascending=False
    ).reset_index(drop=True)

    bar_chart(plot, "district", column, label, tooltip=["district", column], highlight="highlight")

    kal_rows = plot.index[plot["highlight"] == "Kalaburagi"]
    if len(kal_rows):
        st.markdown(f"Kalaburagi is position **{int(kal_rows[0]) + 1} of {len(plot)}** on this measure.")
    st.caption(
        "Each percentage is calculated from two columns of the source file: "
        "households_with_tap_connection / total_households, and villages_100pct_fhtc / total_villages. "
        "District-level only. It says nothing about which villages are short of water."
    )

st.page_link("views/data_quality.py", label="Related: Data Quality")
