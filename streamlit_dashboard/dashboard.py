"""
Sleep Comp Fitness Comp Dashboard
Main entry point for the Streamlit application.
"""

import datetime
from zoneinfo import ZoneInfo

import altair as alt
import numpy as np
import pandas as pd
import streamlit as st

from utils.data_manager import load_data

from config import (
    COMPETITION_END_DATE,
    COMPETITION_START_DATE,
    DAYS_OF_WEEK,
    GROUP_DISTANCE_GOAL,
    N_SIMULATIONS,
    TEAM_COLORS,
    TIMEZONE,
)

st.set_page_config(page_title="Sleep Comp Fitness Comp", page_icon="🏃", layout="wide")


def get_nz_today() -> datetime.date:
    """Return today's date in New Zealand time (Pacific/Auckland)."""
    return datetime.datetime.now(ZoneInfo(TIMEZONE)).date()


def _team_color_scale() -> alt.Scale:
    """Return a locked Altair color scale so team colors never flip on filter changes."""
    return alt.Scale(domain=list(TEAM_COLORS.keys()), range=list(TEAM_COLORS.values()))


# --- Helper Functions ---
def display_metrics(data: pd.DataFrame) -> None:
    """Display key summary metrics in a row of columns."""
    total_km = data["Distance (km)"].sum()
    total_elevation = data["Elevation (m)"].sum()
    total_time_min = data["Time (min)"].sum()

    hours, minutes = divmod(int(total_time_min), 60)
    days, hours = divmod(hours, 24)
    time_str = f"{days}d {hours}h" if days > 0 else f"{hours}h {minutes}m"

    num_activities = len(data)

    cols = st.columns(4)
    for col, (label, value) in zip(
        cols,
        [
            ("Total Distance", f"{total_km:,.0f} km"),
            ("Total Time", time_str),
            ("Total Elevation", f"{int(total_elevation)} m"),
            ("Activities", f"{num_activities:,}"),
        ],
    ):
        with col:
            with st.container(border=True):
                st.metric(label, value)


def render_goal_progress(full_df: pd.DataFrame, today: datetime.date) -> None:
    """Render a progress bar for the annual group distance goal with predictions."""
    comp_df = full_df[
        (full_df["Date"].dt.date >= COMPETITION_START_DATE)
        & (full_df["Date"].dt.date <= COMPETITION_END_DATE)
    ]
    total_distance = comp_df["Distance (km)"].sum()
    progress = min(1.0, max(0.0, total_distance / GROUP_DISTANCE_GOAL))

    # Calculate prediction based on full-year competition pace (unaffected by sidebar filters)
    total_comp_days = (COMPETITION_END_DATE - COMPETITION_START_DATE).days + 1
    effective_today = min(max(today, COMPETITION_START_DATE), COMPETITION_END_DATE)
    days_elapsed = (effective_today - COMPETITION_START_DATE).days + 1
    if days_elapsed > 0:
        predicted_total = (total_distance / days_elapsed) * total_comp_days
    else:
        predicted_total = 0.0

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


def get_winner_history(
    source_df: pd.DataFrame, group_cols: list, value_col: str = "Effort"
) -> pd.DataFrame:
    """Calculate the winner for each month based on the provided grouping."""
    if source_df.empty:
        return pd.DataFrame()

    monthly_sums = (
        source_df.groupby(["Month"] + group_cols)[value_col].sum().reset_index()
    )
    results = []
    for month in sorted(monthly_sums["Month"].unique(), reverse=True):
        month_data = monthly_sums[monthly_sums["Month"] == month]
        if month_data.empty:
            continue
        winner = month_data.loc[month_data[value_col].idxmax()]
        entry = {
            "Month": month,
            "Winner": winner[group_cols[0]],
            "Effort": winner[value_col],
        }
        if "Name" in group_cols:
            entry["Team"] = winner["Team"]
        results.append(entry)
    return pd.DataFrame(results)


def run_monte_carlo_simulation(
    daily_effort_df: pd.DataFrame,
    current_totals: pd.Series,
    days_remaining: int,
    today: datetime.date,
) -> pd.DataFrame:
    """Run Monte Carlo simulation to estimate win probabilities."""
    all_dates = pd.date_range(start=COMPETITION_START_DATE, end=today)
    teams = current_totals.index.tolist()
    n_days = len(all_dates)

    # Calculate daily stats per team
    team_stats = {}
    for team in daily_effort_df["Team"].unique():
        team_data = (
            daily_effort_df[daily_effort_df["Team"] == team]
            .set_index("Date")["Effort"]
            .reindex(all_dates, fill_value=0)
        )
        team_stats[team] = {
            "mean": team_data.mean(),
            "std": team_data.std(),
        }

    # Simulate future efforts
    future_efforts = {}
    for team in teams:
        mu, sigma = team_stats[team]["mean"], team_stats[team]["std"]
        sim_mu = mu * days_remaining
        sim_sigma = np.sqrt(
            days_remaining * (sigma**2) + (days_remaining**2) * ((sigma**2) / n_days)
        )
        future_efforts[team] = np.random.normal(sim_mu, sim_sigma, N_SIMULATIONS)

    final_scores = pd.DataFrame(
        {team: current_totals[team] + future_efforts[team] for team in teams}
    )
    win_probs = (
        final_scores.idxmax(axis=1).value_counts() / N_SIMULATIONS
    ).reset_index()
    win_probs.columns = ["Team", "Probability"]
    return win_probs


