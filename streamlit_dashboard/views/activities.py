"""
Activities tab view: searchable/sortable activity feed table.
"""

import pandas as pd
import streamlit as st


def render_activities_tab(data: pd.DataFrame) -> None:
    """Render the activity feed table."""
    st.subheader("Activity Log")
    st.caption(f"{len(data):,} activities")

    if data.empty:
        st.info("No activities for the selected filters.")
        return

    display_cols = [
        "Date",
        "Name",
        "Team",
        "Type",
        "Distance (km)",
        "Time (min)",
        "Pace (min/km)",
        "Effort",
    ]

    st.dataframe(
        data.sort_values("Date", ascending=False)[display_cols],
        width="stretch",
        hide_index=True,
        column_config={
            "Date": st.column_config.DateColumn("Date", format="MMM DD, YYYY"),
            "Name": st.column_config.TextColumn("Athlete"),
            "Team": st.column_config.TextColumn("Team"),
            "Type": st.column_config.TextColumn("Type"),
            "Distance (km)": st.column_config.NumberColumn(
                "Distance", format="%.2f km"
            ),
            "Time (min)": st.column_config.NumberColumn("Duration", format="%.0f min"),
            "Pace (min/km)": st.column_config.NumberColumn(
                "Pace", format="%.2f min/km"
            ),
            "Effort": st.column_config.NumberColumn("Effort", format="%.2f"),
        },
    )
