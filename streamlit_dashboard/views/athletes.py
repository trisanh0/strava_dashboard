"""
Athletes tab view: Leaderboard (standings, effort tracking, records) and Athlete Profile deep-dive.
"""

import datetime

import altair as alt
import pandas as pd
import streamlit as st

from config import TEAM_COLORS
from utils.metrics import (
    compute_athlete_profile,
    format_duration,
    get_winner_history,
    team_color_scale,
)


def _render_standings_chart(stats: pd.DataFrame) -> None:
    """Render horizontal individual standings bar chart sorted descending by Effort."""
    if stats.empty:
        return

    ordered_stats = stats.sort_values("Effort", ascending=False)
    name_order = ordered_stats["Name"].tolist()
    max_effort = float(ordered_stats["Effort"].max())
    x_max = max_effort * 1.15 if max_effort > 0 else 1.0

    base = alt.Chart(ordered_stats).encode(
        x=alt.X(
            "Effort:Q",
            title="Total Effort",
            axis=None,
            scale=alt.Scale(domain=[0, x_max]),
        ),
        y=alt.Y(
            "Name:N",
            sort=name_order,
            scale=alt.Scale(domain=name_order),
            title=None,
            axis=alt.Axis(labelFontSize=12, tickSize=0, domain=False),
        ),
    )
    bar_chart = base.mark_bar(cornerRadiusEnd=4, height=30).encode(
        color=alt.Color("Team:N", scale=team_color_scale()),
        tooltip=[
            alt.Tooltip("Name:N"),
            alt.Tooltip("Team:N"),
            alt.Tooltip("Effort:Q", format=".1f"),
            alt.Tooltip("Distance (km):Q", format=".1f"),
            alt.Tooltip("Time (min):Q", format=".0f"),
        ],
    )
    text = base.mark_text(
        align="left", baseline="middle", dx=5, fontWeight="bold"
    ).encode(
        text=alt.Text("Effort:Q", format=".1f"),
        color=alt.Color("Team:N", scale=team_color_scale(), legend=None),
    )
    st.altair_chart((bar_chart + text).properties(height=alt.Step(40)), width="stretch")


def render_individual_standings(
    filtered_df: pd.DataFrame,
    history_df: pd.DataFrame,
    today: datetime.date,
    current_month: str,
) -> None:
    """Render the individual standings tabs (Month, Year, History)."""
    st.subheader("Standings")
    indiv_tab_month, indiv_tab_year, indiv_tab_history = st.tabs(
        ["Month", "Year", "History"]
    )

    with indiv_tab_month:
        st.caption(f"Standings for {today.strftime('%B %Y')}")
        month_data_indiv = filtered_df[filtered_df["Month"] == current_month]
        if not month_data_indiv.empty:
            stats = (
                month_data_indiv.groupby(["Name", "Team"])[
                    ["Effort", "Distance (km)", "Time (min)"]
                ]
                .sum()
                .reset_index()
                .sort_values("Effort", ascending=False)
                .reset_index(drop=True)
            )
            stats.index += 1
            _render_standings_chart(stats)
        else:
            st.info("No activities for the current month.")

    with indiv_tab_year:
        if filtered_df.empty:
            st.info("No activities for the selected filters.")
        else:
            stats = (
                filtered_df.groupby(["Name", "Team"])[
                    ["Effort", "Distance (km)", "Time (min)"]
                ]
                .sum()
                .reset_index()
                .sort_values("Effort", ascending=False)
                .reset_index(drop=True)
            )
            stats.index += 1
            _render_standings_chart(stats)

    with indiv_tab_history:
        st.caption("Winners of each month")
        history_table_indiv = get_winner_history(history_df, ["Name", "Team"])
        if not history_table_indiv.empty:
            st.dataframe(history_table_indiv, width="stretch", hide_index=True)
        else:
            st.info("No data available for history.")


