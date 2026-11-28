"""JalAlert AI entry point.

Run with:  python -m streamlit run app.py

This file only sets up the page, the theme and the navigation. Every page lives in
the views/ folder and all shared logic lives in the jalalert/ package.
"""
import streamlit as st

from jalalert.ui import apply_theme, sidebar_footer, theme_selector

st.set_page_config(
    page_title="JalAlert AI | Water Stress Data Explorer",
    layout="wide",
    initial_sidebar_state="expanded",
)
theme_selector()
apply_theme()

overview = st.Page("views/overview.py", title="Overview", url_path="overview", default=True)
groundwater = st.Page("views/groundwater.py", title="Groundwater Monitoring", url_path="groundwater")
rankings = st.Page("views/rankings.py", title="Station Rankings", url_path="rankings")
demand = st.Page("views/demand.py", title="Village Water Demand", url_path="demand")
scarcity = st.Page("views/scarcity.py", title="Taluk-wise Scarcity", url_path="scarcity")
pws = st.Page("views/pws.py", title="PWS / FHTC Analysis", url_path="pws")
quality = st.Page("views/data_quality.py", title="Data Quality", url_path="data-quality")
about = st.Page("views/about.py", title="About & Data Limitations", url_path="about")
availability = st.Page("views/availability.py", title="Data Availability", url_path="data-availability")
ml_note = st.Page("views/ml_note.py", title="Why No Prediction Model", url_path="why-no-prediction")
navigation = st.navigation({
        "Project": [overview, availability],
    "Groundwater": [groundwater, rankings],
    "Water supply and demand": [demand, scarcity, pws],
        "Reference": [quality, about, ml_note],
})
sidebar_footer()
navigation.run()