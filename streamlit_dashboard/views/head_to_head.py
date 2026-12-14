"""
Head-to-Head tab view ("Tale of the Tape"): monthly W-L record, 2-athlete race, totals, and per-session averages.
"""

import datetime

import altair as alt
import numpy as np
import pandas as pd
import streamlit as st

from config import TEAM_COLORS
from utils.metrics import compute_h2h_monthly_record


def _h2h_colors(a1_team: str, a2_team: str) -> tuple[str, str]:
    """Choose two distinct high-contrast colors even when both athletes share a team."""
    if a1_team != a2_team:
        return (
            TEAM_COLORS.get(a1_team, "#1f77b4"),
            TEAM_COLORS.get(a2_team, "#ff7f0e"),
        )
    if a1_team == "Ravi":
        return "#1f77b4", "#e15759"
    return "#ff7f0e", "#2563eb"


def _render_h2h_race_chart(
    scope_df: pd.DataFrame,
    athlete1: str,
    athlete2: str,
    color1: str,
    color2: str,
    date_range: tuple,
    today: datetime.date,
) -> None:
    """Render a clean 2-athlete cumulative effort race chart with crossover shading."""
    st.subheader("Cumulative Effort Race")

    sub = scope_df[scope_df["Name"].isin([athlete1, athlete2])].copy()
    if sub.empty:
        st.info("No activities found for either athlete.")
        return

    sub["CalDate"] = sub["Date"].dt.normalize()
    data_min = sub["CalDate"].min().date()
    data_max = sub["CalDate"].max().date()

    if len(date_range) == 2:
        win_start = date_range[0]
        win_end = min(date_range[1], max(today, data_max))
        if win_end < win_start:
            win_end = date_range[1]
    else:
        win_start, win_end = data_min, data_max

    all_dates = pd.date_range(win_start, win_end, freq="D")

    daily_piv = (
        sub.groupby(["CalDate", "Name"])["Effort"]
        .sum()
        .unstack(fill_value=0.0)
        .reindex(index=all_dates, columns=[athlete1, athlete2], fill_value=0.0)
    )
    cum_piv = daily_piv.cumsum().reset_index().rename(columns={"index": "Date"})
    cum_piv["Gap"] = (cum_piv[athlete1] - cum_piv[athlete2]).abs()
    cum_piv["Upper"] = np.maximum(cum_piv[athlete1], cum_piv[athlete2])

    long_df = cum_piv.melt(
        id_vars=["Date", athlete1, athlete2, "Gap"],
        value_vars=[athlete1, athlete2],
        var_name="Athlete",
        value_name="Cumulative Effort",
    )

    color_scale = alt.Scale(domain=[athlete1, athlete2], range=[color1, color2])
    shared_tooltip = [
        alt.Tooltip("Date:T", format="%Y-%m-%d"),
        alt.Tooltip(f"{athlete1}:Q", format=".1f", title=f"{athlete1} Effort"),
        alt.Tooltip(f"{athlete2}:Q", format=".1f", title=f"{athlete2} Effort"),
        alt.Tooltip("Gap:Q", format=".1f", title="Gap"),
    ]

    area_1 = (
        alt.Chart(cum_piv)
        .mark_area(opacity=0.18, color=color1, interpolate="step-after")
        .encode(
            x=alt.X("Date:T", title=None),
            y=alt.Y(f"{athlete2}:Q", title="Cumulative Effort"),
            y2=alt.Y2("Upper:Q"),
            tooltip=shared_tooltip,
        )
    )
    area_2 = (
        alt.Chart(cum_piv)
        .mark_area(opacity=0.18, color=color2, interpolate="step-after")
        .encode(
            x=alt.X("Date:T", title=None),
            y=alt.Y(f"{athlete1}:Q", title="Cumulative Effort"),
            y2=alt.Y2("Upper:Q"),
            tooltip=shared_tooltip,
        )
    )
    lines = (
        alt.Chart(long_df)
        .mark_line(interpolate="step-after", strokeWidth=2.5)
        .encode(
            x=alt.X("Date:T", title=None),
            y=alt.Y("Cumulative Effort:Q", title="Cumulative Effort"),
            color=alt.Color(
                "Athlete:N",
                scale=color_scale,
                legend=alt.Legend(orient="top"),
            ),
            tooltip=shared_tooltip,
        )
    )

    st.altair_chart((area_1 + area_2 + lines).properties(height=270), width="stretch")


