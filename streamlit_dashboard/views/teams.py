"""
Teams tab view: team standings, win probability donut, and cumulative team effort race.
"""

import datetime

import altair as alt
import numpy as np
import pandas as pd
import streamlit as st

from config import COMPETITION_END_DATE, TEAM_COLORS
from utils.metrics import (
    get_winner_history,
    run_monte_carlo_simulation,
    team_color_scale,
)


def _render_team_bar_chart(stats: pd.DataFrame) -> None:
    """Render a horizontal bar chart for team standings."""
    if stats.empty:
        return

    ordered_stats = stats.sort_values("Effort", ascending=False)
    team_order = ordered_stats["Team"].tolist()
    max_effort = float(ordered_stats["Effort"].max())
    x_max = max_effort * 1.18 if max_effort > 0 else 1.0

    base = alt.Chart(ordered_stats).encode(
        x=alt.X(
            "Effort:Q",
            title="Total Effort",
            axis=None,
            scale=alt.Scale(domain=[0, x_max]),
        ),
        y=alt.Y(
            "Team:N",
            sort=team_order,
            scale=alt.Scale(domain=team_order),
            title=None,
            axis=alt.Axis(labelFontSize=13, tickSize=0, domain=False),
        ),
    )
    bar_chart = base.mark_bar(cornerRadiusEnd=4, height=40).encode(
        color=alt.Color("Team:N", scale=team_color_scale(), legend=None),
        tooltip=[
            alt.Tooltip("Team:N"),
            alt.Tooltip("Effort:Q", format=".1f"),
            alt.Tooltip("Distance (km):Q", format=".1f"),
        ],
    )
    text = base.mark_text(
        align="left", baseline="middle", dx=5, fontWeight="bold"
    ).encode(
        text=alt.Text("Effort:Q", format=".1f"),
        color=alt.Color("Team:N", scale=team_color_scale(), legend=None),
    )
    st.altair_chart((bar_chart + text).properties(height=180), width="stretch")


def render_team_standings(
    filtered_df: pd.DataFrame,
    history_df: pd.DataFrame,
    today: datetime.date,
    current_month: str,
) -> None:
    """Render the team standings tabs (Month, Year, History)."""
    st.subheader("Standings")
    tab_month, tab_year, tab_history = st.tabs(["Month", "Year", "History"])

    with tab_month:
        st.caption(f"Standings for {today.strftime('%B %Y')}")
        month_data = filtered_df[filtered_df["Month"] == current_month]
        if not month_data.empty:
            stats = (
                month_data.groupby("Team")[["Effort", "Distance (km)"]]
                .sum()
                .sort_values("Effort", ascending=False)
                .reset_index()
            )
            _render_team_bar_chart(stats)
        else:
            st.info("No activities for the current month.")

    with tab_year:
        if filtered_df.empty:
            st.info("No activities for the selected filters.")
        else:
            stats = (
                filtered_df.groupby("Team")[["Effort", "Distance (km)"]]
                .sum()
                .sort_values("Effort", ascending=False)
                .reset_index()
            )
            _render_team_bar_chart(stats)

    with tab_history:
        st.caption("Winners of each month")
        history_table = get_winner_history(history_df, ["Team"])
        if not history_table.empty:
            st.dataframe(history_table, width="stretch", hide_index=True)
        else:
            st.info("No data available for history.")


def render_win_probability(df: pd.DataFrame, today: datetime.date) -> None:
    """Render the win probability donut chart."""
    days_remaining = (COMPETITION_END_DATE - today).days
    st.subheader(
        "Win Probability", help=f"10k simulations over {days_remaining} remaining days."
    )

    if days_remaining > 0 and not df.empty:
        daily_effort = df.groupby(["Team", "Date"])["Effort"].sum().reset_index()
        current_totals = df.groupby("Team")["Effort"].sum()
        win_probs = run_monte_carlo_simulation(
            daily_effort, current_totals, days_remaining, today
        )

        prob_chart = (
            alt.Chart(win_probs)
            .mark_arc(innerRadius=60)
            .encode(
                theta=alt.Theta(field="Probability", type="quantitative"),
                color=alt.Color(
                    field="Team",
                    type="nominal",
                    scale=team_color_scale(),
                ),
                tooltip=["Team", alt.Tooltip("Probability", format=".1%")],
                order=alt.Order("Probability", sort="descending"),
            )
            .properties(height=230)
        )

        st.altair_chart(prob_chart, width="stretch")
    else:
        st.info("Competition has ended.")


