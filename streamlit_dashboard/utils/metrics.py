"""
Pure analytics, streak, ranking, and head-to-head helpers for the dashboard.
"""

import datetime
from zoneinfo import ZoneInfo

import altair as alt
import numpy as np
import pandas as pd

from config import (
    COMPETITION_START_DATE,
    N_SIMULATIONS,
    TEAM_COLORS,
    TIMEZONE,
)


def get_nz_today() -> datetime.date:
    """Return today's date in New Zealand time (Pacific/Auckland)."""
    return datetime.datetime.now(ZoneInfo(TIMEZONE)).date()


def team_color_scale() -> alt.Scale:
    """Return a locked Altair color scale so team colors never flip on filter changes."""
    return alt.Scale(domain=list(TEAM_COLORS.keys()), range=list(TEAM_COLORS.values()))


def format_duration(total_minutes: float) -> str:
    """Format total minutes into a readable 'Xd Yh' or 'Xh Ym' string."""
    hours, minutes = divmod(int(round(total_minutes)), 60)
    days, hours = divmod(hours, 24)
    return f"{days}d {hours}h" if days > 0 else f"{hours}h {minutes}m"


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
            "Effort": round(float(winner[value_col]), 1),
        }
        if "Name" in group_cols:
            entry["Team"] = winner["Team"]
        results.append(entry)
    return pd.DataFrame(results)


def compute_streaks(dates_series: pd.Series, today: datetime.date) -> dict:
    """Compute daily and Monday-aligned weekly active streaks for an athlete."""
    if dates_series.empty:
        return {
            "current_day_streak": 0,
            "longest_day_streak": 0,
            "current_week_streak": 0,
            "longest_week_streak": 0,
            "active_days": 0,
            "active_weeks": 0,
        }

    normalized = pd.to_datetime(dates_series).dt.normalize()
    unique_days = sorted(normalized.unique())
    day_dates = [d.date() for d in unique_days]

    longest_day = 1
    run = 1
    for i in range(1, len(day_dates)):
        if (day_dates[i] - day_dates[i - 1]).days == 1:
            run += 1
            longest_day = max(longest_day, run)
        else:
            run = 1

    current_day = run if (today - day_dates[-1]).days <= 1 else 0

    week_starts = sorted(
        {d - datetime.timedelta(days=d.weekday()) for d in day_dates}
    )
    longest_week = 1
    w_run = 1
    for i in range(1, len(week_starts)):
        if (week_starts[i] - week_starts[i - 1]).days == 7:
            w_run += 1
            longest_week = max(longest_week, w_run)
        else:
            w_run = 1

    this_week_monday = today - datetime.timedelta(days=today.weekday())
    current_week = w_run if (this_week_monday - week_starts[-1]).days <= 7 else 0

    return {
        "current_day_streak": int(current_day),
        "longest_day_streak": int(longest_day),
        "current_week_streak": int(current_week),
        "longest_week_streak": int(longest_week),
        "active_days": len(day_dates),
        "active_weeks": len(week_starts),
    }


