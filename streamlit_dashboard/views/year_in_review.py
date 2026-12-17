"""
Year in Review tab view: Group Recap (podium, tangible scale visuals, season story)
and My Year (personal Wrapped summary card + SVG export).
"""

import datetime
import hashlib
import html
import json
import math

import altair as alt
import pandas as pd
import pydeck as pdk
import streamlit as st

from config import AUCKLAND_COORDS, EVEREST_HEIGHT_M, TEAM_COLORS
from utils.metrics import (
    compute_monthly_group_volume,
    compute_monthly_rank_history,
    compute_monthly_team_results,
    compute_monthly_team_volume,
    compute_personal_wrapped,
    compute_team_sport_dna,
    compute_yearly_podium,
    format_duration,
    get_distance_journey_milestones,
    team_color_scale,
)

CARTO_DARK_STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json"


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
        sub_badge = "Tied" if is_tie else f"+{margin:,.1f} effort"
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
    """Render a tilted 3D PyDeck flight-arc journey map from Auckland through milestones."""
    milestones = get_distance_journey_milestones(total_km)
    current = milestones["current"]
    next_stop = milestones["next_stop"]
    waypoints = milestones["waypoints"]

    akl_lat, akl_lon = AUCKLAND_COORDS
    dst_lat, dst_lon = current["lat"], current["lon"]

    header = f"**{total_km:,.0f} km** total — passed {current['name']} ({current['km']:,} km)"
    if next_stop is not None:
        header += f" · {max(0.0, next_stop['km'] - total_km):,.0f} km to {next_stop['name']}"
    st.markdown(header)

    lats = [akl_lat, dst_lat]
    lons = [akl_lon, dst_lon]
    if next_stop is not None:
        lats.append(next_stop["lat"])
        lons.append(next_stop["lon"])

    center_lat = (min(lats) + max(lats)) / 2.0
    center_lon = (min(lons) + max(lons)) / 2.0
    lon_span = max(lons) - min(lons)
    lat_span = (max(lats) - min(lats)) * 1.4
    max_span = max(lon_span, lat_span, 0.08)
    zoom = max(1.4, min(10.5, math.log2(180.0 / max_span)))

    layers = []

    primary_arc_df = pd.DataFrame(
        [
            {
                "src_lat": akl_lat,
                "src_lon": akl_lon,
                "dst_lat": dst_lat,
                "dst_lon": dst_lon,
                "tooltip": f"Auckland → {current['name']} ({current['km']:,} km)",
            }
        ]
    )
    layers.append(
        pdk.Layer(
            "ArcLayer",
            data=primary_arc_df,
            get_source_position="[src_lon, src_lat]",
            get_target_position="[dst_lon, dst_lat]",
            get_source_color=[56, 189, 248, 230],
            get_target_color=[248, 250, 252, 245],
            get_width=4,
            great_circle=True,
            pickable=True,
        )
    )

    if next_stop is not None:
        next_arc_df = pd.DataFrame(
            [
                {
                    "src_lat": akl_lat,
                    "src_lon": akl_lon,
                    "dst_lat": next_stop["lat"],
                    "dst_lon": next_stop["lon"],
                    "tooltip": (
                        f"Next stop: {next_stop['name']} ({next_stop['km']:,} km · "
                        f"{max(0.0, next_stop['km'] - total_km):,.0f} km to go)"
                    ),
                }
            ]
        )
        layers.append(
            pdk.Layer(
                "ArcLayer",
                data=next_arc_df,
                get_source_position="[src_lon, src_lat]",
                get_target_position="[dst_lon, dst_lat]",
                get_source_color=[148, 163, 184, 95],
                get_target_color=[148, 163, 184, 120],
                get_width=2,
                great_circle=True,
                pickable=True,
            )
        )

    secondary_points = [
        {
            "lat": wp["lat"],
            "lon": wp["lon"],
            "color": [56, 189, 248, 150],
            "tooltip": f"{wp['name']} · {wp['km']:,} km (surpassed)",
        }
        for wp in waypoints
    ]
    if next_stop is not None:
        secondary_points.append(
            {
                "lat": next_stop["lat"],
                "lon": next_stop["lon"],
                "color": [148, 163, 184, 175],
                "tooltip": (
                    f"{next_stop['name']} · {next_stop['km']:,} km "
                    f"({max(0.0, next_stop['km'] - total_km):,.0f} km to go)"
                ),
            }
        )
    if secondary_points:
        layers.append(
            pdk.Layer(
                "ScatterplotLayer",
                data=pd.DataFrame(secondary_points),
                get_position="[lon, lat]",
                get_fill_color="color",
                get_line_color=[15, 23, 42, 220],
                line_width_min_pixels=1.5,
                stroked=True,
                radius_min_pixels=4.5,
                radius_max_pixels=6,
                pickable=True,
            )
        )

    main_points = [
        {
            "lat": akl_lat,
            "lon": akl_lon,
            "color": [56, 189, 248, 255],
            "label": "Auckland",
            "tooltip": "Auckland (Start)",
        },
        {
            "lat": dst_lat,
            "lon": dst_lon,
            "color": [248, 250, 252, 255],
            "label": f"{current['name']} ({current['km']:,} km)",
            "tooltip": f"{current['name']} · {current['km']:,} km (reached)",
        },
    ]
    layers.append(
        pdk.Layer(
            "ScatterplotLayer",
            data=pd.DataFrame(main_points),
            get_position="[lon, lat]",
            get_fill_color="color",
            get_line_color=[15, 23, 42, 240],
            line_width_min_pixels=2,
            stroked=True,
            radius_min_pixels=7,
            radius_max_pixels=9,
            pickable=True,
        )
    )

    label_points = list(main_points)
    if next_stop is not None:
        label_points.append(
            {
                "lat": next_stop["lat"],
                "lon": next_stop["lon"],
                "label": f"Next: {next_stop['name']}",
            }
        )
    layers.append(
        pdk.Layer(
            "TextLayer",
            data=pd.DataFrame(label_points),
            get_position="[lon, lat]",
            get_text="label",
            get_size=13,
            get_color=[248, 250, 252, 245],
            get_background_color=[15, 23, 42, 215],
            background=True,
            background_padding=[6, 3, 6, 3],
            get_pixel_offset=[0, 18],
            get_alignment_baseline="'top'",
        )
    )

    deck = pdk.Deck(
        layers=layers,
        initial_view_state=pdk.ViewState(
            latitude=center_lat,
            longitude=center_lon,
            zoom=zoom,
            pitch=32,
            bearing=-8,
        ),
        map_style=CARTO_DARK_STYLE,
        tooltip={"text": "{tooltip}"},
    )
    st.pydeck_chart(deck, width="stretch", height=360)