# --- Render Functions ---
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

    # Build month header labels aligned to the week column where each month begins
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
        color=alt.Color("Team:N", scale=_team_color_scale(), legend=None),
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
        color=alt.Color("Team:N", scale=_team_color_scale(), legend=None),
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

    if days_remaining > 0:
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
                    scale=_team_color_scale(),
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
    st.subheader("Effort")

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
                color=alt.Color("Team:N", scale=_team_color_scale()),
                tooltip=shared_tooltip,
            )
        )
        final_chart = (area_team1 + area_team2 + team_line_chart).properties(height=230)
    else:
        team_line_chart = (
            alt.Chart(team_daily)
            .mark_line(point=True)
            .encode(
                x=alt.X("Date:T", title=None),
                y=alt.Y("Cumulative Effort:Q", title="Effort"),
                color=alt.Color("Team:N", scale=_team_color_scale()),
                tooltip=["Date", "Team", "Cumulative Effort"],
            )
        )
        final_chart = team_line_chart.properties(height=230)

    st.altair_chart(final_chart, width="stretch")


def _render_standings_chart(stats: pd.DataFrame) -> None:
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
        color=alt.Color("Team:N", scale=_team_color_scale()),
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
        color=alt.Color("Team:N", scale=_team_color_scale(), legend=None),
    )
    # Use alt.Step instead of fixed height for dynamic list sizes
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


