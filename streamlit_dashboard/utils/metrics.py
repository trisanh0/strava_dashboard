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
    DISTANCE_LANDMARKS,
    ELEVATION_LANDMARKS,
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


def match_distance_landmark(distance_km: float, min_km: float = 0.0) -> dict:
    """Return the closest distance landmark from Auckland to distance_km."""
    dist = float(distance_km)
    candidates = [lm for lm in DISTANCE_LANDMARKS if lm["km"] >= min_km]
    if not candidates:
        candidates = DISTANCE_LANDMARKS
    best = min(candidates, key=lambda lm: abs(lm["km"] - dist))
    return {
        "name": best["name"],
        "country": best["country"],
        "lat": best["lat"],
        "lon": best["lon"],
        "km": best["km"],
        "diff_km": dist - best["km"],
        "ratio": (dist / best["km"]) if best["km"] > 0 else 0.0,
    }


def match_elevation_landmark(elevation_m: float) -> dict | None:
    """Return the best matching elevation landmark for elevation_m, or None if <= 0."""
    elev = float(elevation_m)
    if elev <= 0:
        return None
    eligible = [(name, m) for name, m in ELEVATION_LANDMARKS if m <= elev]
    name, meters = eligible[-1] if eligible else ELEVATION_LANDMARKS[0]
    return {
        "name": name,
        "meters": meters,
        "multiple": elev / meters,
    }


def get_distance_journey_milestones(distance_km: float) -> dict:
    """Return reached landmarks, current milestone, next stop, and up to 4 spaced waypoints."""
    dist = max(0.0, float(distance_km))
    reached = [dict(lm) for lm in DISTANCE_LANDMARKS if lm["km"] <= dist]
    unreached = [dict(lm) for lm in DISTANCE_LANDMARKS if lm["km"] > dist]

    current = reached[-1] if reached else dict(DISTANCE_LANDMARKS[0])
    if not reached:
        next_stop = dict(DISTANCE_LANDMARKS[1]) if len(DISTANCE_LANDMARKS) > 1 else None
    else:
        next_stop = unreached[0] if unreached else None

    prior = reached[:-1]
    waypoints: list[dict] = []
    if prior and current["km"] > 0:
        preferred = {
            "Wellington",
            "Christchurch",
            "Sydney",
            "Melbourne",
            "Cairns",
            "Perth",
            "Singapore",
            "Tokyo",
            "Bangkok",
            "New Delhi",
        }
        min_gap = current["km"] * 0.14
        used_names: set[str] = set()
        for frac in (0.2, 0.4, 0.6, 0.8):
            target = frac * current["km"]
            candidates = [
                lm
                for lm in prior
                if lm["name"] not in used_names
                and lm["km"] >= min_gap
                and (current["km"] - lm["km"]) >= min_gap
                and all(abs(lm["km"] - w["km"]) >= min_gap for w in waypoints)
            ]
            if not candidates:
                continue
            pick = min(
                candidates,
                key=lambda lm: (
                    abs(lm["km"] - target)
                    - (current["km"] * 0.06 if lm["name"] in preferred else 0.0)
                ),
            )
            waypoints.append(pick)
            used_names.add(pick["name"])

    return {
        "reached": reached,
        "current": current,
        "next_stop": next_stop,
        "waypoints": waypoints,
    }


def compute_monthly_team_results(year_df: pd.DataFrame, year: int) -> pd.DataFrame:
    """Compute month-by-month team totals, winner, and margin across all 12 months."""
    all_months = [f"{year}-{m:02d}" for m in range(1, 13)]
    teams = sorted(year_df["Team"].unique()) if not year_df.empty else []

    if not year_df.empty and teams:
        monthly = (
            year_df.assign(MonthKey=year_df["Date"].dt.strftime("%Y-%m"))
            .groupby(["MonthKey", "Team"])["Effort"]
            .sum()
            .unstack(fill_value=0.0)
            .reindex(index=all_months, columns=teams, fill_value=0.0)
        )
    else:
        monthly = pd.DataFrame(0.0, index=all_months, columns=teams)

    rows = []
    for month_key in all_months:
        label = datetime.date(year, int(month_key.split("-")[1]), 1).strftime("%b")
        row_vals = monthly.loc[month_key] if teams else pd.Series(dtype=float)
        total_effort = float(row_vals.sum()) if len(row_vals) > 0 else 0.0

        if total_effort <= 0 or len(teams) == 0:
            winner = None
            margin = 0.0
        elif len(teams) == 1:
            winner = teams[0]
            margin = float(row_vals[teams[0]])
        else:
            sorted_vals = row_vals.sort_values(ascending=False)
            top_val = float(sorted_vals.iloc[0])
            second_val = float(sorted_vals.iloc[1])
            if abs(top_val - second_val) < 1e-6:
                winner = "Tie"
                margin = 0.0
            else:
                winner = str(sorted_vals.index[0])
                margin = top_val - second_val

        entry = {
            "Month": month_key,
            "MonthLabel": label,
            "Winner": winner,
            "Margin": round(margin, 1),
            "TotalEffort": round(total_effort, 1),
        }
        for t in teams:
            entry[t] = round(float(row_vals[t]), 1)
        rows.append(entry)

    return pd.DataFrame(rows)