def compute_athlete_profile(
    scope_df: pd.DataFrame, athlete: str, today: datetime.date
) -> dict:
    """Compute rank, team contribution, streaks, monthly breakdown, sport mix, and PRs."""
    athlete_df = scope_df[scope_df["Name"] == athlete]
    if athlete_df.empty:
        return {"empty": True}

    leaderboard = (
        scope_df.groupby("Name")["Effort"]
        .sum()
        .sort_values(ascending=False)
        .reset_index()
    )
    total_athletes = len(leaderboard)
    rank = int(leaderboard.index[leaderboard["Name"] == athlete][0]) + 1

    team = athlete_df["Team"].mode().iloc[0]
    athlete_effort = float(athlete_df["Effort"].sum())
    team_effort = float(scope_df[scope_df["Team"] == team]["Effort"].sum())
    team_share_pct = (athlete_effort / team_effort * 100.0) if team_effort > 0 else 0.0

    years = sorted(scope_df["Date"].dt.year.unique())
    if len(years) == 1:
        year = int(years[0])
        all_months = [f"{year}-{m:02d}" for m in range(1, 13)]
    else:
        min_m = scope_df["Date"].min().to_period("M")
        max_m = scope_df["Date"].max().to_period("M")
        all_months = [str(p) for p in pd.period_range(min_m, max_m, freq="M")]

    monthly_agg = (
        athlete_df.groupby("Month")
        .agg(
            Effort=("Effort", "sum"),
            Distance=("Distance (km)", "sum"),
            Activities=("Effort", "count"),
        )
        .reindex(all_months, fill_value=0)
        .reset_index()
        .rename(columns={"index": "Month"})
    )
    monthly_agg["MonthLabel"] = pd.to_datetime(
        monthly_agg["Month"] + "-01"
    ).dt.strftime("%b" if len(years) == 1 else "%b '%y")

    sport_mix = (
        athlete_df.groupby("Type")
        .agg(
            Effort=("Effort", "sum"),
            Distance=("Distance (km)", "sum"),
            Activities=("Effort", "count"),
            Time=("Time (min)", "sum"),
        )
        .sort_values("Effort", ascending=False)
        .reset_index()
    )
    sport_mix["EffortPct"] = (
        (sport_mix["Effort"] / athlete_effort * 100.0) if athlete_effort > 0 else 0.0
    )

    streaks = compute_streaks(athlete_df["Date"], today)

    prs = {}
    for key, col in [
        ("distance", "Distance (km)"),
        ("elevation", "Elevation (m)"),
        ("time", "Time (min)"),
        ("effort", "Effort"),
    ]:
        if col in athlete_df.columns and not athlete_df[col].isna().all():
            idx = athlete_df[col].idxmax()
            row = athlete_df.loc[idx]
            prs[key] = {
                "value": float(row[col]),
                "date": row["Date"],
                "type": row["Type"],
            }
        else:
            prs[key] = None

    return {
        "empty": False,
        "name": athlete,
        "team": team,
        "rank": rank,
        "total_athletes": total_athletes,
        "effort": athlete_effort,
        "distance": float(athlete_df["Distance (km)"].sum()),
        "elevation": float(athlete_df["Elevation (m)"].sum()),
        "time_min": float(athlete_df["Time (min)"].sum()),
        "activities": len(athlete_df),
        "team_share_pct": team_share_pct,
        "streaks": streaks,
        "monthly": monthly_agg,
        "sport_mix": sport_mix,
        "prs": prs,
    }


def compute_h2h_monthly_record(
    scope_df: pd.DataFrame, athlete1: str, athlete2: str
) -> dict:
    """Compute month-by-month win/loss/tie record between two athletes."""
    sub = scope_df[scope_df["Name"].isin([athlete1, athlete2])]
    if sub.empty:
        return {"a1_wins": 0, "a2_wins": 0, "ties": 0, "monthly_df": pd.DataFrame()}

    piv = (
        sub.groupby(["Month", "Name"])["Effort"]
        .sum()
        .unstack(fill_value=0.0)
        .reindex(columns=[athlete1, athlete2], fill_value=0.0)
        .sort_index()
    )

    a1_wins = 0
    a2_wins = 0
    ties = 0
    rows = []
    for month, row in piv.iterrows():
        v1, v2 = float(row[athlete1]), float(row[athlete2])
        if abs(v1 - v2) < 1e-6:
            winner = "Tie"
            ties += 1
        elif v1 > v2:
            winner = athlete1
            a1_wins += 1
        else:
            winner = athlete2
            a2_wins += 1

        month_label = pd.to_datetime(month + "-01").strftime("%b %Y")
        rows.append(
            {
                "Month": month_label,
                "MonthKey": month,
                athlete1: round(v1, 1),
                athlete2: round(v2, 1),
                "Margin": round(abs(v1 - v2), 1),
                "Winner": winner,
            }
        )

    monthly_df = pd.DataFrame(rows).sort_values("MonthKey", ascending=False)
    return {
        "a1_wins": a1_wins,
        "a2_wins": a2_wins,
        "ties": ties,
        "monthly_df": monthly_df.drop(columns=["MonthKey"]),
    }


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
