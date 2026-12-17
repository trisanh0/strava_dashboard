"""
Year in Review tab view: Group Recap (podium, tangible scale visuals, season story)
and My Year (personal Wrapped summary card + SVG export).
"""

import datetime
import html
import math

import altair as alt
import pandas as pd
import pydeck as pdk
import streamlit as st

from config import AUCKLAND_COORDS, EVEREST_HEIGHT_M, TEAM_COLORS
from utils.metrics import (
    compute_yearly_podium,
    format_duration,
    match_distance_landmark,
    team_color_scale,
)

CARTO_VOYAGER_STYLE = "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json"


def _clip_polygon_bottom(
    points: list[tuple[float, float]], y_cut: float
) -> list[tuple[float, float]]:
    """Clip a 2D polygon to keep the region with y >= y_cut (SVG y increases downward)."""
    if not points:
        return []
    clipped: list[tuple[float, float]] = []
    n = len(points)
    for i in range(n):
        x1, y1 = points[i]
        x2, y2 = points[(i + 1) % n]
        in1 = y1 >= y_cut
        in2 = y2 >= y_cut
        if in1 and in2:
            clipped.append((x2, y2))
        elif in1 and not in2:
            t = (y_cut - y1) / (y2 - y1) if y2 != y1 else 0.0
            clipped.append((x1 + t * (x2 - x1), y_cut))
        elif not in1 and in2:
            t = (y_cut - y1) / (y2 - y1) if y2 != y1 else 0.0
            clipped.append((x1 + t * (x2 - x1), y_cut))
            clipped.append((x2, y2))
    return clipped