def compute_yearly_podium(year_df: pd.DataFrame) -> dict:
    """Compute team standings, monthly win counts, top 3 podium, and 4th+ standings."""
    if year_df.empty:
        return {
            "teams": pd.DataFrame(),
            "margin": 0.0,
            "monthly_team_wins": {},
            "top3": pd.DataFrame(),
            "rest": pd.DataFrame(),
        }

    year = int(year_df["Date"].dt.year.mode().iloc[0])
    teams_df = (
        year_df.groupby("Team")
        .agg(
            Effort=("Effort", "sum"),
            **{"Distance (km)": ("Distance (km)", "sum")},
            **{"Time (min)": ("Time (min)", "sum")},
            Activities=("Effort", "count"),
        )
        .sort_values("Effort", ascending=False)
        .reset_index()
    )

    margin = (
        float(teams_df.iloc[0]["Effort"] - teams_df.iloc[1]["Effort"])
        if len(teams_df) >= 2
        else float(teams_df.iloc[0]["Effort"])
    )

    monthly_results = compute_monthly_team_results(year_df, year)
    monthly_team_wins = {t: 0 for t in teams_df["Team"]}
    for w in monthly_results["Winner"].dropna():
        if w in monthly_team_wins:
            monthly_team_wins[w] += 1

    indiv_df = (
        year_df.groupby(["Name", "Team"])
        .agg(
            Effort=("Effort", "sum"),
            **{"Distance (km)": ("Distance (km)", "sum")},
            **{"Time (min)": ("Time (min)", "sum")},
            **{"Elevation (m)": ("Elevation (m)", "sum")},
            Activities=("Effort", "count"),
        )
        .reset_index()
        .sort_values(["Effort", "Distance (km)", "Name"], ascending=[False, False, True])
        .reset_index(drop=True)
    )
    indiv_df["Rank"] = indiv_df.index + 1

    return {
        "teams": teams_df,
        "margin": margin,
        "monthly_team_wins": monthly_team_wins,
        "top3": indiv_df.iloc[:3].copy(),
        "rest": indiv_df.iloc[3:].copy(),
    }


def compute_monthly_group_volume(year_df: pd.DataFrame, year: int) -> pd.DataFrame:
    """Return a 12-month Jan-Dec summary of group effort, distance, elevation, time, and sessions."""
    all_months = [f"{year}-{m:02d}" for m in range(1, 13)]
    if year_df.empty:
        agg = pd.DataFrame(
            0.0,
            index=all_months,
            columns=["Effort", "Distance (km)", "Elevation (m)", "Time (min)", "Activities"],
        )
    else:
        agg = (
            year_df.assign(MonthKey=year_df["Date"].dt.strftime("%Y-%m"))
            .groupby("MonthKey")
            .agg(
                Effort=("Effort", "sum"),
                **{"Distance (km)": ("Distance (km)", "sum")},
                **{"Elevation (m)": ("Elevation (m)", "sum")},
                **{"Time (min)": ("Time (min)", "sum")},
                Activities=("Effort", "count"),
            )
            .reindex(all_months, fill_value=0)
        )

    out = agg.reset_index().rename(columns={"index": "Month", "MonthKey": "Month"})
    out["MonthLabel"] = pd.to_datetime(out["Month"] + "-01").dt.strftime("%b")
    max_effort = float(out["Effort"].max()) if not out.empty else 0.0
    out["IsPeak"] = (out["Effort"] == max_effort) & (max_effort > 0)
    return out