def _build_everest_svg(total_elevation_m: float) -> str:
    """Build a standalone XML SVG of Mt Everest peaks filled proportionally."""
    everests = max(0.0, total_elevation_m / EVEREST_HEIGHT_M)
    total_peaks = max(1, min(20, math.ceil(everests))) if everests > 0 else 1

    cols_per_row = min(total_peaks, 5)
    rows = math.ceil(total_peaks / cols_per_row)
    peak_w = 58.0
    peak_h = 42.0
    gap_x = 10.0
    gap_y = 10.0
    pad_x = 8.0
    pad_y = 6.0
    svg_w = pad_x * 2 + cols_per_row * peak_w + (cols_per_row - 1) * gap_x
    svg_h = pad_y * 2 + rows * peak_h + (rows - 1) * gap_y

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
            f'<polygon points="{pts_str}" fill="rgba(148,163,184,0.18)" '
            f'stroke="rgba(148,163,184,0.45)" stroke-width="1"/>'
        )

        fill_frac = min(1.0, max(0.0, everests - idx))
        if fill_frac >= 0.999:
            shapes.append(f'<polygon points="{pts_str}" fill="#38bdf8" opacity="0.92"/>')
        elif fill_frac > 0.01:
            y_cut = oy + peak_h - fill_frac * (peak_h - 2.0)
            clipped = _clip_polygon_bottom(shifted, y_cut)
            if len(clipped) >= 3:
                c_str = " ".join(f"{x:.1f},{y:.1f}" for x, y in clipped)
                shapes.append(f'<polygon points="{c_str}" fill="#38bdf8" opacity="0.92"/>')

    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{int(round(svg_w))}" '
        f'height="{int(round(svg_h))}" viewBox="0 0 {svg_w:.1f} {svg_h:.1f}">'
        f"{''.join(shapes)}</svg>"
    )


def _render_everest_card(total_elevation_m: float) -> None:
    """Render the Elevation Gained card with Mt Everest peak SVG via st.image."""
    everests = max(0.0, total_elevation_m / EVEREST_HEIGHT_M)
    with st.container(border=True):
        st.html(
            f"""
            <div style="color:inherit;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;opacity:0.65;">
                Elevation Gained
              </div>
              <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:6px;margin:2px 0 4px;">
                <span style="font-size:22px;font-weight:800;">{everests:.2f}× Mt Everest</span>
                <span style="font-size:12px;opacity:0.7;">{int(round(total_elevation_m)):,} m total ({int(EVEREST_HEIGHT_M):,} m per peak)</span>
              </div>
            </div>
            """
        )
        st.image(_build_everest_svg(total_elevation_m), width="stretch")