def _render_totals_bar_chart(
    a1_data: pd.DataFrame,
    a2_data: pd.DataFrame,
    athlete1: str,
    athlete2: str,
    color1: str,
    color2: str,
) -> None:
    """Render normalized grouped horizontal bars comparing cumulative totals."""
    st.subheader("Cumulative Totals")

    stat_defs = [
        ("Effort", "Effort"),
        ("Distance (km)", "Distance (km)"),
        ("Time (min)", "Time (min)"),
        ("Activities", None),
        ("Elevation (m)", "Elevation (m)"),
    ]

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
            {"Stat": label, "Athlete": athlete1, "Value": a1_val, "Pct": a1_val / max_val}
        )
        rows.append(
            {"Stat": label, "Athlete": athlete2, "Value": a2_val, "Pct": a2_val / max_val}
        )

    chart_df = pd.DataFrame(rows)
    stat_order = [s[0] for s in stat_defs]
    color_scale = alt.Scale(domain=[athlete1, athlete2], range=[color1, color2])

    base = alt.Chart(chart_df).encode(
        x=alt.X("Pct:Q", axis=None, scale=alt.Scale(domain=[0, 1.28])),
        y=alt.Y(
            "Stat:N",
            sort=stat_order,
            scale=alt.Scale(domain=stat_order),
            title=None,
            axis=alt.Axis(labelFontSize=12, labelFontWeight="bold", tickSize=0, domain=False),
        ),
        yOffset=alt.YOffset("Athlete:N", sort=[athlete1, athlete2]),
        color=alt.Color(
            "Athlete:N",
            scale=color_scale,
            legend=alt.Legend(orient="top"),
        ),
    )
    bar = base.mark_bar(cornerRadiusEnd=4).encode(
        tooltip=[
            alt.Tooltip("Athlete:N"),
            alt.Tooltip("Stat:N"),
            alt.Tooltip("Value:Q", format=",.1f"),
        ]
    )
    text = base.mark_text(
        align="left", baseline="middle", dx=5, fontWeight="bold", fontSize=11
    ).encode(text=alt.Text("Value:Q", format=",.1f"))

    st.altair_chart((bar + text).properties(height=alt.Step(26)), width="stretch")


def _render_per_session_averages(
    a1_data: pd.DataFrame,
    a2_data: pd.DataFrame,
    athlete1: str,
    athlete2: str,
) -> None:
    """Render a side-by-side table of per-activity averages."""
    st.subheader("Per-Activity Averages")

    n1, n2 = len(a1_data), len(a2_data)
    metrics = [
        ("Avg Effort / Session", "Effort", "{:.2f}"),
        ("Avg Distance (km)", "Distance (km)", "{:.2f}"),
        ("Avg Duration (min)", "Time (min)", "{:.1f}"),
        ("Avg Elevation (m)", "Elevation (m)", "{:.0f}"),
    ]

    rows = []
    for label, col, fmt in metrics:
        v1 = float(a1_data[col].mean()) if n1 > 0 and col in a1_data.columns else 0.0
        v2 = float(a2_data[col].mean()) if n2 > 0 and col in a2_data.columns else 0.0
        if abs(v1 - v2) < 1e-4:
            edge = "Even"
        elif v1 > v2:
            edge = f"{athlete1} (+{fmt.format(v1 - v2)})"
        else:
            edge = f"{athlete2} (+{fmt.format(v2 - v1)})"
        rows.append(
            {
                "Metric": label,
                athlete1: fmt.format(v1),
                athlete2: fmt.format(v2),
                "Edge": edge,
            }
        )

    st.dataframe(pd.DataFrame(rows), width="stretch", hide_index=True)