def render_team_effort_chart(data: pd.DataFrame) -> None:
    """Render the cumulative team effort line chart."""
    st.subheader("Effort Race")

    if data.empty:
        st.info("No activities for the selected filters.")
        return

    team_daily = data.groupby(["Team", "Date"])["Effort"].sum().reset_index()
    team_daily = team_daily.sort_values("Date")
    team_daily["Cumulative Effort"] = team_daily.groupby("Team")["Effort"].cumsum()

    teams = sorted(team_daily["Team"].unique())
    if len(teams) == 2:
        team1, team2 = teams[0], teams[1]

        min_date = data["Date"].min()
        max_date = data["Date"].max()
        all_dates = pd.date_range(min_date, max_date)

        pivot_df = team_daily.pivot(
            index="Date", columns="Team", values="Cumulative Effort"
        )
        pivot_df = pivot_df.reindex(all_dates).ffill().fillna(0)
        pivot_df = pivot_df.reset_index().rename(columns={"index": "Date"})
        pivot_df["Gap"] = (pivot_df[team1] - pivot_df[team2]).abs()
        pivot_df["Upper"] = np.maximum(pivot_df[team1], pivot_df[team2])

        team_daily = pd.merge(
            team_daily,
            pivot_df[["Date", team1, team2, "Gap"]],
            on="Date",
            how="left",
        )

        shared_tooltip = [
            alt.Tooltip("Date:T", format="%Y-%m-%d"),
            alt.Tooltip(f"{team1}:Q", format=".1f", title=f"{team1} Effort"),
            alt.Tooltip(f"{team2}:Q", format=".1f", title=f"{team2} Effort"),
            alt.Tooltip("Gap:Q", format=".1f", title="Gap"),
        ]

        color_team1 = TEAM_COLORS.get(team1, "#1f77b4")
        color_team2 = TEAM_COLORS.get(team2, "#ff7f0e")

        area_team1 = (
            alt.Chart(pivot_df)
            .mark_area(opacity=0.2, color=color_team1)
            .encode(
                x=alt.X("Date:T", title=None),
                y=alt.Y(f"{team2}:Q", title="Effort"),
                y2=alt.Y2("Upper:Q"),
                tooltip=shared_tooltip,
            )
        )
        area_team2 = (
            alt.Chart(pivot_df)
            .mark_area(opacity=0.2, color=color_team2)
            .encode(
                x=alt.X("Date:T", title=None),
                y=alt.Y(f"{team1}:Q", title="Effort"),
                y2=alt.Y2("Upper:Q"),
                tooltip=shared_tooltip,
            )
        )

        team_line_chart = (
            alt.Chart(team_daily)
            .mark_line(point=True)
            .encode(
                x=alt.X("Date:T", title=None),
                y=alt.Y("Cumulative Effort:Q", title="Effort"),
                color=alt.Color("Team:N", scale=team_color_scale()),
                tooltip=shared_tooltip,
            )
        )
        final_chart = (area_team1 + area_team2 + team_line_chart).properties(height=250)
    else:
        team_line_chart = (
            alt.Chart(team_daily)
            .mark_line(point=True)
            .encode(
                x=alt.X("Date:T", title=None),
                y=alt.Y("Cumulative Effort:Q", title="Effort"),
                color=alt.Color("Team:N", scale=team_color_scale()),
                tooltip=["Date", "Team", "Cumulative Effort"],
            )
        )
        final_chart = team_line_chart.properties(height=250)

    st.altair_chart(final_chart, width="stretch")


def render_teams_tab(
    df: pd.DataFrame,
    filtered_df: pd.DataFrame,
    history_df: pd.DataFrame,
    today: datetime.date,
    current_month: str,
) -> None:
    """Render the Teams tab."""
    col_team_stats, col_win_prob = st.columns(2)
    with col_team_stats:
        render_team_standings(filtered_df, history_df, today, current_month)
    with col_win_prob:
        render_win_probability(df, today)

    st.divider()
    render_team_effort_chart(filtered_df)