def _sun_svg_group(
    cx: float,
    cy: float,
    color: str,
    clip_id: str | None = None,
) -> str:
    """Return an SVG group drawing a little sun icon (circle + 8 short rays)."""
    r_core = 3.5
    r_in = 5.3
    r_out = 7.9
    parts = [f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r_core:.1f}" fill="{color}"/>']
    for k in range(8):
        ang = k * math.pi / 4.0
        cos_a, sin_a = math.cos(ang), math.sin(ang)
        x1 = cx + r_in * cos_a
        y1 = cy + r_in * sin_a
        x2 = cx + r_out * cos_a
        y2 = cy + r_out * sin_a
        parts.append(
            f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
            f'stroke="{color}" stroke-width="1.6" stroke-linecap="round"/>'
        )
    clip_attr = f' clip-path="url(#{clip_id})"' if clip_id else ""
    return f"<g{clip_attr}>{''.join(parts)}</g>"


def _build_moving_time_svg(total_time_min: float) -> str:
    """Build a standalone XML SVG of a 24-hour sun-icon grid."""
    total_days = max(0.0, (total_time_min / 60.0) / 24.0)
    grid_days = max(30, math.ceil(total_days / 15.0) * 15) if total_days > 60 else 60

    cols = 15
    rows = math.ceil(grid_days / cols)
    cell = 18.0
    gap = 5.0
    pad_x = 6.0
    pad_y = 6.0
    svg_w = pad_x * 2 + cols * cell + (cols - 1) * gap
    svg_h = pad_y * 2 + rows * cell + (rows - 1) * gap

    defs: list[str] = []
    icons: list[str] = []
    muted_color = "rgba(148,163,184,0.28)"
    gold_color = "#fbbf24"

    for idx in range(grid_days):
        r = idx // cols
        c = idx % cols
        x = pad_x + c * (cell + gap)
        y = pad_y + r * (cell + gap)
        cx = x + cell / 2.0
        cy = y + cell / 2.0

        fill_frac = min(1.0, max(0.0, total_days - idx))
        if fill_frac >= 0.999:
            icons.append(_sun_svg_group(cx, cy, gold_color))
        elif fill_frac > 0.02:
            clip_id = f"partial-sun-{idx}"
            defs.append(
                f'<clipPath id="{clip_id}">'
                f'<rect x="{x:.2f}" y="{y:.2f}" width="{cell * fill_frac:.2f}" height="{cell:.2f}"/>'
                f"</clipPath>"
            )
            icons.append(_sun_svg_group(cx, cy, muted_color))
            icons.append(_sun_svg_group(cx, cy, gold_color, clip_id=clip_id))
        else:
            icons.append(_sun_svg_group(cx, cy, muted_color))

    defs_block = f"<defs>{''.join(defs)}</defs>" if defs else ""
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{int(round(svg_w))}" '
        f'height="{int(round(svg_h))}" viewBox="0 0 {svg_w:.1f} {svg_h:.1f}">'
        f"{defs_block}{''.join(icons)}</svg>"
    )


def _render_moving_time_card(total_time_min: float) -> None:
    """Render the Moving Time card with 24h sun-icon grid SVG via st.image."""
    total_hours = total_time_min / 60.0
    total_days = total_hours / 24.0
    with st.container(border=True):
        st.html(
            f"""
            <div style="color:inherit;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;opacity:0.65;">
                Moving Time
              </div>
              <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:6px;margin:2px 0 4px;">
                <span style="font-size:22px;font-weight:800;">{total_days:.1f} days</span>
                <span style="font-size:12px;opacity:0.7;">{total_hours:,.0f} hours total · each sun = 24 hours</span>
              </div>
            </div>
            """
        )
        st.image(_build_moving_time_svg(total_time_min), width="stretch")


def _render_scale_section(year_df: pd.DataFrame) -> None:
    """Render the tangible group scale visualizations (full-width map + 2 SVG cards below)."""
    st.subheader("In Context")
    total_km = float(year_df["Distance (km)"].sum())
    total_elev = float(year_df["Elevation (m)"].sum())
    total_time = float(year_df["Time (min)"].sum())

    _render_distance_map(total_km)
    st.write("")
    col_elev, col_time = st.columns(2)
    with col_elev:
        _render_everest_card(total_elev)
    with col_time:
        _render_moving_time_card(total_time)


def _hex_to_rgba(hex_color: str, alpha: float) -> str:
    """Convert a #rrggbb hex string into an rgba() CSS string."""
    h = hex_color.lstrip("#")
    if len(h) != 6:
        return f"rgba(128, 128, 128, {alpha})"
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return f"rgba({r}, {g}, {b}, {alpha})"