def _render_podium_section(year_df: pd.DataFrame, year: int) -> None:
    """Render the Team Winner scorecard, stepped 2nd-1st-3rd podium, and 4th+ bar chart."""
    podium = compute_yearly_podium(year_df)
    teams_df = podium["teams"]
    top3 = podium["top3"]
    rest = podium["rest"]

    if teams_df.empty:
        st.info(f"No activities recorded for {year}.")
        return

    # --- Team Winner Scorecard ---
    monthly_wins = podium["monthly_team_wins"]
    margin = podium["margin"]
    t1 = teams_df.iloc[0]
    t1_name = str(t1["Team"])
    t1_color = TEAM_COLORS.get(t1_name, "#1f77b4")

    if len(teams_df) >= 2:
        t2 = teams_df.iloc[1]
        t2_name = str(t2["Team"])
        t2_color = TEAM_COLORS.get(t2_name, "#ff7f0e")
        is_tie = margin < 0.05
        headline = "Tied Finish" if is_tie else f"Team {html.escape(t1_name)}"
        sub_badge = (
            "Dead heat"
            if is_tie
            else (
                f"+{margin:,.1f} effort · "
                f"{monthly_wins.get(t1_name, 0)}–{monthly_wins.get(t2_name, 0)} months"
            )
        )
        team_rows_html = f"""
        <div class="yir-team-grid">
          <div class="yir-team-stat" style="border-left: 3px solid {t1_color};">
            <div class="yir-team-label">
              <span class="yir-dot" style="background:{t1_color};"></span>Team {html.escape(t1_name)}
            </div>
            <div class="yir-team-val">{t1['Effort']:,.1f} <span class="yir-unit">effort</span></div>
            <div class="yir-team-sub">{t1['Distance (km)']:,.0f} km · {int(t1['Activities']):,} sessions</div>
          </div>
          <div class="yir-team-stat" style="border-left: 3px solid {t2_color};">
            <div class="yir-team-label">
              <span class="yir-dot" style="background:{t2_color};"></span>Team {html.escape(t2_name)}
            </div>
            <div class="yir-team-val">{t2['Effort']:,.1f} <span class="yir-unit">effort</span></div>
            <div class="yir-team-sub">{t2['Distance (km)']:,.0f} km · {int(t2['Activities']):,} sessions</div>
          </div>
        </div>
        """
    else:
        headline = f"Team {html.escape(t1_name)}"
        sub_badge = f"{t1['Effort']:,.1f} effort"
        team_rows_html = f"""
        <div class="yir-team-grid">
          <div class="yir-team-stat" style="border-left: 3px solid {t1_color};">
            <div class="yir-team-label">
              <span class="yir-dot" style="background:{t1_color};"></span>Team {html.escape(t1_name)}
            </div>
            <div class="yir-team-val">{t1['Effort']:,.1f} <span class="yir-unit">effort</span></div>
            <div class="yir-team-sub">{t1['Distance (km)']:,.0f} km · {int(t1['Activities']):,} sessions</div>
          </div>
        </div>
        """

    scorecard_html = f"""
    <style>
      .yir-card {{
        background: rgba(128, 128, 128, 0.07);
        border: 1px solid rgba(128, 128, 128, 0.22);
        border-radius: 10px;
        padding: 16px 18px;
        color: inherit;
      }}
      .yir-kicker {{
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.07em;
        text-transform: uppercase;
        opacity: 0.65;
        margin-bottom: 4px;
      }}
      .yir-score-head {{
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: baseline;
        gap: 8px 16px;
        margin-bottom: 14px;
      }}
      .yir-winner-title {{
        font-size: 24px;
        font-weight: 800;
        line-height: 1.15;
      }}
      .yir-margin-pill {{
        font-size: 13px;
        font-weight: 600;
        padding: 4px 10px;
        border-radius: 999px;
        background: rgba(128, 128, 128, 0.14);
        border: 1px solid rgba(128, 128, 128, 0.22);
      }}
      .yir-team-grid {{
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
        gap: 12px;
      }}
      .yir-team-stat {{
        background: rgba(128, 128, 128, 0.06);
        border-radius: 8px;
        padding: 10px 14px;
      }}
      .yir-team-label {{
        font-size: 13px;
        font-weight: 600;
        opacity: 0.85;
        margin-bottom: 2px;
      }}
      .yir-dot {{
        display: inline-block;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        margin-right: 6px;
        vertical-align: middle;
      }}
      .yir-team-val {{
        font-size: 22px;
        font-weight: 700;
        line-height: 1.2;
      }}
      .yir-unit {{
        font-size: 13px;
        font-weight: 500;
        opacity: 0.65;
      }}
      .yir-team-sub {{
        font-size: 12px;
        opacity: 0.7;
        margin-top: 2px;
      }}
    </style>
    <div class="yir-card" style="border-top: 4px solid {t1_color};">
      <div class="yir-kicker">{year} Team Champion</div>
      <div class="yir-score-head">
        <div class="yir-winner-title">{headline}</div>
        <div class="yir-margin-pill">{sub_badge}</div>
      </div>
      {team_rows_html}
    </div>
    """
    st.html(scorecard_html)

    # --- Stepped Individual Podium (2nd - 1st - 3rd) ---
    st.subheader("Individual Podium")

    rank_lookup = {int(r["Rank"]): r for _, r in top3.iterrows()}
    display_order = [r for r in (2, 1, 3) if r in rank_lookup]
    step_heights = {1: 184, 2: 148, 3: 124}
    mobile_order = {1: 1, 2: 2, 3: 3}

    podium_cols_html = []
    for rank in display_order:
        row = rank_lookup[rank]
        name = html.escape(str(row["Name"]))
        team = str(row["Team"])
        t_color = TEAM_COLORS.get(team, "#1f77b4")
        effort_val = f"{row['Effort']:,.1f}"
        dist_val = f"{row['Distance (km)']:,.0f} km"
        acts_val = f"{int(row['Activities']):,} sessions"
        min_h = step_heights[rank]
        m_ord = mobile_order[rank]
        rank_cls = "yir-podium-first" if rank == 1 else ""

        podium_cols_html.append(
            f"""
            <div class="yir-podium-col {rank_cls}" style="order: {m_ord};">
              <div class="yir-podium-meta">
                <div class="yir-podium-rank">#{rank}</div>
                <div class="yir-podium-name">{name}</div>
                <div class="yir-podium-team">
                  <span class="yir-dot" style="background:{t_color};"></span>{html.escape(team)}
                </div>
              </div>
              <div class="yir-podium-block" style="min-height:{min_h}px; border-top: 4px solid {t_color};">
                <div class="yir-podium-effort">{effort_val}</div>
                <div class="yir-podium-unit">effort</div>
                <div class="yir-podium-details">{dist_val} · {acts_val}</div>
              </div>
            </div>
            """
        )

    podium_html = f"""
    <style>
      .yir-podium-wrap {{
        display: grid;
        grid-template-columns: 1fr 1.08fr 1fr;
        gap: 12px;
        align-items: end;
        margin-top: 6px;
        color: inherit;
      }}
      .yir-podium-col {{
        display: flex;
        flex-direction: column;
        align-items: stretch;
      }}
      .yir-podium-meta {{
        text-align: center;
        padding: 0 6px 10px;
      }}
      .yir-podium-rank {{
        font-size: 12px;
        font-weight: 800;
        letter-spacing: 0.06em;
        opacity: 0.65;
      }}
      .yir-podium-name {{
        font-size: 19px;
        font-weight: 800;
        line-height: 1.2;
        margin-top: 2px;
      }}
      .yir-podium-first .yir-podium-name {{
        font-size: 22px;
      }}
      .yir-podium-team {{
        font-size: 12px;
        opacity: 0.75;
        margin-top: 2px;
      }}
      .yir-podium-block {{
        background: rgba(128, 128, 128, 0.08);
        border: 1px solid rgba(128, 128, 128, 0.22);
        border-radius: 10px 10px 6px 6px;
        padding: 16px 12px;
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
        text-align: center;
      }}
      .yir-podium-effort {{
        font-size: 26px;
        font-weight: 800;
        line-height: 1.1;
      }}
      .yir-podium-first .yir-podium-effort {{
        font-size: 30px;
      }}
      .yir-podium-unit {{
        font-size: 12px;
        opacity: 0.6;
        margin-bottom: 8px;
      }}
      .yir-podium-details {{
        font-size: 12px;
        opacity: 0.75;
      }}
      @media (min-width: 641px) {{
        .yir-podium-col {{ order: 0 !important; }}
      }}
      @media (max-width: 640px) {{
        .yir-podium-wrap {{
          grid-template-columns: 1fr;
          gap: 10px;
        }}
        .yir-podium-col {{
          flex-direction: row;
          align-items: center;
          background: rgba(128, 128, 128, 0.07);
          border: 1px solid rgba(128, 128, 128, 0.22);
          border-radius: 10px;
          padding: 10px 14px;
          gap: 12px;
        }}
        .yir-podium-meta {{
          text-align: left;
          padding: 0;
          flex: 1;
        }}
        .yir-podium-block {{
          min-height: 0 !important;
          border: none;
          border-top: none !important;
          background: transparent;
          padding: 0;
          align-items: flex-end;
          text-align: right;
        }}
      }}
    </style>
    <div class="yir-podium-wrap">
      {''.join(podium_cols_html)}
    </div>
    """
    st.html(podium_html)

    # --- Expandable Full Standings (4th-Nth vertical bar chart) ---
    if not rest.empty:
        end_rank = 3 + len(rest)
        with st.expander(f"Full Standings (4th–{end_rank}th)", expanded=False):
            rest_chart_df = rest.copy()
            name_order = rest_chart_df["Name"].tolist()
            max_eff = float(rest_chart_df["Effort"].max())
            y_max = max_eff * 1.18 if max_eff > 0 else 10.0

            base = alt.Chart(rest_chart_df).encode(
                x=alt.X(
                    "Name:N",
                    sort=name_order,
                    scale=alt.Scale(domain=name_order),
                    title=None,
                    axis=alt.Axis(labelAngle=-25, labelFontSize=12),
                ),
                y=alt.Y(
                    "Effort:Q",
                    title="Effort",
                    scale=alt.Scale(domain=[0, y_max]),
                ),
            )
            bars = base.mark_bar(cornerRadiusTopLeft=4, cornerRadiusTopRight=4).encode(
                color=alt.Color(
                    "Team:N",
                    scale=team_color_scale(),
                    legend=alt.Legend(orient="top"),
                ),
                tooltip=[
                    alt.Tooltip("Rank:Q", title="Rank"),
                    alt.Tooltip("Name:N"),
                    alt.Tooltip("Team:N"),
                    alt.Tooltip("Effort:Q", format=".1f"),
                    alt.Tooltip("Distance (km):Q", format=",.1f"),
                    alt.Tooltip("Activities:Q", title="Sessions"),
                ],
            )
            labels = base.mark_text(
                dy=-8, fontSize=11, fontWeight="bold"
            ).encode(
                text=alt.Text("Effort:Q", format=".1f"),
                color=alt.Color("Team:N", scale=team_color_scale(), legend=None),
            )
            st.altair_chart((bars + labels).properties(height=270), width="stretch")


