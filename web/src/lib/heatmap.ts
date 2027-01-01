type ColorStop = readonly [number, number, number, number, number]; // [t, r, g, b, a]

const DARK_STOPS: readonly ColorStop[] = [
  [0.0, 0, 0, 0, 0],
  [0.08, 124, 24, 88, 70],
  [0.24, 190, 24, 93, 155],
  [0.44, 244, 63, 94, 210],
  [0.68, 251, 146, 60, 238],
  [0.88, 253, 224, 71, 250],
  [1.0, 254, 249, 195, 255],
];

const LIGHT_STOPS: readonly ColorStop[] = [
  [0.0, 0, 0, 0, 0],
  [0.08, 251, 146, 60, 68],
  [0.25, 249, 115, 22, 150],
  [0.48, 234, 88, 12, 200],
  [0.72, 225, 29, 72, 235],
  [0.9, 159, 18, 57, 248],
  [1.0, 102, 12, 42, 255],
];

function buildLut(stops: readonly ColorStop[]): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let lo = stops[0];
    let hi = stops[stops.length - 1];
    for (let s = 0; s < stops.length - 1; s++) {
      if (t >= stops[s][0] && t <= stops[s + 1][0]) {
        lo = stops[s];
        hi = stops[s + 1];
        break;
      }
    }
    const span = hi[0] - lo[0] || 1;
    const f = Math.max(0, Math.min(1, (t - lo[0]) / span));
    const idx = i * 4;
    lut[idx] = Math.round(lo[1] + (hi[1] - lo[1]) * f);
    lut[idx + 1] = Math.round(lo[2] + (hi[2] - lo[2]) * f);
    lut[idx + 2] = Math.round(lo[3] + (hi[3] - lo[3]) * f);
    lut[idx + 3] = Math.round(lo[4] + (hi[4] - lo[4]) * f);
  }
  return lut;
}

const DARK_LUT = buildLut(DARK_STOPS);
const LIGHT_LUT = buildLut(LIGHT_STOPS);

/**
 * Compute per-route stroke opacity so sparse areas remain clear while busy corridors
 * accumulate smoothly through the thermal ramp without blowing out too early.
 */
export function heatmapRouteAlpha(visibleCount: number): number {
  if (visibleCount <= 0) return 0;
  return Math.max(0.06, Math.min(0.28, 1.5 / Math.sqrt(visibleCount)));
}

/**
 * Colorize an offscreen canvas whose alpha channel holds accumulated route density
 * into a multi-stop Strava-style thermal heatmap.
 */
export function colorizeDensityCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  isDark: boolean,
  dimFactor = 1,
): void {
  if (width <= 0 || height <= 0) return;
  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  const lut = isDark ? DARK_LUT : LIGHT_LUT;

  for (let p = 0; p < data.length; p += 4) {
    const rawA = data[p + 3];
    if (rawA === 0) continue;
    // Slight gamma lift so 2-3 overlapping runs already warm up visibly
    const idx = Math.min(255, Math.round(Math.pow(rawA / 255, 0.78) * 255)) * 4;
    data[p] = lut[idx];
    data[p + 1] = lut[idx + 1];
    data[p + 2] = lut[idx + 2];
    data[p + 3] = Math.round(lut[idx + 3] * dimFactor);
  }

  ctx.putImageData(img, 0, 0);
}