def _render_monthly_winner_strip(year_df: pd.DataFrame, year: int) -> None:
    """Render a 12-tile Jan-Dec strip showing each month's winning team and margin."""
    monthly = compute_monthly_team_results(year_df, year)
    if monthly.empty:
        return

    st.markdown("**Monthly Team Winners**")
    tiles: list[str] = []
    for _, row in monthly.iterrows():
        month_lbl = html.escape(str(row["MonthLabel"]))
        winner = row["Winner"]
        margin = float(row["Margin"])

        if winner is None:
            border_c = "rgba(128, 128, 128, 0.28)"
            bg_c = "rgba(128, 128, 128, 0.04)"
            winner_txt = "—"
            margin_txt = "No data"
        elif winner == "Tie":
            border_c = "rgba(128, 128, 128, 0.45)"
            bg_c = "rgba(128, 128, 128, 0.08)"
            winner_txt = "Tie"
            margin_txt = "0.0"
        else:
            t_color = TEAM_COLORS.get(str(winner), "#1f77b4")
            border_c = t_color
            bg_c = _hex_to_rgba(t_color, 0.11)
            winner_txt = html.escape(str(winner))
            margin_txt = f"+{margin:,.1f}"

        tiles.append(
            f"""
            <div class="yir-m-tile" style="border-top: 3px solid {border_c}; background: {bg_c};">
              <div class="yir-m-lbl">{month_lbl}</div>
              <div class="yir-m-win">{winner_txt}</div>
              <div class="yir-m-mar">{margin_txt}</div>
            </div>
            """
        )

    strip_html = f"""
    <style>
      .yir-m-strip {{
        display: grid;
        grid-template-columns: repeat(12, minmax(0, 1fr));
        gap: 6px;
        color: inherit;
      }}
      .yir-m-tile {{
        border: 1px solid rgba(128, 128, 128, 0.2);
        border-radius: 7px;
        padding: 8px 6px;
        text-align: center;
      }}
      .yir-m-lbl {{
        font-size: 11px;
        font-weight: 700;
        opacity: 0.65;
        text-transform: uppercase;
      }}
      .yir-m-win {{
        font-size: 13px;
        font-weight: 800;
        margin-top: 3px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }}
      .yir-m-mar {{
        font-size: 11px;
        opacity: 0.72;
        margin-top: 1px;
      }}
      @media (max-width: 900px) {{
        .yir-m-strip {{
          grid-template-columns: repeat(6, minmax(0, 1fr));
        }}
      }}
      @media (max-width: 560px) {{
        .yir-m-strip {{
          grid-template-columns: repeat(4, minmax(0, 1fr));
        }}
      }}
    </style>
    <div class="yir-m-strip">
      {''.join(tiles)}
    </div>
    """
    st.html(strip_html)


def _render_monthly_volume_chart(year_df: pd.DataFrame, year: int) -> None:
    """Render Jan-Dec group effort bar chart stacked by team with total labels."""
    st.markdown("**Monthly Group Volume**")
    team_vol = compute_monthly_team_volume(year_df, year)
    totals = compute_monthly_group_volume(year_df, year)
    if team_vol.empty or totals["Effort"].sum() <= 0:
        st.info("No monthly volume data available.")
        return

    month_order = totals["MonthLabel"].tolist()
    max_eff = float(totals["Effort"].max())
    y_max = max_eff * 1.18 if max_eff > 0 else 10.0

    bars = (
        alt.Chart(team_vol)
        .mark_bar(cornerRadiusTopLeft=3, cornerRadiusTopRight=3)
        .encode(
            x=alt.X(
                "MonthLabel:N",
                sort=month_order,
                scale=alt.Scale(domain=month_order),
                title=None,
                axis=alt.Axis(labelAngle=0),
            ),
            y=alt.Y(
                "Effort:Q",
                title="Total Effort",
                scale=alt.Scale(domain=[0, y_max]),
                stack="zero",
            ),
            color=alt.Color(
                "Team:N",
                scale=team_color_scale(),
                legend=alt.Legend(orient="top"),
            ),
            tooltip=[
                alt.Tooltip("MonthLabel:N", title="Month"),
                alt.Tooltip("Team:N"),
                alt.Tooltip("Effort:Q", format=",.1f"),
                alt.Tooltip("Distance (km):Q", format=",.1f"),
                alt.Tooltip("Activities:Q", title="Sessions"),
            ],
        )
    )
    labels = (
        alt.Chart(totals)
        .transform_filter("datum.Effort > 0")
        .mark_text(dy=-7, fontSize=10, fontWeight="bold", color="#9ca3af")
        .encode(
            x=alt.X(
                "MonthLabel:N",
                sort=month_order,
                scale=alt.Scale(domain=month_order),
            ),
            y=alt.Y("Effort:Q", scale=alt.Scale(domain=[0, y_max])),
            text=alt.Text("Effort:Q", format=".0f"),
        )
    )
    st.altair_chart((bars + labels).properties(height=280), width="stretch")