def render_individual_effort_chart(data: pd.DataFrame) -> None:
    """Render the cumulative individual effort line chart with padded zero-days."""
    st.subheader("Effort Tracking")

    if data.empty:
        st.info("No data available.")
        return

    min_date = data["Date"].min()
    max_date = data["Date"].max()
    all_dates = pd.date_range(min_date, max_date)
    names = data["Name"].unique()

    multi_idx = pd.MultiIndex.from_product([all_dates, names], names=["Date", "Name"])
    daily_effort = data.groupby(["Date", "Name"])["Effort"].sum().reset_index()
    daily_effort = daily_effort.set_index(["Date", "Name"])

    full_daily_effort = daily_effort.reindex(multi_idx, fill_value=0).reset_index()
    full_daily_effort = full_daily_effort.sort_values(["Name", "Date"])
    full_daily_effort["Cumulative Effort"] = full_daily_effort.groupby("Name")[
        "Effort"
    ].cumsum()

    line_chart = (
        alt.Chart(full_daily_effort)
        .mark_line(interpolate="step-after")
        .encode(
            x=alt.X("Date:T", title=None),
            y=alt.Y("Cumulative Effort:Q", title="Total Effort"),
            color=alt.Color("Name:N"),
            tooltip=[
                alt.Tooltip("Date:T", format="%Y-%m-%d"),
                alt.Tooltip("Name:N"),
                alt.Tooltip("Cumulative Effort:Q", format=".1f", title="Total Effort"),
            ],
        )
        .properties(height=300)
    )

    st.altair_chart(line_chart, width="stretch")


def render_individual_records(data: pd.DataFrame) -> None:
    """Render the top single-activity records."""
    if data.empty:
        return

    st.subheader("Single Activity Records")

    max_dist_idx = data["Distance (km)"].idxmax()
    max_dist_row = data.loc[max_dist_idx] if pd.notna(max_dist_idx) else None

    max_elev_idx = (
        data["Elevation (m)"].idxmax() if "Elevation (m)" in data.columns else None
    )
    max_elev_row = data.loc[max_elev_idx] if pd.notna(max_elev_idx) else None

    max_time_idx = data["Time (min)"].idxmax()
    max_time_row = data.loc[max_time_idx] if pd.notna(max_time_idx) else None

    max_effort_idx = data["Effort"].idxmax()
    max_effort_row = data.loc[max_effort_idx] if pd.notna(max_effort_idx) else None

    records = [
        (
            "Longest Distance",
            max_dist_row,
            f"{max_dist_row['Distance (km)']:.1f} km" if max_dist_row is not None else None,
            True,
        ),
        (
            "Most Elevation Gain",
            max_elev_row,
            (
                f"{int(max_elev_row['Elevation (m)'])} m"
                if max_elev_row is not None and pd.notna(max_elev_row.get("Elevation (m)"))
                else None
            ),
            max_elev_row is not None and pd.notna(max_elev_row.get("Elevation (m)")),
        ),
        (
            "Longest Duration",
            max_time_row,
            f"{int(max_time_row['Time (min)'])} min" if max_time_row is not None else None,
            True,
        ),
        (
            "Highest Effort",
            max_effort_row,
            f"{max_effort_row['Effort']:.1f}" if max_effort_row is not None else None,
            True,
        ),
    ]

    cols = st.columns(4)
    for col, (title, row, value, show) in zip(cols, records):
        with col:
            with st.container(border=True):
                if row is not None and show and value is not None:
                    st.metric(
                        title,
                        value,
                        f"{row['Name']} ({row['Date'].strftime('%d %b')})",
                        delta_color="off",
                    )
                else:
                    st.metric(title, "—")


