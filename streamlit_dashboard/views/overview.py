"""
Overview tab view: summary KPIs, GitHub-style activity heatmap, and annual goal pace.
"""

import datetime

import altair as alt
import pandas as pd
import streamlit as st

from config import (
    COMPETITION_END_DATE,
    COMPETITION_START_DATE,
    DAYS_OF_WEEK,
    GROUP_DISTANCE_GOAL,
)
from utils.metrics import format_duration


def display_metrics(data: pd.DataFrame) -> None:
    """Display key summary metrics in a row of columns."""
    total_km = float(data["Distance (km)"].sum()) if not data.empty else 0.0
    total_elevation = float(data["Elevation (m)"].sum()) if not data.empty else 0.0
    total_time_min = float(data["Time (min)"].sum()) if not data.empty else 0.0
    time_str = format_duration(total_time_min)
    num_activities = len(data)

    cols = st.columns(4)
    for col, (label, value) in zip(
        cols,
        [
            ("Total Distance", f"{total_km:,.0f} km"),
            ("Total Time", time_str),
            ("Total Elevation", f"{int(total_elevation):,} m"),
            ("Activities", f"{num_activities:,}"),
        ],
    ):
        with col:
            with st.container(border=True):
                st.metric(label, value)


def render_activity_heatmap(
    data: pd.DataFrame, date_range: tuple, today: datetime.date
) -> None:
    """Render a GitHub-style calendar heatmap without ISO week wrap-around collisions."""
    st.subheader("Effort Heatmap")

    if data.empty:
        st.info("No activities for the selected filters.")
        return

    data_min = data["Date"].min().date()
    data_max = data["Date"].max().date()

    if len(date_range) == 2:
        grid_start = date_range[0]
        grid_end = min(date_range[1], max(today, data_max))
        if grid_end < grid_start:
            grid_end = date_range[1]
    else:
        grid_start, grid_end = data_min, data_max

    normalized = data.copy()
    normalized["CalDate"] = normalized["Date"].dt.normalize()
    daily_summary = (
        normalized.groupby("CalDate")
        .agg(
            {
                "Effort": "sum",
                "Distance (km)": "sum",
                "Name": lambda x: ", ".join(sorted(x.unique())),
                "Type": lambda x: ", ".join(sorted(x.unique())),
            }
        )
        .reset_index()
        .rename(columns={"CalDate": "Date"})
    )

    full_cal = pd.DataFrame({"Date": pd.date_range(grid_start, grid_end, freq="D")})
    full_cal = full_cal.merge(daily_summary, on="Date", how="left")
    full_cal["Effort"] = full_cal["Effort"].fillna(0.0)
    full_cal["Distance (km)"] = full_cal["Distance (km)"].fillna(0.0)
    full_cal["Name"] = full_cal["Name"].fillna("—")
    full_cal["Type"] = full_cal["Type"].fillna("Rest day")

    week_start = full_cal["Date"] - pd.to_timedelta(full_cal["Date"].dt.weekday, unit="D")
    first_monday = week_start.min()
    full_cal["WeekIdx"] = ((week_start - first_monday).dt.days // 7).astype(int)
    full_cal["Day"] = full_cal["Date"].dt.day_name()

    spans_multiple_years = full_cal["Date"].dt.year.nunique() > 1
    month_fmt = "%b '%y" if spans_multiple_years else "%b"
    month_ticks: dict[int, str] = {}
    for _, grp in full_cal.groupby(full_cal["Date"].dt.to_period("M")):
        first_row = grp.iloc[0]
        w_idx = int(first_row["WeekIdx"])
        if w_idx not in month_ticks:
            month_ticks[w_idx] = first_row["Date"].strftime(month_fmt)

    if month_ticks:
        label_expr = (
            " : ".join(
                f"datum.label == '{idx}' ? '{lbl}'"
                for idx, lbl in sorted(month_ticks.items())
            )
            + " : ''"
        )
    else:
        label_expr = "''"

    heatmap = (
        alt.Chart(full_cal)
        .mark_rect(cornerRadius=2, stroke="rgba(128, 128, 128, 0.15)", strokeWidth=0.5)
        .encode(
            x=alt.X(
                "WeekIdx:O",
                title=None,
                axis=alt.Axis(
                    labelExpr=label_expr,
                    labelAngle=0,
                    ticks=False,
                    domain=False,
                    orient="top",
                ),
            ),
            y=alt.Y(
                "Day:N",
                sort=DAYS_OF_WEEK,
                title=None,
                axis=alt.Axis(ticks=False, domain=False),
            ),
            color=alt.condition(
                "datum.Effort > 0",
                alt.Color(
                    "Effort:Q",
                    title="Daily Effort",
                    scale=alt.Scale(scheme="greens"),
                ),
                alt.value("rgba(128, 128, 128, 0.12)"),
            ),
            tooltip=[
                alt.Tooltip("Date:T", format="%Y-%m-%d"),
                alt.Tooltip("Effort:Q", format=".1f", title="Total Effort"),
                alt.Tooltip("Distance (km):Q", format=".1f", title="Total Km"),
                alt.Tooltip("Name:N", title="People"),
                alt.Tooltip("Type:N", title="Activities"),
            ],
        )
        .properties(height=230)
        .configure_axis(labelFontSize=11, titleFontSize=12)
        .configure_view(strokeWidth=0)
    )

    st.altair_chart(heatmap, width="stretch")


def render_group_effort_chart(
    data: pd.DataFrame,
    date_range: tuple,
    is_full_group: bool,
    today: datetime.date,
) -> None:
    """Render the cumulative distance line chart."""
    st.subheader(
        "Distance Progress",
        help="When viewing the full group, the dashed line shows the required pace for the 10,000 km annual goal over the selected window.",
    )

    if data.empty:
        st.info("No activities for the selected filters.")
        return

    normalized = data.copy()
    normalized["CalDate"] = normalized["Date"].dt.normalize()
    daily_series = normalized.groupby("CalDate")["Distance (km)"].sum()

    data_min = daily_series.index.min().date()
    data_max = daily_series.index.max().date()
    if len(date_range) == 2:
        win_start = date_range[0]
        win_end = min(date_range[1], max(today, data_max))
        if win_end < win_start:
            win_end = date_range[1]
    else:
        win_start, win_end = data_min, data_max

    window_dates = pd.date_range(win_start, win_end, freq="D")
    group_daily = (
        daily_series.reindex(window_dates, fill_value=0.0)
        .rename_axis("Date")
        .reset_index()
    )
    group_daily["Cumulative Distance"] = group_daily["Distance (km)"].cumsum()

    line_chart = (
        alt.Chart(group_daily)
        .mark_line(strokeWidth=3)
        .encode(
            x=alt.X("Date:T", title=None),
            y=alt.Y("Cumulative Distance:Q", title="Distance (km)"),
            tooltip=[
                alt.Tooltip("Date:T", format="%Y-%m-%d"),
                alt.Tooltip("Cumulative Distance:Q", format=",.1f"),
            ],
        )
        .properties(height=230)
    )

    if is_full_group and len(window_dates) >= 2:
        total_comp_days = (COMPETITION_END_DATE - COMPETITION_START_DATE).days + 1
        target_distance_at_end = (len(window_dates) / total_comp_days) * GROUP_DISTANCE_GOAL

        ideal_df = pd.DataFrame(
            {
                "Date": [window_dates[0], window_dates[-1]],
                "Cumulative Distance": [0.0, target_distance_at_end],
                "Label": ["10k km/yr Goal Pace", "10k km/yr Goal Pace"],
            }
        )

        target_line = (
            alt.Chart(ideal_df)
            .mark_line(strokeDash=[5, 5], color="#ff7f0e", strokeWidth=2)
            .encode(
                x="Date:T",
                y="Cumulative Distance:Q",
                tooltip=[
                    alt.Tooltip("Label:N", title="Target"),
                    alt.Tooltip("Cumulative Distance:Q", format=",.1f"),
                ],
            )
        )
        st.altair_chart((line_chart + target_line), width="stretch")
    else:
        st.altair_chart(line_chart, width="stretch")


def render_goal_progress(full_df: pd.DataFrame, today: datetime.date) -> None:
    """Render a progress bar for the annual group distance goal with predictions."""
    comp_df = full_df[
        (full_df["Date"].dt.date >= COMPETITION_START_DATE)
        & (full_df["Date"].dt.date <= COMPETITION_END_DATE)
    ]
    total_distance = float(comp_df["Distance (km)"].sum())
    progress = min(1.0, max(0.0, total_distance / GROUP_DISTANCE_GOAL))

    total_comp_days = (COMPETITION_END_DATE - COMPETITION_START_DATE).days + 1
    effective_today = min(max(today, COMPETITION_START_DATE), COMPETITION_END_DATE)
    days_elapsed = (effective_today - COMPETITION_START_DATE).days + 1
    predicted_total = (total_distance / days_elapsed) * total_comp_days if days_elapsed > 0 else 0.0

    st.subheader(
        "Goal Progress",
        help="Tracks the full-year 10,000 km group target across all 2026 activities (unaffected by sidebar filters).",
    )
    st.progress(progress)

    with st.container(border=True):
        st.metric("Annual Group Goal", f"{total_distance:,.1f} / {GROUP_DISTANCE_GOAL:,.0f} km")
    with st.container(border=True):
        st.metric(
            "Projected Total",
            f"{predicted_total:,.1f} km",
            delta=f"{predicted_total - GROUP_DISTANCE_GOAL:,.1f} km",
            help=f"Extrapolated from {days_elapsed} elapsed competition days to {total_comp_days} days.",
        )


def render_overview_tab(
    df: pd.DataFrame,
    filtered_df: pd.DataFrame,
    date_range: tuple,
    is_full_group: bool,
    today: datetime.date,
) -> None:
    """Render the Overview tab."""
    display_metrics(filtered_df)
    st.divider()
    render_activity_heatmap(filtered_df, date_range, today)

    col_group_effort, col_goal_progress = st.columns(2)
    with col_group_effort:
        render_group_effort_chart(filtered_df, date_range, is_full_group, today)
    with col_goal_progress:
        render_goal_progress(df, today)