def _render_team_sport_dna_chart(year_df: pd.DataFrame) -> None:
    """Render horizontal grouped bar chart comparing team effort share by sport."""
    st.markdown("**Effort by Sport (% of Team)**")
    dna = compute_team_sport_dna(year_df)
    if dna.empty:
        st.info("No effort-bearing sports logged.")
        return

    sport_order = (
        dna.groupby("Type")["TotalSportEffort"]
        .first()
        .sort_values(ascending=False)
        .index.tolist()
    )
    teams_present = sorted(dna["Team"].unique())
    max_pct = float(dna["EffortPct"].max())
    x_max = min(115.0, max_pct * 1.24) if max_pct > 0 else 100.0

    dna = dna.copy()
    dna["PctLabel"] = dna["EffortPct"].map(
        lambda v: "<1%" if 0 < v < 0.5 else f"{v:.0f}%"
    )

    base = alt.Chart(dna).encode(
        x=alt.X(
            "EffortPct:Q",
            axis=None,
            scale=alt.Scale(domain=[0, x_max]),
        ),
        y=alt.Y(
            "Type:N",
            sort=sport_order,
            scale=alt.Scale(domain=sport_order),
            title=None,
            axis=alt.Axis(labelFontSize=12, tickSize=0, domain=False),
        ),
        yOffset=alt.YOffset("Team:N", sort=teams_present),
        color=alt.Color(
            "Team:N",
            scale=team_color_scale(),
            legend=alt.Legend(orient="top"),
        ),
    )
    bars = base.mark_bar(cornerRadiusEnd=3).encode(
        tooltip=[
            alt.Tooltip("Team:N"),
            alt.Tooltip("Type:N", title="Sport"),
            alt.Tooltip("EffortPct:Q", format=".1f", title="Share (%)"),
            alt.Tooltip("Effort:Q", format=",.1f"),
            alt.Tooltip("Distance (km):Q", format=",.1f"),
            alt.Tooltip("Activities:Q", title="Sessions"),
        ]
    )
    text = base.mark_text(
        align="left", baseline="middle", dx=4, fontSize=10, fontWeight="bold"
    ).encode(text=alt.Text("PctLabel:N"))

    chart_h = max(230, len(sport_order) * 34)
    st.altair_chart((bars + text).properties(height=chart_h), width="stretch")


def _render_rank_bump_chart(year_df: pd.DataFrame, year: int) -> None:
    """Render a calm Premier League-style cumulative rank bump chart with S-curves."""
    st.markdown("**Cumulative Rank Progression**")
    ranked = compute_monthly_rank_history(year_df, year)
    if ranked.empty:
        st.info("No monthly ranking data available.")
        return

    n_athletes = int(ranked["Name"].nunique())
    month_order = (
        ranked[["Month", "MonthLabel"]]
        .drop_duplicates()
        .sort_values("Month")["MonthLabel"]
        .tolist()
    )
    ranked = ranked.copy()
    ranked["StartLabel"] = ranked.apply(
        lambda r: f"{r['Name']} #{int(r['Rank'])}", axis=1
    )
    ranked["EndLabel"] = ranked.apply(
        lambda r: f"#{int(r['Rank'])} {r['Name']}", axis=1
    )

    hover_dim = alt.selection_point(fields=["Name"], on="pointerover", empty=True)
    hover_pop = alt.selection_point(fields=["Name"], on="pointerover", empty=False)

    base = alt.Chart(ranked).encode(
        x=alt.X(
            "MonthLabel:N",
            sort=month_order,
            scale=alt.Scale(domain=month_order, padding=0.04),
            title=None,
            axis=alt.Axis(labelAngle=0),
        ),
        y=alt.Y(
            "Rank:Q",
            scale=alt.Scale(domain=[n_athletes + 0.5, 0.5]),
            title=None,
            axis=alt.Axis(
                values=list(range(1, n_athletes + 1)),
                labels=False,
                ticks=False,
                domain=False,
                grid=True,
                gridOpacity=0.12,
            ),
        ),
        color=alt.Color(
            "Name:N",
            scale=alt.Scale(scheme="tableau20"),
            legend=None,
        ),
        tooltip=[
            alt.Tooltip("MonthLabel:N", title="Month"),
            alt.Tooltip("Name:N"),
            alt.Tooltip("Team:N"),
            alt.Tooltip("Rank:Q", title="Rank", format="d"),
            alt.Tooltip("CumulativeEffort:Q", title="Cumulative Effort", format=",.1f"),
            alt.Tooltip("RankDelta:Q", title="Change vs Prev", format="+d"),
        ],
    )

    lines = base.mark_line(interpolate="monotone").encode(
        opacity=alt.condition(hover_dim, alt.value(0.75), alt.value(0.14)),
        strokeWidth=alt.condition(hover_pop, alt.value(3.6), alt.value(1.8)),
    )
    points = (
        base.mark_circle(size=28)
        .encode(
            opacity=alt.condition(hover_dim, alt.value(0.82), alt.value(0.15)),
        )
        .add_params(hover_dim, hover_pop)
    )

    start_labels = (
        base.transform_filter("datum.IsFirstMonth")
        .mark_text(
            align="right",
            baseline="middle",
            dx=-10,
            fontSize=11,
            fontWeight="bold",
            clip=False,
        )
        .encode(
            text=alt.Text("StartLabel:N"),
            opacity=alt.condition(hover_dim, alt.value(0.88), alt.value(0.22)),
        )
    )
    end_labels = (
        base.transform_filter("datum.IsFinalMonth")
        .mark_text(
            align="left",
            baseline="middle",
            dx=10,
            fontSize=11,
            fontWeight="bold",
            clip=False,
        )
        .encode(
            text=alt.Text("EndLabel:N"),
            opacity=alt.condition(hover_dim, alt.value(0.88), alt.value(0.22)),
        )
    )

    chart = (
        (lines + points + start_labels + end_labels)
        .properties(
            height=max(320, n_athletes * 28),
            padding={"left": 105, "right": 105},
        )
        .configure_view(strokeWidth=0)
    )
    st.altair_chart(chart, width="stretch")