def compute_monthly_team_volume(year_df: pd.DataFrame, year: int) -> pd.DataFrame:
    """Return a 12-month Jan-Dec breakdown of effort, distance, and sessions by team."""
    all_months = [f"{year}-{m:02d}" for m in range(1, 13)]
    teams = sorted(year_df["Team"].unique()) if not year_df.empty else []
    if not teams:
        return pd.DataFrame()

    full_idx = pd.MultiIndex.from_product([all_months, teams], names=["Month", "Team"])
    agg = (
        year_df.assign(Month=year_df["Date"].dt.strftime("%Y-%m"))
        .groupby(["Month", "Team"])
        .agg(
            Effort=("Effort", "sum"),
            **{"Distance (km)": ("Distance (km)", "sum")},
            Activities=("Effort", "count"),
        )
        .reindex(full_idx, fill_value=0)
        .reset_index()
    )
    agg["MonthLabel"] = pd.to_datetime(agg["Month"] + "-01").dt.strftime("%b")
    return agg


def compute_team_sport_dna(year_df: pd.DataFrame) -> pd.DataFrame:
    """Return % of team effort per sport (excluding 0-effort sports), ordered by total effort."""
    if year_df.empty:
        return pd.DataFrame()

    positive = year_df[year_df["Effort"] > 0]
    if positive.empty:
        return pd.DataFrame()

    by_sport = (
        positive.groupby(["Team", "Type"])
        .agg(
            Effort=("Effort", "sum"),
            **{"Distance (km)": ("Distance (km)", "sum")},
            Activities=("Effort", "count"),
        )
        .reset_index()
    )
    team_totals = by_sport.groupby("Team")["Effort"].transform("sum")
    by_sport["EffortPct"] = np.where(
        team_totals > 0, (by_sport["Effort"] / team_totals) * 100.0, 0.0
    )
    by_sport["TotalSportEffort"] = by_sport.groupby("Type")["Effort"].transform("sum")
    return by_sport.sort_values(
        ["TotalSportEffort", "Effort"], ascending=[False, False]
    ).reset_index(drop=True)


def compute_monthly_rank_history(year_df: pd.DataFrame, year: int) -> pd.DataFrame:
    """Compute each athlete's cumulative rank (1..N) at the end of every active month."""
    if year_df.empty:
        return pd.DataFrame()

    max_month_num = int(year_df["Date"].dt.month.max())
    months = [f"{year}-{m:02d}" for m in range(1, max_month_num + 1)]
    athletes = (
        year_df.groupby("Name")["Team"]
        .agg(lambda s: s.mode().iloc[0])
        .reset_index()
    )
    names = athletes["Name"].tolist()

    monthly_raw = (
        year_df.assign(MonthKey=year_df["Date"].dt.strftime("%Y-%m"))
        .groupby(["MonthKey", "Name"])[["Effort", "Distance (km)"]]
        .sum()
    )
    full_idx = pd.MultiIndex.from_product([months, names], names=["Month", "Name"])
    grid = monthly_raw.reindex(full_idx, fill_value=0.0).reset_index()
    grid = grid.sort_values(["Name", "Month"])
    grid["CumulativeEffort"] = grid.groupby("Name")["Effort"].cumsum()
    grid["CumulativeDistance"] = grid.groupby("Name")["Distance (km)"].cumsum()

    ranked_frames = []
    for month_key in months:
        sub = grid[grid["Month"] == month_key].copy()
        sub = sub.sort_values(
            ["CumulativeEffort", "CumulativeDistance", "Name"],
            ascending=[False, False, True],
        ).reset_index(drop=True)
        sub["Rank"] = sub.index + 1
        ranked_frames.append(sub)

    ranked = pd.concat(ranked_frames, ignore_index=True).merge(
        athletes, on="Name", how="left"
    )
    ranked = ranked.sort_values(["Name", "Month"]).reset_index(drop=True)
    ranked["PrevRank"] = ranked.groupby("Name")["Rank"].shift(1)
    ranked["RankDelta"] = ranked["PrevRank"] - ranked["Rank"]
    ranked["MonthLabel"] = pd.to_datetime(ranked["Month"] + "-01").dt.strftime("%b")
    ranked["IsFirstMonth"] = ranked["Month"] == months[0]
    ranked["IsFinalMonth"] = ranked["Month"] == months[-1]
    return ranked


