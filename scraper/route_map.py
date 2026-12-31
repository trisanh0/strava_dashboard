"""Render dark-mode GPS route mini-map PNGs for Discord embeds using Esri canvas tiles."""

import io
import logging
import math
from typing import List, Optional, Tuple

import requests

from scraper.routes_etl import decode_polyline

logger = logging.getLogger(__name__)

try:
    from PIL import Image, ImageDraw
except ImportError:  # pragma: no cover - optional at runtime if Pillow is missing
    Image = None  # type: ignore[assignment]
    ImageDraw = None  # type: ignore[assignment]

TILE_SIZE = 256
MIN_ZOOM = 8
MAX_ZOOM = 16
PAD_X = 48
PAD_Y = 36
ESRI_DARK_TILE_URL = (
    "https://services.arcgisonline.com/ArcGIS/rest/services/"
    "Canvas/World_Dark_Gray_Base/MapServer/tile/{zoom}/{ty}/{tx}"
)

_BG_RGB = (20, 25, 35)
_GRID_RGB = (30, 38, 54)
_RING_RGBA = (15, 18, 24, 255)
_START_RGBA = (16, 185, 129, 255)


def _clamp_lat(lat: float) -> float:
    return max(-85.0511, min(85.0511, lat))


def _lon_lat_to_world_px(lon: float, lat: float, zoom: int) -> Tuple[float, float]:
    world_size = TILE_SIZE * (2 ** zoom)
    x = ((lon + 180.0) / 360.0) * world_size
    sin_lat = math.sin(math.radians(_clamp_lat(lat)))
    y = (0.5 - math.log((1.0 + sin_lat) / (1.0 - sin_lat)) / (4.0 * math.pi)) * world_size
    return x, y


def _hex_to_rgb(hex_color: str) -> Tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) == 6:
        try:
            return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))
        except ValueError:
            pass
    return (59, 130, 246)


def _choose_zoom(
    min_lon: float,
    max_lon: float,
    min_lat: float,
    max_lat: float,
    width: int,
    height: int,
) -> int:
    avail_w = max(40, width - PAD_X * 2)
    avail_h = max(40, height - PAD_Y * 2)
    for z in range(MAX_ZOOM, MIN_ZOOM - 1, -1):
        x1, y1 = _lon_lat_to_world_px(min_lon, max_lat, z)
        x2, y2 = _lon_lat_to_world_px(max_lon, min_lat, z)
        if abs(x2 - x1) <= avail_w and abs(y2 - y1) <= avail_h:
            return z
    return MIN_ZOOM


def _fetch_tile(zoom: int, tx: int, ty: int, timeout: float) -> Optional["Image.Image"]:
    url = ESRI_DARK_TILE_URL.format(zoom=zoom, ty=ty, tx=tx)
    try:
        res = requests.get(
            url,
            headers={"User-Agent": "SleepCompBot/1.0"},
            timeout=timeout,
        )
        if res.status_code != 200 or not res.content:
            return None
        return Image.open(io.BytesIO(res.content)).convert("RGB")
    except Exception as exc:
        logger.debug(f"Tile fetch failed ({zoom}/{ty}/{tx}): {exc}")
        return None


def _draw_fallback_grid(draw: "ImageDraw.ImageDraw", w: int, h: int, step: int = 48) -> None:
    for x in range(0, w, step):
        draw.line([(x, 0), (x, h)], fill=_GRID_RGB, width=1)
    for y in range(0, h, step):
        draw.line([(0, y), (w, y)], fill=_GRID_RGB, width=1)