def _render_season_story_section(year_df: pd.DataFrame, year: int) -> None:
    """Render the Season Story section (monthly winner strip, volume, sport DNA, rank bump)."""
    st.subheader("Season Story")
    _render_monthly_winner_strip(year_df, year)
    st.write("")

    col_vol, col_dna = st.columns(2)
    with col_vol:
        _render_monthly_volume_chart(year_df, year)
    with col_dna:
        _render_team_sport_dna_chart(year_df)

    st.write("")
    _render_rank_bump_chart(year_df, year)


def _render_group_recap_view(year_df: pd.DataFrame, year: int) -> None:
    """Render the Group Recap sub-view."""
    _render_podium_section(year_df, year)
    st.divider()
    _render_scale_section(year_df)
    st.divider()
    _render_season_story_section(year_df, year)


def _format_rival_text(closest_rival: dict | None) -> str:
    """Format closest rival name and signed effort gap."""
    if not closest_rival:
        return "—"
    gap = closest_rival["gap"]
    sign = "+" if gap >= 0 else ""
    return f"{closest_rival['name']} ({sign}{gap:,.1f} effort)"


def format_personal_share_summary(wrapped: dict) -> str:
    """Format a plain-text personal Year in Review summary for clipboard sharing."""
    sig = wrapped["signature_sport"]
    peak = wrapped["peak_month"]
    fav = wrapped["favorite_day"]
    sess_word = "session" if wrapped["activities"] == 1 else "sessions"
    day_word = "day" if wrapped["active_days"] == 1 else "days"
    fav_sess_word = "session" if fav["count"] == 1 else "sessions"

    lines = [
        f"{wrapped['year']} Sleep Comp — {wrapped['name']} (#{wrapped['rank']} of {wrapped['total_athletes']}, Team {wrapped['team']})",
        "",
        (
            f"{wrapped['effort']:,.1f} effort · {wrapped['distance']:,.1f} km · "
            f"{format_duration(wrapped['time_min'])} · {int(round(wrapped['elevation'])):,} m elev"
        ),
        (
            f"{wrapped['activities']:,} {sess_word} across {wrapped['active_days']:,} {day_word} "
            f"({wrapped['active_weeks']} of 52 weeks)"
        ),
        "",
        f"Top sport: {sig['type']} ({sig['pct']:.0f}%)",
        f"Peak month: {peak['short_label']} ({peak['effort']:,.1f} effort)",
        f"Favorite day: {fav['day']} ({fav['count']} {fav_sess_word})",
    ]
    if wrapped["closest_rival"] is not None:
        lines.append(f"Closest rival: {_format_rival_text(wrapped['closest_rival'])}")
    return "\n".join(lines)


def _build_my_year_monthly_svg(
    monthly_effort: list[tuple[str, float]], team_color: str
) -> str:
    """Build a standalone XML SVG bar chart for an athlete's 12-month effort."""
    esc = html.escape
    max_m = max((v for _, v in monthly_effort), default=0.0)
    bars: list[str] = []
    for idx, (m_lbl, val) in enumerate(monthly_effort):
        x = 8 + idx * 49
        w = 36
        max_h = 62.0
        base_y = 82.0
        if max_m > 0 and val > 0:
            h = max(4.0, (val / max_m) * max_h)
            is_peak = abs(val - max_m) < 1e-6
            opacity = "1.0" if is_peak else "0.58"
            bars.append(
                f'<rect x="{x}" y="{base_y - h:.1f}" width="{w}" height="{h:.1f}" '
                f'rx="3" fill="{team_color}" opacity="{opacity}"/>'
            )
            bars.append(
                f'<text x="{x + w / 2:.1f}" y="{base_y - h - 5:.1f}" text-anchor="middle" '
                f'font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif" '
                f'font-size="10" font-weight="700" fill="#9ca3af">{val:.0f}</text>'
            )
        else:
            bars.append(
                f'<rect x="{x}" y="{base_y - 3:.1f}" width="{w}" height="3" '
                f'rx="1.5" fill="rgba(148,163,184,0.22)"/>'
            )
        bars.append(
            f'<text x="{x + w / 2:.1f}" y="99" text-anchor="middle" '
            f'font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif" '
            f'font-size="11" font-weight="600" fill="#9ca3af">{esc(m_lbl)}</text>'
        )

    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="106" viewBox="0 0 600 106">'
        f"{''.join(bars)}</svg>"
    )