def _render_monthly_effort_chart(monthly_df: pd.DataFrame, team_color: str) -> None:
    """Render an athlete's monthly effort bar chart across the season."""
    st.subheader("Monthly Effort")
    if monthly_df.empty:
        st.info("No monthly data available.")
        return

    month_order = monthly_df["MonthLabel"].tolist()
    max_eff = float(monthly_df["Effort"].max())
    y_max = max_eff * 1.18 if max_eff > 0 else 10.0

    base = alt.Chart(monthly_df).encode(
        x=alt.X(
            "MonthLabel:N",
            sort=month_order,
            scale=alt.Scale(domain=month_order),
            title=None,
            axis=alt.Axis(labelAngle=0),
        ),
        y=alt.Y(
            "Effort:Q",
            title="Effort",
            scale=alt.Scale(domain=[0, y_max]),
        ),
    )
    bars = base.mark_bar(cornerRadiusTopLeft=4, cornerRadiusTopRight=4, color=team_color).encode(
        tooltip=[
            alt.Tooltip("MonthLabel:N", title="Month"),
            alt.Tooltip("Effort:Q", format=".1f"),
            alt.Tooltip("Distance:Q", format=".1f", title="Distance (km)"),
            alt.Tooltip("Activities:Q", title="Sessions"),
        ]
    )
    labels = (
        base.transform_filter("datum.Effort > 0")
        .mark_text(dy=-7, fontSize=11, fontWeight="bold", color=team_color)
        .encode(text=alt.Text("Effort:Q", format=".0f"))
    )
    st.altair_chart((bars + labels).properties(height=250), width="stretch")


def _render_sport_mix_chart(sport_mix: pd.DataFrame, team_color: str) -> None:
    """Render an athlete's sport mix breakdown horizontal bar chart."""
    st.subheader("Sport Mix")
    if sport_mix.empty:
        st.info("No sport breakdown available.")
        return

    ordered = sport_mix.sort_values("Effort", ascending=False).copy()
    ordered["LabelText"] = ordered.apply(
        lambda r: f"{r['Effort']:.1f} ({r['EffortPct']:.0f}%)", axis=1
    )
    type_order = ordered["Type"].tolist()
    max_eff = float(ordered["Effort"].max())
    x_max = max_eff * 1.32 if max_eff > 0 else 10.0

    base = alt.Chart(ordered).encode(
        x=alt.X(
            "Effort:Q",
            axis=None,
            scale=alt.Scale(domain=[0, x_max]),
        ),
        y=alt.Y(
            "Type:N",
            sort=type_order,
            scale=alt.Scale(domain=type_order),
            title=None,
            axis=alt.Axis(labelFontSize=12, tickSize=0, domain=False),
        ),
    )
    bars = base.mark_bar(cornerRadiusEnd=4, height=26, color=team_color).encode(
        tooltip=[
            alt.Tooltip("Type:N", title="Sport"),
            alt.Tooltip("Effort:Q", format=".1f"),
            alt.Tooltip("EffortPct:Q", format=".1f", title="Share (%)"),
            alt.Tooltip("Distance:Q", format=".1f", title="Distance (km)"),
            alt.Tooltip("Activities:Q", title="Sessions"),
            alt.Tooltip("Time:Q", format=".0f", title="Time (min)"),
        ]
    )
    text = base.mark_text(
        align="left", baseline="middle", dx=5, fontWeight="bold", color=team_color
    ).encode(text=alt.Text("LabelText:N"))

    st.altair_chart(
        (bars + text).properties(height=max(160, len(ordered) * 36)),
        width="stretch",
    )


