"""Pure-stdlib ETL helpers for Strava GPS streams -> simplified encoded polylines."""

import math
import re
from typing import Any, Dict, List, Optional, Sequence, Tuple

_JS_ESCAPE_RE = re.compile(r"\\(u[0-9a-fA-F]{4}|.)")
_JS_ESCAPE_MAP = {
    "n": "\n",
    "r": "\r",
    "t": "\t",
    "b": "\b",
    "f": "\f",
    "\\": "\\",
    '"': '"',
    "'": "'",
    "/": "/",
}

_METERS_PER_DEG_LAT = 111320.0


def unescape_js_str(raw: str) -> str:
    """Decode Rails escape_javascript string literals cleanly."""

    def _replace(match: re.Match[str]) -> str:
        esc = match.group(1)
        if esc.startswith("u") and len(esc) == 5:
            return chr(int(esc[1:], 16))
        return _JS_ESCAPE_MAP.get(esc, esc)

    return _JS_ESCAPE_RE.sub(_replace, raw)


def _clean_points(latlng: Sequence[Sequence[float]]) -> List[Tuple[float, float]]:
    """Validate finite (lat, lon) pairs and drop consecutive duplicates."""
    cleaned: List[Tuple[float, float]] = []
    for pt in latlng:
        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
            continue
        try:
            lat = float(pt[0])
            lon = float(pt[1])
        except (TypeError, ValueError):
            continue
        if not (math.isfinite(lat) and math.isfinite(lon)):
            continue
        if lat < -90.0 or lat > 90.0 or lon < -180.0 or lon > 180.0:
            continue
        if cleaned and cleaned[-1][0] == lat and cleaned[-1][1] == lon:
            continue
        cleaned.append((lat, lon))
    return cleaned


def _perp_distance_m(
    p: Tuple[float, float],
    a: Tuple[float, float],
    b: Tuple[float, float],
    lon_scale_m: float,
) -> float:
    """Perpendicular distance in meters from point p to segment a-b using local equirectangular scaling."""
    px = p[1] * lon_scale_m
    py = p[0] * _METERS_PER_DEG_LAT
    ax = a[1] * lon_scale_m
    ay = a[0] * _METERS_PER_DEG_LAT
    bx = b[1] * lon_scale_m
    by = b[0] * _METERS_PER_DEG_LAT

    dx = bx - ax
    dy = by - ay
    seg_len_sq = dx * dx + dy * dy
    if seg_len_sq == 0.0:
        return math.hypot(px - ax, py - ay)

    t = ((px - ax) * dx + (py - ay) * dy) / seg_len_sq
    if t <= 0.0:
        return math.hypot(px - ax, py - ay)
    if t >= 1.0:
        return math.hypot(px - bx, py - by)

    proj_x = ax + t * dx
    proj_y = ay + t * dy
    return math.hypot(px - proj_x, py - proj_y)


def rdp_simplify(
    points: Sequence[Tuple[float, float]],
    epsilon_m: float = 3.0,
) -> List[Tuple[float, float]]:
    """Iteratively simplify (lat, lon) points with Ramer-Douglas-Peucker in meters."""
    pts = _clean_points(points)
    n = len(pts)
    if n <= 2 or epsilon_m <= 0.0:
        return pts

    mean_lat = sum(p[0] for p in pts) / n
    lon_scale_m = _METERS_PER_DEG_LAT * math.cos(math.radians(mean_lat))

    keep = [False] * n
    keep[0] = True
    keep[n - 1] = True

    stack: List[Tuple[int, int]] = [(0, n - 1)]
    while stack:
        start, end = stack.pop()
        if end - start <= 1:
            continue

        a = pts[start]
        b = pts[end]
        max_dist = -1.0
        max_idx = start

        for i in range(start + 1, end):
            d = _perp_distance_m(pts[i], a, b, lon_scale_m)
            if d > max_dist:
                max_dist = d
                max_idx = i

        if max_dist > epsilon_m:
            keep[max_idx] = True
            stack.append((start, max_idx))
            stack.append((max_idx, end))

    return [pts[i] for i in range(n) if keep[i]]


def _encode_signed_value(value: int) -> str:
    """Encode a single delta integer using Google Encoded Polyline rules."""
    v = value << 1
    if value < 0:
        v = ~v
    chunks: List[str] = []
    while v >= 0x20:
        chunks.append(chr((0x20 | (v & 0x1F)) + 63))
        v >>= 5
    chunks.append(chr(v + 63))
    return "".join(chunks)


def encode_polyline(points: Sequence[Tuple[float, float]]) -> str:
    """Encode (lat, lon) points into a Google Encoded Polyline string (precision 1e-5 deg)."""
    out: List[str] = []
    prev_lat = 0
    prev_lon = 0

    for lat, lon in points:
        ilat = round(lat * 1e5)
        ilon = round(lon * 1e5)
        out.append(_encode_signed_value(ilat - prev_lat))
        out.append(_encode_signed_value(ilon - prev_lon))
        prev_lat = ilat
        prev_lon = ilon

    return "".join(out)


def decode_polyline(encoded: str) -> List[Tuple[float, float]]:
    """Decode a Google Encoded Polyline string back into (lat, lon) pairs."""
    points: List[Tuple[float, float]] = []
    idx = 0
    length = len(encoded)
    lat = 0
    lon = 0

    while idx < length:
        for is_lon in (False, True):
            result = 0
            shift = 0
            while idx < length:
                b = ord(encoded[idx]) - 63
                idx += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if (result & 1) else (result >> 1)
            if is_lon:
                lon += delta
            else:
                lat += delta
        points.append((round(lat / 1e5, 5), round(lon / 1e5, 5)))

    return points


def compute_bbox(points: Sequence[Tuple[float, float]]) -> List[float]:
    """Return [min_lon, min_lat, max_lon, max_lat] rounded to 5 decimals."""
    lats = [p[0] for p in points]
    lons = [p[1] for p in points]
    return [
        round(min(lons), 5),
        round(min(lats), 5),
        round(max(lons), 5),
        round(max(lats), 5),
    ]


def process_activity_stream(
    meta: Dict[str, Any],
    latlng: Sequence[Sequence[float]],
    epsilon_m: float = 3.0,
) -> Optional[Dict[str, Any]]:
    """Validate, simplify (RDP), and encode an activity GPS stream into canonical format."""
    clean_pts = _clean_points(latlng)
    if len(clean_pts) < 2:
        return None

    simplified = rdp_simplify(clean_pts, epsilon_m=epsilon_m)
    if len(simplified) < 2:
        return None

    return {
        "id": str(meta["id"]),
        "name": str(meta["name"]),
        "team": str(meta["team"]),
        "type": str(meta["type"]),
        "title": str(meta.get("title") or ""),
        "dateStr": str(meta["dateStr"]),
        "startTs": int(meta["startTs"]),
        "distanceKm": float(meta["distanceKm"]),
        "effort": float(meta["effort"]),
        "rawPts": len(clean_pts),
        "pts": len(simplified),
        "bbox": compute_bbox(simplified),
        "poly": encode_polyline(simplified),
    }