def _render_my_year_view(year_df: pd.DataFrame, year: int) -> None:
    """Render the My Year personal summary card."""
    ranked_names = (
        year_df.groupby("Name")
        .agg(Effort=("Effort", "sum"), Dist=("Distance (km)", "sum"))
        .sort_values(["Effort", "Dist", "Name"], ascending=[False, False, True])
        .index.tolist()
    )
    if not ranked_names:
        st.info(f"No athlete activity data for {year}.")
        return

    _, center_col, _ = st.columns([1, 5, 1])
    with center_col:
        selected_athlete = st.selectbox(
            "Select Athlete",
            options=ranked_names,
            index=0,
            key="yir_athlete_select",
        )

        wrapped = compute_personal_wrapped(year_df, selected_athlete, year)
        if wrapped["empty"]:
            st.info("No data available for this athlete.")
            return

        team = str(wrapped["team"])
        team_color = TEAM_COLORS.get(team, "#1f77b4")
        esc = html.escape

        sig = wrapped["signature_sport"]
        peak = wrapped["peak_month"]
        fav = wrapped["favorite_day"]
        rival_txt = _format_rival_text(wrapped["closest_rival"])

        with st.container(border=True):
            st.html(
                f"""
                <style>
                  .yir-wrap-top {{
                    border-top: 4px solid {team_color};
                    padding-top: 12px;
                    color: inherit;
                  }}
                  .yir-wrap-head {{
                    display: flex;
                    justify-content: space-between;
                    align-items: flex-start;
                    gap: 12px;
                    margin-bottom: 14px;
                  }}
                  .yir-kicker {{
                    font-size: 11px;
                    font-weight: 700;
                    letter-spacing: 0.07em;
                    text-transform: uppercase;
                    opacity: 0.65;
                  }}
                  .yir-wrap-name {{
                    font-size: 30px;
                    font-weight: 800;
                    line-height: 1.15;
                    margin: 2px 0 4px;
                  }}
                  .yir-wrap-team {{
                    font-size: 13px;
                    opacity: 0.78;
                    font-weight: 600;
                  }}
                  .yir-dot {{
                    display: inline-block;
                    width: 8px;
                    height: 8px;
                    border-radius: 50%;
                    margin-right: 6px;
                    vertical-align: middle;
                  }}
                  .yir-rank-pill {{
                    font-size: 16px;
                    font-weight: 800;
                    padding: 6px 14px;
                    border-radius: 999px;
                    background: rgba(128, 128, 128, 0.12);
                    white-space: nowrap;
                  }}
                  .yir-kpi-grid {{
                    display: grid;
                    grid-template-columns: repeat(4, minmax(0, 1fr));
                    gap: 10px;
                    margin-bottom: 10px;
                  }}
                  .yir-cell {{
                    background: rgba(128, 128, 128, 0.07);
                    border: 1px solid rgba(128, 128, 128, 0.18);
                    border-radius: 9px;
                    padding: 10px 12px;
                  }}
                  .yir-cell-lbl {{
                    font-size: 10.5px;
                    font-weight: 700;
                    letter-spacing: 0.06em;
                    text-transform: uppercase;
                    opacity: 0.62;
                    margin-bottom: 4px;
                  }}
                  .yir-cell-val {{
                    font-size: 20px;
                    font-weight: 800;
                    line-height: 1.15;
                  }}
                  .yir-cell-val-sm {{
                    font-size: 14px;
                    font-weight: 700;
                    line-height: 1.25;
                  }}
                  @media (max-width: 600px) {{
                    .yir-kpi-grid {{
                      grid-template-columns: repeat(2, minmax(0, 1fr));
                    }}
                    .yir-wrap-name {{
                      font-size: 25px;
                    }}
                  }}
                </style>
                <div class="yir-wrap-top">
                  <div class="yir-wrap-head">
                    <div>
                      <div class="yir-kicker">{year} Year in Review</div>
                      <div class="yir-wrap-name">{esc(str(wrapped['name']))}</div>
                      <div class="yir-wrap-team">
                        <span class="yir-dot" style="background:{team_color};"></span>
                        Team {esc(team)} · {wrapped['team_share_pct']:.1f}% of team effort
                      </div>
                    </div>
                    <div class="yir-rank-pill" style="border: 1.5px solid {team_color};">
                      #{wrapped['rank']} / {wrapped['total_athletes']}
                    </div>
                  </div>

                  <div class="yir-kpi-grid">
                    <div class="yir-cell">
                      <div class="yir-cell-lbl">Effort</div>
                      <div class="yir-cell-val">{wrapped['effort']:,.1f}</div>
                    </div>
                    <div class="yir-cell">
                      <div class="yir-cell-lbl">Distance</div>
                      <div class="yir-cell-val">{wrapped['distance']:,.1f} km</div>
                    </div>
                    <div class="yir-cell">
                      <div class="yir-cell-lbl">Moving Time</div>
                      <div class="yir-cell-val">{esc(format_duration(wrapped['time_min']))}</div>
                    </div>
                    <div class="yir-cell">
                      <div class="yir-cell-lbl">Elevation</div>
                      <div class="yir-cell-val">{int(round(wrapped['elevation'])):,} m</div>
                    </div>
                  </div>

                  <div class="yir-kpi-grid" style="margin-bottom: 4px;">
                    <div class="yir-cell">
                      <div class="yir-cell-lbl">Signature Sport</div>
                      <div class="yir-cell-val-sm">{esc(sig['type'])} ({sig['pct']:.0f}% of effort)</div>
                    </div>
                    <div class="yir-cell">
                      <div class="yir-cell-lbl">Peak Month</div>
                      <div class="yir-cell-val-sm">{esc(peak['short_label'])} ({peak['effort']:,.1f} effort)</div>
                    </div>
                    <div class="yir-cell">
                      <div class="yir-cell-lbl">Favorite Day</div>
                      <div class="yir-cell-val-sm">{esc(fav['day'])} ({fav['count']} sessions)</div>
                    </div>
                    <div class="yir-cell">
                      <div class="yir-cell-lbl">Closest Rival</div>
                      <div class="yir-cell-val-sm">{esc(rival_txt)}</div>
                    </div>
                  </div>
                </div>
                """
            )

            st.caption("MONTHLY EFFORT")
            st.image(
                _build_my_year_monthly_svg(wrapped["monthly_effort"], team_color),
                width="stretch",
            )

            st.html(
                f"""
                <div style="
                  display: grid;
                  grid-template-columns: repeat(3, minmax(0, 1fr));
                  gap: 10px;
                  padding-top: 12px;
                  border-top: 1px solid rgba(128, 128, 128, 0.2);
                  color: inherit;
                ">
                  <div>
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;opacity:0.62;">Sessions</div>
                    <div style="font-size:16px;font-weight:800;margin-top:2px;">{wrapped['activities']:,}</div>
                  </div>
                  <div>
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;opacity:0.62;">Active Days</div>
                    <div style="font-size:16px;font-weight:800;margin-top:2px;">{wrapped['active_days']:,}</div>
                  </div>
                  <div>
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;opacity:0.62;">Active Weeks</div>
                    <div style="font-size:16px;font-weight:800;margin-top:2px;">{wrapped['active_weeks']} / 52</div>
                  </div>
                </div>
                """
            )

        summary_text = format_personal_share_summary(wrapped)
        btn_id = f"yir-copy-{hashlib.md5(f'{year}:{selected_athlete}'.encode()).hexdigest()[:10]}"
        summary_js = json.dumps(summary_text).replace("</", "<\\/")
        st.html(
            f"""
            <style>
              .yir-copy-btn {{
                width: 100%;
                padding: 9px 14px;
                border-radius: 8px;
                border: 1px solid rgba(128, 128, 128, 0.28);
                background: rgba(128, 128, 128, 0.10);
                color: inherit;
                font-family: inherit;
                font-size: 14px;
                font-weight: 600;
                cursor: pointer;
                transition: background 0.15s ease, border-color 0.15s ease;
              }}
              .yir-copy-btn:hover {{
                background: rgba(128, 128, 128, 0.18);
                border-color: rgba(128, 128, 128, 0.45);
              }}
            </style>
            <button id="{btn_id}" class="yir-copy-btn" type="button">Copy Summary</button>
            <script>
              (() => {{
                const btn = document.getElementById("{btn_id}");
                if (!btn) return;
                const summary = {summary_js};
                let timer = null;
                const showCopied = () => {{
                  btn.textContent = "Copied to clipboard!";
                  if (timer) clearTimeout(timer);
                  timer = setTimeout(() => {{
                    btn.textContent = "Copy Summary";
                  }}, 2000);
                }};
                btn.addEventListener("click", async () => {{
                  try {{
                    if (navigator.clipboard && navigator.clipboard.writeText) {{
                      await navigator.clipboard.writeText(summary);
                      showCopied();
                      return;
                    }}
                  }} catch (_err) {{}}
                  const ta = document.createElement("textarea");
                  ta.value = summary;
                  ta.setAttribute("readonly", "");
                  ta.style.position = "fixed";
                  ta.style.opacity = "0";
                  document.body.appendChild(ta);
                  ta.select();
                  try {{
                    document.execCommand("copy");
                    showCopied();
                  }} finally {{
                    document.body.removeChild(ta);
                  }}
                }});
              }})();
            </script>
            """,
            unsafe_allow_javascript=True,
        )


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
        _render_my_year_view(year_df, int(selected_year))
    else:
        _render_group_recap_view(year_df, int(selected_year))