def _render_distance_map(total_km: float) -> None:
    """Render an interactive PyDeck great-circle map from Auckland to the closest city."""
    lm = match_distance_landmark(total_km)
    akl_lat, akl_lon = AUCKLAND_COORDS
    dst_lat, dst_lon = lm["lat"], lm["lon"]

    diff = lm["diff_km"]
    if abs(diff) < 5:
        delta_str = "exact match"
    elif diff > 0:
        delta_str = f"+{diff:,.0f} km past"
    else:
        delta_str = f"{abs(diff):,.0f} km short"

    st.markdown(f"**{total_km:,.0f} km** · Auckland → {lm['name']} ({lm['km']:,} km, {delta_str})")

    center_lat = (akl_lat + dst_lat) / 2.0
    center_lon = (akl_lon + dst_lon) / 2.0
    lon_span = abs(akl_lon - dst_lon)
    lat_span = abs(akl_lat - dst_lat) * 1.4
    max_span = max(lon_span, lat_span, 0.08)
    zoom = max(1.4, min(11.0, math.log2(210.0 / max_span)))

    arc_df = pd.DataFrame(
        [
            {
                "src_lat": akl_lat,
                "src_lon": akl_lon,
                "dst_lat": dst_lat,
                "dst_lon": dst_lon,
                "route": f"Auckland → {lm['name']} ({lm['km']:,} km)",
            }
        ]
    )
    points_df = pd.DataFrame(
        [
            {
                "name": "Auckland",
                "lat": akl_lat,
                "lon": akl_lon,
                "color": [37, 99, 235, 240],
                "label": "Auckland",
            },
            {
                "name": lm["name"],
                "lat": dst_lat,
                "lon": dst_lon,
                "color": [255, 127, 14, 240],
                "label": f"{lm['name']} ({lm['km']:,} km)",
            },
        ]
    )

    arc_layer = pdk.Layer(
        "ArcLayer",
        data=arc_df,
        get_source_position="[src_lon, src_lat]",
        get_target_position="[dst_lon, dst_lat]",
        get_source_color=[37, 99, 235, 220],
        get_target_color=[255, 127, 14, 240],
        get_width=4,
        great_circle=True,
        pickable=True,
    )
    dot_layer = pdk.Layer(
        "ScatterplotLayer",
        data=points_df,
        get_position="[lon, lat]",
        get_fill_color="color",
        get_line_color=[255, 255, 255, 230],
        line_width_min_pixels=2,
        stroked=True,
        radius_min_pixels=6,
        radius_max_pixels=10,
        pickable=True,
    )
    text_layer = pdk.Layer(
        "TextLayer",
        data=points_df,
        get_position="[lon, lat]",
        get_text="label",
        get_size=13,
        get_color=[20, 20, 20, 235],
        get_background_color=[255, 255, 255, 205],
        background=True,
        background_padding=[4, 2, 4, 2],
        get_pixel_offset=[0, -18],
        get_alignment_baseline="'bottom'",
    )

    deck = pdk.Deck(
        layers=[arc_layer, dot_layer, text_layer],
        initial_view_state=pdk.ViewState(
            latitude=center_lat,
            longitude=center_lon,
            zoom=zoom,
            pitch=22,
        ),
        map_style=CARTO_VOYAGER_STYLE,
        tooltip={"text": "{route}{label}"},
    )
    st.pydeck_chart(deck, width="stretch", height=350)