def compute_personal_wrapped(
    year_df: pd.DataFrame, athlete: str, year: int
) -> dict:
    """Compute a complete personal Year in Review summary for one athlete."""
    athlete_df = year_df[year_df["Name"] == athlete].copy()
    if athlete_df.empty:
        return {"empty": True}

    leaderboard = (
        year_df.groupby(["Name", "Team"])
        .agg(
            Effort=("Effort", "sum"),
            **{"Distance (km)": ("Distance (km)", "sum")},
        )
        .reset_index()
        .sort_values(["Effort", "Distance (km)", "Name"], ascending=[False, False, True])
        .reset_index(drop=True)
    )
    total_athletes = len(leaderboard)
    rank_idx = int(leaderboard.index[leaderboard["Name"] == athlete][0])
    rank = rank_idx + 1

    team = str(athlete_df["Team"].mode().iloc[0])
    effort = float(athlete_df["Effort"].sum())
    distance = float(athlete_df["Distance (km)"].sum())
    elevation = float(athlete_df["Elevation (m)"].sum())
    time_min = float(athlete_df["Time (min)"].sum())
    activities = len(athlete_df)

    team_effort = float(year_df[year_df["Team"] == team]["Effort"].sum())
    team_share_pct = (effort / team_effort * 100.0) if team_effort > 0 else 0.0

    group_dist = float(year_df["Distance (km)"].sum())
    group_dist_share_pct = (distance / group_dist * 100.0) if group_dist > 0 else 0.0

    streaks = compute_streaks(
        athlete_df["Date"], datetime.date(year, 12, 31)
    )

    sport_agg = (
        athlete_df.groupby("Type")
        .agg(Effort=("Effort", "sum"), Activities=("Effort", "count"))
        .reset_index()
    )
    if effort > 0:
        top_sport = sport_agg.sort_values(
            ["Effort", "Activities"], ascending=[False, False]
        ).iloc[0]
        sport_pct = float(top_sport["Effort"]) / effort * 100.0
    else:
        top_sport = sport_agg.sort_values("Activities", ascending=False).iloc[0]
        sport_pct = float(top_sport["Activities"]) / activities * 100.0

    signature_sport = {
        "type": str(top_sport["Type"]),
        "pct": sport_pct,
        "effort": float(top_sport["Effort"]),
        "activities": int(top_sport["Activities"]),
    }

    all_months = [f"{year}-{m:02d}" for m in range(1, 13)]
    monthly_series = (
        athlete_df.assign(MonthKey=athlete_df["Date"].dt.strftime("%Y-%m"))
        .groupby("MonthKey")["Effort"]
        .sum()
        .reindex(all_months, fill_value=0.0)
    )
    monthly_effort = [
        (datetime.date(year, int(m.split("-")[1]), 1).strftime("%b"), float(val))
        for m, val in monthly_series.items()
    ]
    if effort > 0:
        peak_month_key = str(monthly_series.idxmax())
        peak_month_val = float(monthly_series.max())
    else:
        monthly_counts = (
            athlete_df.assign(MonthKey=athlete_df["Date"].dt.strftime("%Y-%m"))
            .groupby("MonthKey")["Effort"]
            .count()
            .reindex(all_months, fill_value=0)
        )
        peak_month_key = str(monthly_counts.idxmax())
        peak_month_val = float(monthly_series[peak_month_key])

    peak_month = {
        "label": datetime.date(year, int(peak_month_key.split("-")[1]), 1).strftime("%B"),
        "short_label": datetime.date(year, int(peak_month_key.split("-")[1]), 1).strftime("%b"),
        "effort": peak_month_val,
    }

    day_counts = athlete_df["Date"].dt.day_name().value_counts()
    fav_day = str(day_counts.index[0])
    fav_day_count = int(day_counts.iloc[0])
    favorite_day = {
        "day": fav_day,
        "count": fav_day_count,
        "pct": (fav_day_count / activities * 100.0) if activities > 0 else 0.0,
    }

    closest_rival = None
    if total_athletes >= 2:
        others = leaderboard[leaderboard["Name"] != athlete].copy()
        others["AbsGap"] = (others["Effort"] - effort).abs()
        rival_row = others.sort_values(["AbsGap", "Effort"], ascending=[True, False]).iloc[0]
        closest_rival = {
            "name": str(rival_row["Name"]),
            "team": str(rival_row["Team"]),
            "gap": effort - float(rival_row["Effort"]),
        }

    return {
        "empty": False,
        "name": athlete,
        "team": team,
        "year": year,
        "rank": rank,
        "total_athletes": total_athletes,
        "effort": effort,
        "distance": distance,
        "elevation": elevation,
        "time_min": time_min,
        "activities": activities,
        "active_days": streaks["active_days"],
        "active_weeks": streaks["active_weeks"],
        "longest_week_streak": streaks["longest_week_streak"],
        "team_share_pct": team_share_pct,
        "group_dist_share_pct": group_dist_share_pct,
        "signature_sport": signature_sport,
        "peak_month": peak_month,
        "favorite_day": favorite_day,
        "closest_rival": closest_rival,
        "monthly_effort": monthly_effort,
        "distance_landmark": match_distance_landmark(distance),
        "elevation_landmark": match_elevation_landmark(elevation),
    }