def render_athlete_profile(athlete_scope_df: pd.DataFrame, today: datetime.date) -> None:
    """Render the Athlete Profile deep-dive scouting report."""
    st.caption(
        "Uses Date Range & Activity Type filters (ignores Team & Competitor filters so ranks and team share stay accurate)."
    )

    if athlete_scope_df.empty:
        st.info("No activities for the selected Date Range and Activity Type filters.")
        return

    ranked_names = (
        athlete_scope_df.groupby("Name")["Effort"]
        .sum()
        .sort_values(ascending=False)
        .index.tolist()
    )
    selected_athlete = st.selectbox(
        "Select Athlete",
        options=ranked_names,
        index=0,
        key="profile_athlete_select",
    )

    profile = compute_athlete_profile(athlete_scope_df, selected_athlete, today)
    if profile["empty"]:
        st.info("No data available for this athlete.")
        return

    team = profile["team"]
    team_color = TEAM_COLORS.get(team, "#1f77b4")
    streaks = profile["streaks"]

    st.markdown(
        f"### {profile['name']} &nbsp;"
        f"<span style='background:{team_color}22; color:{team_color}; border:1px solid {team_color}; "
        f"padding:2px 8px; border-radius:999px; font-size:0.8rem; font-weight:600;'>Team {team}</span>"
        f" &nbsp;·&nbsp; **#{profile['rank']} of {profile['total_athletes']}** "
        f"&nbsp;·&nbsp; **{profile['team_share_pct']:.1f}%** of Team {team}'s effort",
        unsafe_allow_html=True,
    )

    cols = st.columns(4)
    with cols[0]:
        with st.container(border=True):
            st.metric(
                "Total Effort",
                f"{profile['effort']:,.1f}",
                f"{profile['activities']} sessions · {streaks['active_days']} active days",
                delta_color="off",
            )
    with cols[1]:
        with st.container(border=True):
            st.metric(
                "Total Distance",
                f"{profile['distance']:,.1f} km",
                f"{format_duration(profile['time_min'])} · {int(profile['elevation']):,} m elev",
                delta_color="off",
            )
    with cols[2]:
        with st.container(border=True):
            st.metric(
                "Weekly Streak",
                f"{streaks['current_week_streak']}w active",
                f"Best: {streaks['longest_week_streak']}w ({streaks['active_weeks']} active wks)",
                delta_color="off",
            )
    with cols[3]:
        with st.container(border=True):
            st.metric(
                "Daily Streak",
                f"{streaks['current_day_streak']}d active",
                f"Best: {streaks['longest_day_streak']}d",
                delta_color="off",
            )

    col_monthly, col_mix = st.columns(2)
    with col_monthly:
        _render_monthly_effort_chart(profile["monthly"], team_color)
    with col_mix:
        _render_sport_mix_chart(profile["sport_mix"], team_color)

    st.subheader("Personal Bests (Single Activity)")
    prs = profile["prs"]
    pr_cards = [
        (
            "Longest Distance",
            prs["distance"],
            lambda v: f"{v:.1f} km",
        ),
        (
            "Most Elevation Gain",
            prs["elevation"],
            lambda v: f"{int(v):,} m",
        ),
        (
            "Longest Duration",
            prs["time"],
            lambda v: f"{int(round(v))} min",
        ),
        (
            "Highest Effort",
            prs["effort"],
            lambda v: f"{v:.1f}",
        ),
    ]
    pr_cols = st.columns(4)
    for col, (label, pr, fmt) in zip(pr_cols, pr_cards):
        with col:
            with st.container(border=True):
                if pr is not None:
                    st.metric(
                        label,
                        fmt(pr["value"]),
                        f"{pr['type']} · {pr['date'].strftime('%d %b')}",
                        delta_color="off",
                    )
                else:
                    st.metric(label, "—")


def render_athletes_tab(
    filtered_df: pd.DataFrame,
    history_df: pd.DataFrame,
    athlete_scope_df: pd.DataFrame,
    today: datetime.date,
    current_month: str,
) -> None:
    """Render the Athletes tab with Leaderboard and Athlete Profile sub-views."""
    subview = (
        st.segmented_control(
            "Athletes View",
            options=["Leaderboard", "Athlete Profile"],
            default="Leaderboard",
            label_visibility="collapsed",
            key="athletes_subview",
        )
        or "Leaderboard"
    )

    if subview == "Athlete Profile":
        render_athlete_profile(athlete_scope_df, today)
    else:
        render_individual_standings(filtered_df, history_df, today, current_month)
        st.divider()
        render_individual_effort_chart(filtered_df)
        st.divider()
        render_individual_records(filtered_df)
