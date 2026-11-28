"""Shared look and feel for every JalAlert AI page.

Three themes: Light (default), Dark, Multi-colour. All colours live in PALETTES,
so the CSS and the charts always read from one place.
"""
import altair as alt
import streamlit as st

PALETTES = {
    "Light": {
        "bg": "#F6F3EC", "bg2": "#ECE7DB", "card": "#FBF9F4", "border": "#DDD6C6",
        "text": "#1E2B2F", "soft": "#4A5A5F", "primary": "#1F5F6B",
        "accent": "#B5532A", "muted": "#B9B2A1", "extras": [], "tints": [],
    },
    "Dark": {
        "bg": "#14181B", "bg2": "#1C2226", "card": "#1C2226", "border": "#2F3A40",
        "text": "#E6E9E8", "soft": "#A9B4B8", "primary": "#5FB3C2",
        "accent": "#E58B5A", "muted": "#5B666B", "extras": [], "tints": [],
    },
    "Multi-colour": {
        "bg": "#EEF1F7", "bg2": "#DDE4F2", "card": "#FFFFFF", "border": "#C9D2E3",
        "text": "#1E2B2F", "soft": "#4A5A5F", "primary": "#2C4A9A",
        "accent": "#C2410C", "muted": "#B9B2A1",
        # stripe colours: teal, saffron, indigo, brick red, olive
        "extras": ["#1F5F6B", "#D99A1E", "#2C4A9A", "#A8322D", "#6B7A2A"],
        # matching soft fills for the cards
        "tints": ["#DCEBEC", "#FBEFD2", "#DDE3F3", "#F3DCDA", "#E6EAD0"],
    },
}
DEFAULT_THEME = "Light"

# Old names kept so existing views that import them do not break.
PRIMARY = PALETTES[DEFAULT_THEME]["primary"]
ACCENT = PALETTES[DEFAULT_THEME]["accent"]
MUTED = PALETTES[DEFAULT_THEME]["muted"]


def theme_selector():
    """Radio in the sidebar. Call it once in app.py, before apply_theme()."""
    with st.sidebar:
        st.radio("Theme", list(PALETTES), key="theme_name", horizontal=False)


def get_palette():
    name = st.session_state.get("theme_name", DEFAULT_THEME)
    return PALETTES.get(name, PALETTES[DEFAULT_THEME])


STATIC_CSS = """
<style>
@import url('https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;500;600&family=Source+Serif+4:wght@500;600&display=swap');

html, body, .stApp, p, li, label, td, th, input, textarea, button {
    font-family: 'Source Sans 3', 'Segoe UI', system-ui, sans-serif;
}
h1, h2, h3, .ja-brand {
    font-family: 'Source Serif 4', Georgia, 'Times New Roman', serif !important;
    letter-spacing: -0.01em;
}
h1 { font-weight: 600 !important; font-size: 2.1rem !important; margin-bottom: 0.2rem; }
h2, h3 { font-weight: 600 !important; }

/* colours come from the variables set by the palette block */
.stApp, [data-testid="stAppViewContainer"] { background: var(--ja-bg); }
[data-testid="stHeader"] { background: transparent; }
[data-testid="stSidebar"], [data-testid="stSidebar"] > div { background: var(--ja-bg2); }
.stApp, .stApp p, .stApp li, .stApp label, .stApp h1, .stApp h2, .stApp h3, .stApp h4,
.stApp span, [data-testid="stMetricValue"] { color: var(--ja-text); }
[data-testid="stCaptionContainer"], [data-testid="stCaptionContainer"] p { color: var(--ja-soft); }
input, textarea, [data-baseweb="select"] > div {
    background: var(--ja-card) !important;
    color: var(--ja-text) !important;
}
[data-testid="stExpander"] { border: 1px solid var(--ja-border); border-radius: 6px; }

/* alert boxes (warning, info, error) keep a pale background, so their text must stay dark */
[data-testid="stAlert"] p,
[data-testid="stAlert"] li,
[data-testid="stAlert"] span,
[data-testid="stAlert"] strong {
    color: #2A2F31 !important;
}

.block-container, [data-testid="stMainBlockContainer"] {
    padding-top: 2.4rem;
    padding-bottom: 3rem;
    max-width: 1280px;
}

.ja-eyebrow {
    text-transform: uppercase;
    letter-spacing: 0.12em;
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--ja-primary) !important;
    margin-bottom: 0.1rem;
}
.ja-lede {
    color: var(--ja-soft) !important;
    font-size: 1.02rem;
    max-width: 62rem;
    margin: 0.2rem 0 1.4rem 0;
}
.ja-brand {
    font-size: 1.25rem;
    font-weight: 600;
    color: var(--ja-primary);
    margin-bottom: 0.1rem;
}

[data-testid="stMetric"] {
    background: var(--ja-card);
    border: 1px solid var(--ja-border);
    border-radius: 6px;
    padding: 0.75rem 1rem;
}
[data-testid="stMetricLabel"] p { font-size: 0.82rem; color: var(--ja-soft) !important; }

@media (max-width: 640px) {
    .block-container, [data-testid="stMainBlockContainer"] {
        padding-left: 1rem;
        padding-right: 1rem;
    }
    h1 { font-size: 1.6rem !important; }
    .ja-lede { font-size: 0.95rem; }
}
</style>
"""


