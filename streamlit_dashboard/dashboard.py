"""
Sleep Comp Fitness Comp Dashboard
Main entry point for the Streamlit application.
"""

import datetime

import pandas as pd
import streamlit as st

from utils.data_manager import load_data
from utils.metrics import get_nz_today
from views.activities import render_activities_tab
from views.athletes import render_athletes_tab
from views.head_to_head import render_head_to_head_tab
from views.overview import render_overview_tab
from views.teams import render_teams_tab
from views.year_in_review import render_year_in_review_tab

st.set_page_config(page_title="Sleep Comp Fitness Comp", page_icon="🏃", layout="wide")


def _render_pill_filter(
    title: str, options: list[str], state_key: str, btn_prefix: str
) -> list[str]:
    """Render a sidebar expander with Select All / Clear buttons and multi-select pills."""
    if state_key not in st.session_state:
        st.session_state[state_key] = options

    with st.sidebar.expander(title, expanded=True):
        col_all, col_clear = st.columns(2)
        with col_all:
            if st.button("Select All", key=f"{btn_prefix}_all", width="stretch"):
                st.session_state[state_key] = options
                st.rerun()
        with col_clear:
            if st.button("Clear", key=f"{btn_prefix}_clear", width="stretch"):
                st.session_state[state_key] = []
                st.rerun()

        return st.pills(
            title,
            options,
            selection_mode="multi",
            key=state_key,
            label_visibility="collapsed",
        )


def render_sidebar(df: pd.DataFrame, today: datetime.date) -> tuple:
    """Render sidebar filters and return filter values."""
    st.sidebar.header("Filters")

    col_update, col_reset = st.sidebar.columns(2)
    with col_update:
        if st.button("Refresh", width="stretch", help="Fetch latest data"):
            load_data.clear()
            st.rerun()
    with col_reset:
        if st.button("Reset", width="stretch", help="Reset all filters"):
            for key in list(st.session_state.keys()):
                if key.startswith("filter_"):
                    del st.session_state[key]
            st.rerun()

    st.sidebar.divider()

    min_date, max_date = df["Date"].min(), df["Date"].max()
    lower_bound = min_date.date()
    upper_bound = max(max_date.date(), today)

    if "filter_date_preset" not in st.session_state:
        st.session_state["filter_date_preset"] = "All Time"

    with st.sidebar.expander("Date Range", expanded=True):
        date_presets = {
            "Last 7 Days": (today - datetime.timedelta(days=7), today),
            "Last 30 Days": (today - datetime.timedelta(days=30), today),
            "This Month": (today.replace(day=1), today),
            "Last Month": (
                (today.replace(day=1) - datetime.timedelta(days=1)).replace(day=1),
                today.replace(day=1) - datetime.timedelta(days=1),
            ),
            "Year to Date": (datetime.date(today.year, 1, 1), today),
            "All Time": (lower_bound, max_date.date()),
        }

        selected_preset = st.radio(
            "Quick Select",
            options=list(date_presets.keys()),
            horizontal=True,
            key="filter_date_preset",
            label_visibility="collapsed",
        )

        preset_start, preset_end = date_presets[selected_preset]
        preset_end = min(max(preset_end, lower_bound), upper_bound)
        preset_start = min(max(preset_start, lower_bound), preset_end)

        date_range = st.date_input(
            "Custom Range",
            value=(preset_start, preset_end),
            min_value=lower_bound,
            max_value=upper_bound,
            label_visibility="collapsed",
        )

    selected_teams = _render_pill_filter(
        "Teams", sorted(df["Team"].unique()), "filter_teams", "teams"
    )
    selected_types = _render_pill_filter(
        "Activity Type", sorted(df["Type"].unique()), "filter_types", "types"
    )
    selected_names = _render_pill_filter(
        "Competitors", sorted(df["Name"].unique()), "filter_names", "names"
    )

    return date_range, selected_teams, selected_types, selected_names


def apply_filters(
    df: pd.DataFrame,
    date_range: tuple,
    selected_teams: list,
    selected_types: list,
    selected_names: list,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Return (filtered_df, history_df, athlete_scope_df) for the active sidebar state."""
    categorical_mask = (
        df["Team"].isin(selected_teams)
        & df["Type"].isin(selected_types)
        & df["Name"].isin(selected_names)
    )
    type_mask = df["Type"].isin(selected_types)

    if len(date_range) == 2:
        start_date, end_date = date_range
        date_mask = (df["Date"].dt.date >= start_date) & (
            df["Date"].dt.date <= end_date
        )
        filtered_df = df[date_mask & categorical_mask]
        athlete_scope_df = df[date_mask & type_mask]
    else:
        filtered_df = df[categorical_mask]
        athlete_scope_df = df[type_mask]

    history_df = df[categorical_mask].copy()
    return filtered_df, history_df, athlete_scope_df


def main() -> None:
    """Main application entry point."""
    df = load_data()
    if df.empty:
        st.stop()

    df["Month"] = df["Date"].dt.strftime("%Y-%m")
    today = get_nz_today()
    current_month = today.strftime("%Y-%m")

    date_range, selected_teams, selected_types, selected_names = render_sidebar(
        df, today
    )
    filtered_df, history_df, athlete_scope_df = apply_filters(
        df, date_range, selected_teams, selected_types, selected_names
    )
    is_full_group = (
        len(selected_teams) == df["Team"].nunique()
        and len(selected_types) == df["Type"].nunique()
        and len(selected_names) == df["Name"].nunique()
    )

    st.title("Sleep Comp Fitness Comp")

    summary_parts = []
    if len(date_range) == 2:
        summary_parts.append(f"**{date_range[0]}** to **{date_range[1]}**")
    summary_parts.append(f"{len(filtered_df):,} activities")
    st.caption(" · ".join(summary_parts))

    tab_yir, tab_overview, tab_teams, tab_athletes, tab_h2h, tab_activities = st.tabs(
        [
            "Year in Review",
            "Overview",
            "Teams",
            "Athletes",
            "Head-to-Head",
            "Activities",
        ]
    )

    with tab_yir:
        render_year_in_review_tab(df, today)

    with tab_overview:
        render_overview_tab(df, filtered_df, date_range, is_full_group, today)

    with tab_teams:
        render_teams_tab(df, filtered_df, history_df, today, current_month)

    with tab_athletes:
        render_athletes_tab(
            filtered_df, history_df, athlete_scope_df, today, current_month
        )

    with tab_h2h:
        render_head_to_head_tab(athlete_scope_df, date_range, today)

    with tab_activities:
        render_activities_tab(filtered_df)


if __name__ == "__main__":
    main()