def _render_everest_card(total_elevation_m: float) -> None:
    """Render an inline SVG card visualizing total elevation as Mt Everest peaks."""
    everests = max(0.0, total_elevation_m / EVEREST_HEIGHT_M)
    total_peaks = max(1, min(20, math.ceil(everests))) if everests > 0 else 1

    cols_per_row = min(total_peaks, 5)
    rows = math.ceil(total_peaks / cols_per_row)
    peak_w = 54.0
    peak_h = 40.0
    gap_x = 8.0
    gap_y = 8.0
    pad_x = 4.0
    pad_y = 4.0
    svg_w = pad_x * 2 + cols_per_row * peak_w + (cols_per_row - 1) * gap_x
    svg_h = pad_y * 2 + rows * peak_h + (rows - 1) * gap_y

    # Crisp 2-shoulder mountain polygon in local [0..peak_w] x [0..peak_h]
    base_poly = [
        (0.0, peak_h),
        (peak_w * 0.24, peak_h * 0.48),
        (peak_w * 0.34, peak_h * 0.56),
        (peak_w * 0.52, 2.0),
        (peak_w * 0.70, peak_h * 0.50),
        (peak_w * 0.78, peak_h * 0.42),
        (peak_w, peak_h),
    ]

    shapes: list[str] = []
    for idx in range(total_peaks):
        r = idx // cols_per_row
        c = idx % cols_per_row
        ox = pad_x + c * (peak_w + gap_x)
        oy = pad_y + r * (peak_h + gap_y)
        shifted = [(ox + x, oy + y) for x, y in base_poly]
        pts_str = " ".join(f"{x:.1f},{y:.1f}" for x, y in shifted)
        shapes.append(
            f'<polygon points="{pts_str}" fill="rgba(128,128,128,0.16)" '
            f'stroke="rgba(128,128,128,0.38)" stroke-width="1"/>'
        )

        fill_frac = min(1.0, max(0.0, everests - idx))
        if fill_frac >= 0.999:
            shapes.append(f'<polygon points="{pts_str}" fill="#1f77b4" opacity="0.9"/>')
        elif fill_frac > 0.01:
            y_cut = oy + peak_h - fill_frac * (peak_h - 2.0)
            clipped = _clip_polygon_bottom(shifted, y_cut)
            if len(clipped) >= 3:
                c_str = " ".join(f"{x:.1f},{y:.1f}" for x, y in clipped)
                shapes.append(f'<polygon points="{c_str}" fill="#1f77b4" opacity="0.9"/>')

    card_html = f"""
    <div style="
      background: rgba(128, 128, 128, 0.07);
      border: 1px solid rgba(128, 128, 128, 0.22);
      border-radius: 10px;
      padding: 14px 16px;
      color: inherit;
    ">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;opacity:0.65;">
        Elevation Gained
      </div>
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin:2px 0 10px;">
        <span style="font-size:22px;font-weight:800;">{everests:.2f}× Mt Everest</span>
        <span style="font-size:12px;opacity:0.7;">{int(round(total_elevation_m)):,} m · {int(EVEREST_HEIGHT_M):,} m/peak</span>
      </div>
      <svg viewBox="0 0 {svg_w:.1f} {svg_h:.1f}" style="width:100%;height:auto;display:block;max-height:118px;">
        {''.join(shapes)}
      </svg>
    </div>
    """
    st.html(card_html)