def render_individual_records(data: pd.DataFrame) -> None:
    """Render the top single-activity records."""
    if data.empty:
        return

    st.subheader("Single Activity Records")

    # Longest Distance
    max_dist_idx = data["Distance (km)"].idxmax()
    max_dist_row = data.loc[max_dist_idx] if pd.notna(max_dist_idx) else None

    # Highest Elevation
    max_elev_idx = (
        data["Elevation (m)"].idxmax() if "Elevation (m)" in data.columns else None
    )
    max_elev_row = data.loc[max_elev_idx] if pd.notna(max_elev_idx) else None

    # Longest Duration
    max_time_idx = data["Time (min)"].idxmax()
    max_time_row = data.loc[max_time_idx] if pd.notna(max_time_idx) else None

    # Highest Effort
    max_effort_idx = data["Effort"].idxmax()
    max_effort_row = data.loc[max_effort_idx] if pd.notna(max_effort_idx) else None

    records = [
        (
            "Longest Distance",
            max_dist_row,
            (
                f"{max_dist_row['Distance (km)']:.1f} km"
                if max_dist_row is not None
                else None
            ),
            True,
        ),
        (
            "Most Elevation Gain",
            max_elev_row,
            (
                f"{int(max_elev_row['Elevation (m)'])} m"
                if max_elev_row is not None
                and pd.notna(max_elev_row.get("Elevation (m)"))
                else None
            ),
            max_elev_row is not None and pd.notna(max_elev_row.get("Elevation (m)")),
        ),
        (
            "Longest Duration",
            max_time_row,
            (
                f"{int(max_time_row['Time (min)'])} min"
                if max_time_row is not None
                else None
            ),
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


def render_head_to_head_comparison(data: pd.DataFrame) -> None:
    """Render a head-to-head comparison of two selected athletes."""
    st.subheader("Head-to-Head Comparison")

    if data.empty:
        st.info("No data available.")
        return

    athletes = sorted(data["Name"].unique())
    if len(athletes) < 2:
        st.info("Need at least two athletes for comparison.")
        return

    sel_col1, sel_col2 = st.columns(2)
    with sel_col1:
        athlete1 = st.selectbox("Athlete 1", athletes, index=0)
    with sel_col2:
        athlete2 = st.selectbox("Athlete 2", athletes, index=min(1, len(athletes) - 1))

    if athlete1 == athlete2:
        st.warning("Please select two different athletes.")
        return

    a1_data = data[data["Name"] == athlete1]
    a2_data = data[data["Name"] == athlete2]

    stat_defs = [
        ("Distance (km)", "Distance (km)"),
        ("Effort", "Effort"),
        ("Time (min)", "Time (min)"),
        ("Activities", None),
    ]
    if "Elevation (m)" in data.columns:
        stat_defs.append(("Elevation (m)", "Elevation (m)"))

    rows = []
    for label, col in stat_defs:
        if col is not None:
            a1_val = float(a1_data[col].sum()) if not a1_data.empty else 0.0
            a2_val = float(a2_data[col].sum()) if not a2_data.empty else 0.0
        else:
            a1_val = float(len(a1_data))
            a2_val = float(len(a2_data))

        max_val = max(a1_val, a2_val, 1.0)
        rows.append(
            {
                "Stat": label,
                "Athlete": athlete1,
                "Value": a1_val,
                "Pct": a1_val / max_val,
            }
        )
        rows.append(
            {
                "Stat": label,
                "Athlete": athlete2,
                "Value": a2_val,
                "Pct": a2_val / max_val,
            }
        )

    chart_df = pd.DataFrame(rows)
    stat_order = [s[0] for s in stat_defs]

    bar = (
        alt.Chart(chart_df)
        .mark_bar(cornerRadiusEnd=4)
        .encode(
            x=alt.X("Pct:Q", axis=None, scale=alt.Scale(domain=[0, 1.25])),
            y=alt.Y(
                "Stat:N",
                sort=stat_order,
                title=None,
                axis=alt.Axis(
                    labelFontSize=12, labelFontWeight="bold", tickSize=0, domain=False
                ),
            ),
            yOffset=alt.YOffset("Athlete:N"),
            color=alt.Color("Athlete:N", legend=alt.Legend(orient="top")),
            tooltip=[
                alt.Tooltip("Athlete:N"),
                alt.Tooltip("Stat:N"),
                alt.Tooltip("Value:Q", format=",.1f"),
            ],
        )
    )

    text = bar.mark_text(
        align="left", baseline="middle", dx=5, fontWeight="bold", fontSize=11
    ).encode(text=alt.Text("Value:Q", format=",.1f"))

    st.altair_chart(
        (bar + text).properties(height=alt.Step(25)),
        width="stretch",
    )


def render_individual_effort_chart(data: pd.DataFrame) -> None:
    """Render the cumulative individual effort line chart with padded zero-days."""
    st.subheader("Effort Tracking")

    if data.empty:
        st.info("No data available.")
        return

    # Create a continuous daily timeline for all athletes
    min_date = data["Date"].min()
    max_date = data["Date"].max()
    all_dates = pd.date_range(min_date, max_date)
    names = data["Name"].unique()

    # Reindex to ensure every person has a 0 effort entry for days they didn't train
    multi_idx = pd.MultiIndex.from_product([all_dates, names], names=["Date", "Name"])

    # Sum total effort per day per person
    daily_effort = data.groupby(["Date", "Name"])["Effort"].sum().reset_index()
    daily_effort = daily_effort.set_index(["Date", "Name"])

    # Pad out the missing days with zeros
    full_daily_effort = daily_effort.reindex(multi_idx, fill_value=0).reset_index()

    # Compute statistically accurate cumulative sum per person
    full_daily_effort = full_daily_effort.sort_values(["Name", "Date"])
    full_daily_effort["Cumulative Effort"] = full_daily_effort.groupby("Name")[
        "Effort"
    ].cumsum()

    # Plot the accurate cumulative tracking chart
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
    )

    st.altair_chart(line_chart, width="stretch")


def render_activity_feed(data: pd.DataFrame) -> None:
    """Render the activity feed table."""
    st.header("Activities")
    st.caption(f"{len(data):,} activities")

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


def render_sidebar(df: pd.DataFrame, today: datetime.date) -> tuple:
    """Render sidebar filters and return filter values."""
    st.sidebar.header("Filters")

    # --- Data Refresh & Reset Controls ---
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

    # --- Date Range Filter ---
    min_date, max_date = df["Date"].min(), df["Date"].max()
    lower_bound = min_date.date()
    upper_bound = max(max_date.date(), today)

    # Initialize date filter state
    if "filter_date_preset" not in st.session_state:
        st.session_state["filter_date_preset"] = "All Time"

    with st.sidebar.expander("Date Range", expanded=True):
        # Quick date presets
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

        # Get preset dates, clamped safely to bounds so start <= end even on day 1 of a month
        preset_start, preset_end = date_presets[selected_preset]
        preset_end = min(max(preset_end, lower_bound), upper_bound)
        preset_start = min(max(preset_start, lower_bound), preset_end)

        # Custom date input (updates based on preset)
        date_range = st.date_input(
            "Custom Range",
            value=(preset_start, preset_end),
            min_value=lower_bound,
            max_value=upper_bound,
            label_visibility="collapsed",
        )

    # --- Team Filter ---
    all_teams = sorted(df["Team"].unique())

    if "filter_teams" not in st.session_state:
        st.session_state["filter_teams"] = all_teams

    with st.sidebar.expander("Teams", expanded=True):
        col_all, col_clear = st.columns(2)
        with col_all:
            if st.button("Select All", key="teams_all", width="stretch"):
                st.session_state["filter_teams"] = all_teams
                st.rerun()
        with col_clear:
            if st.button("Clear", key="teams_clear", width="stretch"):
                st.session_state["filter_teams"] = []
                st.rerun()

        selected_teams = st.pills(
            "Teams",
            all_teams,
            selection_mode="multi",
            key="filter_teams",
            label_visibility="collapsed",
        )

    # --- Activity Type Filter ---
    all_types = sorted(df["Type"].unique())

    if "filter_types" not in st.session_state:
        st.session_state["filter_types"] = all_types

    with st.sidebar.expander("Activity Type", expanded=True):
        col_all, col_clear = st.columns(2)
        with col_all:
            if st.button("Select All", key="types_all", width="stretch"):
                st.session_state["filter_types"] = all_types
                st.rerun()
        with col_clear:
            if st.button("Clear", key="types_clear", width="stretch"):
                st.session_state["filter_types"] = []
                st.rerun()

        selected_types = st.pills(
            "Types",
            all_types,
            selection_mode="multi",
            key="filter_types",
            label_visibility="collapsed",
        )

    # --- Competitors Filter ---
    all_names = sorted(df["Name"].unique())

    if "filter_names" not in st.session_state:
        st.session_state["filter_names"] = all_names

    with st.sidebar.expander("Competitors", expanded=True):
        col_all, col_clear = st.columns(2)
        with col_all:
            if st.button("Select All", key="names_all", width="stretch"):
                st.session_state["filter_names"] = all_names
                st.rerun()
        with col_clear:
            if st.button("Clear", key="names_clear", width="stretch"):
                st.session_state["filter_names"] = []
                st.rerun()

        selected_names = st.pills(
            "Competitors",
            all_names,
            selection_mode="multi",
            key="filter_names",
            label_visibility="collapsed",
        )

    return date_range, selected_teams, selected_types, selected_names


def apply_filters(
    df: pd.DataFrame,
    date_range: tuple,
    selected_teams: list,
    selected_types: list,
    selected_names: list,
) -> tuple:
    """Apply filters to the dataframe and return filtered + history dataframes."""
    categorical_mask = (
        df["Team"].isin(selected_teams)
        & df["Type"].isin(selected_types)
        & df["Name"].isin(selected_names)
    )

    if len(date_range) == 2:
        start_date, end_date = date_range
        date_mask = (df["Date"].dt.date >= start_date) & (
            df["Date"].dt.date <= end_date
        )
        filtered_df = df[date_mask & categorical_mask]
    else:
        filtered_df = df[categorical_mask]

    # History uses categorical filters only (ignores date range)
    history_df = df[categorical_mask].copy()

    return filtered_df, history_df


# --- Main Application ---
def main():
    """Main application entry point."""
    # Data Loading
    df = load_data()
    if df.empty:
        st.stop()

    df["Month"] = df["Date"].dt.strftime("%Y-%m")
    today = get_nz_today()
    current_month = today.strftime("%Y-%m")

    # Sidebar Filters
    date_range, selected_teams, selected_types, selected_names = render_sidebar(
        df, today
    )
    filtered_df, history_df = apply_filters(
        df, date_range, selected_teams, selected_types, selected_names
    )
    is_full_group = (
        len(selected_teams) == df["Team"].nunique()
        and len(selected_types) == df["Type"].nunique()
        and len(selected_names) == df["Name"].nunique()
    )

    # Main Dashboard Header
    st.title("Sleep Comp Fitness Comp")

    if len(date_range) == 2:
        st.markdown(
            f"*Tracking activities from **{date_range[0]}** to **{date_range[1]}***"
        )

    display_metrics(filtered_df)
    st.divider()

    # Group Section
    st.header("Group")
    render_activity_heatmap(filtered_df, date_range, today)

    col_group_effort, col_goal_progress = st.columns(2)
    with col_group_effort:
        render_group_effort_chart(filtered_df, date_range, is_full_group, today)
    with col_goal_progress:
        render_goal_progress(df, today)

    st.divider()

    # Team Section
    st.header("Team")
    col_team_stats, col_win_prob = st.columns(2)

    with col_team_stats:
        render_team_standings(filtered_df, history_df, today, current_month)

    with col_win_prob:
        render_win_probability(df, today)

    render_team_effort_chart(filtered_df)
    st.divider()

    # Individual Section
    st.header("Individual")
    render_individual_standings(filtered_df, history_df, today, current_month)
    render_individual_effort_chart(filtered_df)
    render_individual_records(filtered_df)
    render_head_to_head_comparison(filtered_df)
    st.divider()

    # Activity Feed
    render_activity_feed(filtered_df)


if __name__ == "__main__":
    main()