def render_route_map_png(
    poly: str,
    color_hex: str,
    width: int = 640,
    height: int = 260,
    tile_timeout: float = 6.0,
) -> Optional[bytes]:
    """Render a crisp 2x-supersampled dark-mode mini-map PNG for an encoded polyline."""
    if not poly or Image is None or ImageDraw is None:
        return None

    try:
        # scraper.routes_etl.decode_polyline returns (lat, lon) tuples
        coords = decode_polyline(poly)
        if len(coords) < 2:
            return None

        lats = [c[0] for c in coords]
        lons = [c[1] for c in coords]
        min_lat, max_lat = min(lats), max(lats)
        min_lon, max_lon = min(lons), max(lons)

        zoom = _choose_zoom(min_lon, max_lon, min_lat, max_lat, width, height)
        bx1, by1 = _lon_lat_to_world_px(min_lon, max_lat, zoom)
        bx2, by2 = _lon_lat_to_world_px(max_lon, min_lat, zoom)
        center_x = (bx1 + bx2) / 2.0
        center_y = (by1 + by2) / 2.0
        origin_x = center_x - width / 2.0
        origin_y = center_y - height / 2.0

        scale = 2
        hi_w = width * scale
        hi_h = height * scale
        canvas = Image.new("RGB", (hi_w, hi_h), _BG_RGB)

        max_tile_idx = 2 ** zoom
        tx_start = math.floor(origin_x / TILE_SIZE)
        tx_end = math.floor((origin_x + width) / TILE_SIZE)
        ty_start = math.floor(origin_y / TILE_SIZE)
        ty_end = math.floor((origin_y + height) / TILE_SIZE)

        tiles_pasted = 0
        for tx in range(tx_start, tx_end + 1):
            wrapped_tx = ((tx % max_tile_idx) + max_tile_idx) % max_tile_idx
            for ty in range(ty_start, ty_end + 1):
                if ty < 0 or ty >= max_tile_idx:
                    continue
                tile_img = _fetch_tile(zoom, wrapped_tx, ty, timeout=tile_timeout)
                if tile_img is None:
                    continue
                px = int(round((tx * TILE_SIZE - origin_x) * scale))
                py = int(round((ty * TILE_SIZE - origin_y) * scale))
                tile_hi = tile_img.resize((TILE_SIZE * scale, TILE_SIZE * scale), Image.Resampling.BILINEAR)
                canvas.paste(tile_hi, (px, py))
                tiles_pasted += 1

        if tiles_pasted == 0:
            bg_draw = ImageDraw.Draw(canvas)
            _draw_fallback_grid(bg_draw, hi_w, hi_h, step=48)

        pts: List[Tuple[float, float]] = []
        for lat, lon in coords:
            wx, wy = _lon_lat_to_world_px(lon, lat, zoom)
            pts.append(((wx - origin_x) * scale, (wy - origin_y) * scale))

        r, g, b = _hex_to_rgb(color_hex)
        base_rgba = canvas.convert("RGBA")

        # Soft outer route glow
        glow = Image.new("RGBA", (hi_w, hi_h), (0, 0, 0, 0))
        glow_draw = ImageDraw.Draw(glow)
        glow_draw.line(pts, fill=(r, g, b, 68), width=11, joint="curve")
        base_rgba = Image.alpha_composite(base_rgba, glow)

        # Crisp route core + start/end markers
        overlay = Image.new("RGBA", (hi_w, hi_h), (0, 0, 0, 0))
        ov_draw = ImageDraw.Draw(overlay)
        ov_draw.line(pts, fill=(r, g, b, 255), width=4, joint="curve")

        sx, sy = pts[0]
        ex, ey = pts[-1]
        ov_draw.ellipse((sx - 10, sy - 10, sx + 10, sy + 10), fill=_RING_RGBA)
        ov_draw.ellipse((sx - 7, sy - 7, sx + 7, sy + 7), fill=_START_RGBA)
        ov_draw.ellipse((ex - 10, ey - 10, ex + 10, ey + 10), fill=_RING_RGBA)
        ov_draw.ellipse((ex - 7, ey - 7, ex + 7, ey + 7), fill=(r, g, b, 255))

        composed = Image.alpha_composite(base_rgba, overlay).convert("RGB")
        final_img = composed.resize((width, height), Image.Resampling.LANCZOS)

        buf = io.BytesIO()
        final_img.save(buf, format="PNG", optimize=True)
        return buf.getvalue()
    except Exception as exc:
        logger.warning(f"Failed to render route mini-map PNG: {exc}")
        return None