def _render_moving_time_card(total_time_min: float) -> None:
    """Render an inline SVG card visualizing total moving time as a 24h day-block grid."""
    total_hours = total_time_min / 60.0
    total_days = total_hours / 24.0
    grid_days = max(30, math.ceil(total_days / 15.0) * 15) if total_days > 60 else 60

    cols = 15
    rows = math.ceil(grid_days / cols)
    cell = 16.0
    gap = 4.0
    pad = 2.0
    svg_w = pad * 2 + cols * cell + (cols - 1) * gap
    svg_h = pad * 2 + rows * cell + (rows - 1) * gap

    rects: list[str] = []
    for idx in range(grid_days):
        r = idx // cols
        c = idx % cols
        x = pad + c * (cell + gap)
        y = pad + r * (cell + gap)
        rects.append(
            f'<rect x="{x:.1f}" y="{y:.1f}" width="{cell}" height="{cell}" '
            f'rx="3" fill="rgba(128,128,128,0.16)" stroke="rgba(128,128,128,0.28)" stroke-width="0.6"/>'
        )
        fill_frac = min(1.0, max(0.0, total_days - idx))
        if fill_frac >= 0.999:
            rects.append(
                f'<rect x="{x:.1f}" y="{y:.1f}" width="{cell}" height="{cell}" '
                f'rx="3" fill="#ff7f0e" opacity="0.9"/>'
            )
        elif fill_frac > 0.02:
            rects.append(
                f'<rect x="{x:.1f}" y="{y:.1f}" width="{cell * fill_frac:.2f}" height="{cell}" '
                f'rx="2" fill="#ff7f0e" opacity="0.9"/>'
            )

    card_html = f"""
    <div style="
      background: rgba(128, 128, 128, 0.07);
      border: 1px solid rgba(128, 128, 128, 0.22);
      border-radius: 10px;
      padding: 14px 16px;
      color: inherit;
    ">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;opacity:0.65;">
        Moving Time
      </div>
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin:2px 0 10px;">
        <span style="font-size:22px;font-weight:800;">{total_days:.1f} days</span>
        <span style="font-size:12px;opacity:0.7;">{total_hours:,.0f} hrs ({format_duration(total_time_min)}) · 1 square = 24h</span>
      </div>
      <svg viewBox="0 0 {svg_w:.1f} {svg_h:.1f}" style="width:100%;height:auto;display:block;max-height:118px;">
        {''.join(rects)}
      </svg>
    </div>
    """
    st.html(card_html)