def _palette_css(p):
    css = (
        "<style>:root{"
        f"--ja-bg:{p['bg']};--ja-bg2:{p['bg2']};--ja-card:{p['card']};"
        f"--ja-border:{p['border']};--ja-text:{p['text']};--ja-soft:{p['soft']};"
        f"--ja-primary:{p['primary']};--ja-accent:{p['accent']};"
        "}"
    )
    # Multi-colour only: column 1, 2, 3... of a row each get their own stripe and soft fill.
    tints = p.get("tints", [])
    for i, colour in enumerate(p["extras"], start=1):
        tint = tints[i - 1] if i <= len(tints) else p["card"]
        css += (
            f'[data-testid="stColumn"]:nth-child({i}) [data-testid="stMetric"]'
            f"{{border-top:4px solid {colour};background:{tint};}}"
            f'[data-testid="stColumn"]:nth-child({i}) [data-testid="stVerticalBlockBorderWrapper"]'
            f"{{background:{tint};border-color:{colour};}}"
        )
    css += "</style>"
    return css


def apply_theme():
    p = get_palette()
    st.markdown(_palette_css(p), unsafe_allow_html=True)
    st.markdown(STATIC_CSS, unsafe_allow_html=True)


def page_header(title, description):
    """Same brand line, title and short description at the top of every page."""
    st.markdown('<div class="ja-eyebrow">JalAlert AI | Kalaburagi district</div>', unsafe_allow_html=True)
    st.title(title)
    st.markdown(f'<p class="ja-lede">{description}</p>', unsafe_allow_html=True)


def sidebar_footer():
    with st.sidebar:
        st.divider()
        st.markdown('<div class="ja-brand">JalAlert AI</div>', unsafe_allow_html=True)
        st.caption(
            "Village water stress data explorer for Kalaburagi district. "
            "An exploration MVP, not a validated shortage-prediction system."
        )


def style_chart(chart):
    """Make axis text, grid and background match the selected theme."""
    p = get_palette()
    try:
        return (
            chart.configure(background="transparent")
            .configure_view(strokeWidth=0)
            .configure_axis(
                labelColor=p["soft"], titleColor=p["soft"],
                gridColor=p["border"], domainColor=p["border"], tickColor=p["border"],
            )
            .configure_legend(labelColor=p["soft"], titleColor=p["soft"])
        )
    except Exception:
        return chart


def show_chart(chart):
    chart = style_chart(chart)
    try:
        st.altair_chart(chart, theme=None, width="stretch")
    except TypeError:
        st.altair_chart(chart, theme=None, use_container_width=True)


def bar_chart(df, category, value, value_title, tooltip=None, highlight=None):
    """Horizontal bars sorted by value. Pass only the columns the chart needs.

    highlight: name of a column holding 'Kalaburagi' / 'Other districts' to colour one bar group.
    """
    p = get_palette()
    height = max(180, 22 * len(df) + 40)
    encodings = dict(
        x=alt.X(f"{value}:Q", title=value_title),
        y=alt.Y(f"{category}:N", sort="-x", title=None, axis=alt.Axis(labelLimit=400)),
        tooltip=tooltip or [category, value],
    )
    if highlight:
        encodings["color"] = alt.Color(
            f"{highlight}:N",
            scale=alt.Scale(domain=["Kalaburagi", "Other districts"], range=[p["primary"], p["muted"]]),
            legend=alt.Legend(title=None, orient="bottom"),
        )
        mark = alt.Chart(df).mark_bar()
    else:
        mark = alt.Chart(df).mark_bar(color=p["primary"])
    show_chart(mark.encode(**encodings).properties(height=height))