def render_head_to_head_tab(
    athlete_scope_df: pd.DataFrame,
    date_range: tuple,
    today: datetime.date,
) -> None:
    """Render the dedicated Head-to-Head ('Tale of the Tape') tab."""
    st.caption(
        "Uses Date Range & Activity Type filters (ignores Team & Competitor filters so you can match up any two athletes)."
    )

    if athlete_scope_df.empty:
        st.info("No activities for the selected Date Range and Activity Type filters.")
        return

    ranked_athletes = (
        athlete_scope_df.groupby("Name")["Effort"]
        .sum()
        .sort_values(ascending=False)
        .index.tolist()
    )
    if len(ranked_athletes) < 2:
        st.info("Need at least two active athletes in this filter window for a matchup.")
        return

    sel_col1, sel_col2 = st.columns(2)
    with sel_col1:
        athlete1 = st.selectbox(
            "Athlete 1", ranked_athletes, index=0, key="h2h_athlete_1"
        )
    with sel_col2:
        athlete2 = st.selectbox(
            "Athlete 2",
            ranked_athletes,
            index=min(1, len(ranked_athletes) - 1),
            key="h2h_athlete_2",
        )

    if athlete1 == athlete2:
        st.warning("Select two different athletes to compare.")
        return

    a1_data = athlete_scope_df[athlete_scope_df["Name"] == athlete1]
    a2_data = athlete_scope_df[athlete_scope_df["Name"] == athlete2]
    a1_team = a1_data["Team"].mode().iloc[0]
    a2_team = a2_data["Team"].mode().iloc[0]
    color1, color2 = _h2h_colors(a1_team, a2_team)

    a1_eff = float(a1_data["Effort"].sum())
    a2_eff = float(a2_data["Effort"].sum())
    diff = abs(a1_eff - a2_eff)
    leader = "Tied" if diff < 0.05 else (athlete1 if a1_eff > a2_eff else athlete2)

    monthly = compute_h2h_monthly_record(athlete_scope_df, athlete1, athlete2)
    tie_suffix = f" ({monthly['ties']} tied)" if monthly["ties"] > 0 else ""

    c1, c2, c3 = st.columns(3)
    with c1:
        with st.container(border=True):
            st.metric(
                "Effort Lead",
                "Even" if leader == "Tied" else f"{leader} +{diff:,.1f}",
                f"{athlete1}: {a1_eff:,.1f} vs {athlete2}: {a2_eff:,.1f}",
                delta_color="off",
            )
    with c2:
        with st.container(border=True):
            st.metric(
                "Monthly Record",
                f"{monthly['a1_wins']}–{monthly['a2_wins']}{tie_suffix}",
                f"{athlete1} vs {athlete2} across active months",
                delta_color="off",
            )
    with c3:
        with st.container(border=True):
            st.metric(
                "Total Sessions",
                f"{len(a1_data)} vs {len(a2_data)}",
                f"Team {a1_team} vs Team {a2_team}",
                delta_color="off",
            )

    if not monthly["monthly_df"].empty:
        with st.expander("Month-by-Month Breakdown", expanded=False):
            st.dataframe(monthly["monthly_df"], width="stretch", hide_index=True)

    _render_h2h_race_chart(
        athlete_scope_df, athlete1, athlete2, color1, color2, date_range, today
    )

    col_totals, col_avgs = st.columns(2)
    with col_totals:
        _render_totals_bar_chart(a1_data, a2_data, athlete1, athlete2, color1, color2)
    with col_avgs:
        _render_per_session_averages(a1_data, a2_data, athlete1, athlete2)