def _render_scale_section(year_df: pd.DataFrame) -> None:
    """Render the tangible group scale visualizations (Distance Map, Everest, Moving Time)."""
    st.subheader("Group Totals in Context")
    total_km = float(year_df["Distance (km)"].sum())
    total_elev = float(year_df["Elevation (m)"].sum())
    total_time = float(year_df["Time (min)"].sum())

    col_map, col_stacks = st.columns([3, 2])
    with col_map:
        _render_distance_map(total_km)
    with col_stacks:
        _render_everest_card(total_elev)
        st.write("")
        _render_moving_time_card(total_time)


def _render_group_recap_view(year_df: pd.DataFrame, year: int) -> None:
    """Render the Group Recap sub-view."""
    _render_podium_section(year_df, year)
    st.divider()
    _render_scale_section(year_df)


def render_year_in_review_tab(df: pd.DataFrame, today: datetime.date) -> None:
    """Render the Year in Review tab with Group Recap and My Year views."""
    available_years = sorted(df["Date"].dt.year.dropna().astype(int).unique(), reverse=True)
    if not available_years:
        st.info("No activity data available.")
        return

    col_view, col_year = st.columns([4, 1])
    with col_view:
        subview = (
            st.segmented_control(
                "Year in Review View",
                options=["Group Recap", "My Year"],
                default="Group Recap",
                label_visibility="collapsed",
                key="yir_subview",
            )
            or "Group Recap"
        )
    with col_year:
        selected_year = st.selectbox(
            "Year",
            options=available_years,
            index=0,
            key="yir_year",
            label_visibility="collapsed",
        )

    year_df = df[df["Date"].dt.year == int(selected_year)].copy()
    if year_df.empty:
        st.info(f"No activities found for {selected_year}.")
        return

    if subview == "My Year":
        st.info("Personal Wrapped card coming next.")
    else:
        _render_group_recap_view(year_df, int(selected_year))
