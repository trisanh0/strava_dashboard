import { useId } from "react";
import { EVEREST_HEIGHT_M } from "../lib/constants";

interface ScaleVisualsProps {
  totalElevationM: number;
  totalTimeMin: number;
  isDark: boolean;
}

const PEAK_POLY: [number, number][] = [
  [0, 40],
  [13.5, 19],
  [19.5, 22.5],
  [29.5, 2],
  [39.5, 20],
  [44.5, 17],
  [57, 40],
];

function peakPoints(ox: number, oy: number): string {
  return PEAK_POLY.map(([x, y]) => `${(ox + x).toFixed(1)},${(oy + y).toFixed(1)}`).join(" ");
}

function EverestPeaks({ totalElevationM, isDark }: { totalElevationM: number; isDark: boolean }) {
  const uid = useId().replace(/:/g, "");
  const everests = Math.max(0, totalElevationM / EVEREST_HEIGHT_M);
  const count = Math.max(1, Math.min(20, Math.ceil(everests || 1)));
  const cols = Math.min(count, 4);
  const rows = Math.ceil(count / cols);
  const w = 57;
  const h = 40;
  const gx = 10;
  const gy = 10;
  const pad = 6;
  const vbW = pad * 2 + cols * w + (cols - 1) * gx;
  const vbH = pad * 2 + rows * h + (rows - 1) * gy;

  const fillColor = isDark ? "#38bdf8" : "#0284c7";
  const ghostFill = isDark ? "rgba(161,161,170,0.14)" : "rgba(9,9,11,0.06)";
  const ghostStroke = isDark ? "rgba(161,161,170,0.38)" : "rgba(9,9,11,0.2)";

  return (
    <svg viewBox={`0 0 ${vbW} ${vbH}`} className="w-full max-w-[320px]" role="img" aria-label={`${everests.toFixed(2)} times Mt Everest`}>
      <defs>
        {Array.from({ length: count }).map((_, i) => {
          const r = Math.floor(i / cols);
          const oy = pad + r * (h + gy);
          const frac = Math.min(1, Math.max(0, everests - i));
          const clipH = h * frac;
          return (
            <clipPath key={i} id={`${uid}-ev-${i}`}>
              <rect x={0} y={oy + h - clipH} width={vbW} height={clipH} />
            </clipPath>
          );
        })}
      </defs>
      {Array.from({ length: count }).map((_, i) => {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const ox = pad + c * (w + gx);
        const oy = pad + r * (h + gy);
        const pts = peakPoints(ox, oy);
        const frac = Math.min(1, Math.max(0, everests - i));
        return (
          <g key={i}>
            <polygon points={pts} fill={ghostFill} stroke={ghostStroke} strokeWidth={1} strokeLinejoin="round" />
            {frac > 0 && (
              <polygon
                points={pts}
                fill={fillColor}
                fillOpacity={0.88}
                clipPath={`url(#${uid}-ev-${i})`}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

function SunGlyph({ cx, cy, size, fill, opacity = 1 }: { cx: number; cy: number; size: number; fill: string; opacity?: number }) {
  const coreR = size * 0.24;
  const rIn = size * 0.34;
  const rOut = size * 0.47;
  const rays = [0, 45, 90, 135, 180, 225, 270, 315];

  return (
    <g fill={fill} stroke={fill} opacity={opacity}>
      <circle cx={cx} cy={cy} r={coreR} stroke="none" />
      {rays.map((deg) => {
        const rad = (deg * Math.PI) / 180;
        return (
          <line
            key={deg}
            x1={cx + Math.cos(rad) * rIn}
            y1={cy + Math.sin(rad) * rIn}
            x2={cx + Math.cos(rad) * rOut}
            y2={cy + Math.sin(rad) * rOut}
            strokeWidth={Math.max(1.2, size * 0.08)}
            strokeLinecap="round"
          />
        );
      })}
    </g>
  );
}

function MovingTimeSuns({ totalTimeMin, isDark }: { totalTimeMin: number; isDark: boolean }) {
  const uid = useId().replace(/:/g, "");
  const totalDays = Math.max(0, totalTimeMin / 1440);
  const count = Math.max(1, Math.min(120, Math.ceil(totalDays || 1)));
  const cols = 15;
  const rows = Math.ceil(count / cols);
  const size = 18;
  const gap = 5;
  const pad = 4;
  const vbW = pad * 2 + cols * size + (cols - 1) * gap;
  const vbH = pad * 2 + rows * size + (rows - 1) * gap;

  const activeColor = isDark ? "#f59e0b" : "#d97706";
  const ghostColor = isDark ? "rgba(161,161,170,0.22)" : "rgba(9,9,11,0.12)";

  return (
    <svg viewBox={`0 0 ${vbW} ${vbH}`} className="w-full" role="img" aria-label={`${totalDays.toFixed(1)} days of moving time`}>
      <defs>
        {Array.from({ length: count }).map((_, i) => {
          const frac = Math.min(1, Math.max(0, totalDays - i));
          if (frac >= 1 || frac <= 0) return null;
          const r = Math.floor(i / cols);
          const c = i % cols;
          const x = pad + c * (size + gap);
          const y = pad + r * (size + gap);
          return (
            <clipPath key={i} id={`${uid}-sun-${i}`}>
              <rect x={x} y={y} width={size * frac} height={size} />
            </clipPath>
          );
        })}
      </defs>
      {Array.from({ length: count }).map((_, i) => {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const x = pad + c * (size + gap);
        const y = pad + r * (size + gap);
        const cx = x + size / 2;
        const cy = y + size / 2;
        const frac = Math.min(1, Math.max(0, totalDays - i));
        return (
          <g key={i}>
            <SunGlyph cx={cx} cy={cy} size={size} fill={ghostColor} />
            {frac >= 1 && <SunGlyph cx={cx} cy={cy} size={size} fill={activeColor} />}
            {frac > 0 && frac < 1 && (
              <g clipPath={`url(#${uid}-sun-${i})`}>
                <SunGlyph cx={cx} cy={cy} size={size} fill={activeColor} />
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function ScaleVisuals({ totalElevationM, totalTimeMin, isDark }: ScaleVisualsProps) {
  const everests = totalElevationM / EVEREST_HEIGHT_M;
  const totalHours = totalTimeMin / 60;
  const totalDays = totalHours / 24;

  return (
    <div className="grid grid-cols-1 divide-y divide-[var(--border)] overflow-hidden rounded-[4px] border border-[var(--border)] bg-[var(--surface)] md:grid-cols-2 md:divide-x md:divide-y-0">
      <div className="flex flex-col justify-between p-4 sm:p-5">
        <div>
          <div className="text-xs font-semibold text-[var(--text-muted)]">
            Elevation gained
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5">
            <span className="font-display text-3xl font-extrabold leading-none tracking-tight tabular-nums text-[var(--text)]">
              {everests.toFixed(2)}× Mt Everest
            </span>
            <span className="text-xs tabular-nums text-[var(--text-muted)]">
              +{Math.round(totalElevationM).toLocaleString("en-US")} m · 8,849 m/peak
            </span>
          </div>
        </div>
        <div className="mt-5 flex items-center justify-center">
          <EverestPeaks totalElevationM={totalElevationM} isDark={isDark} />
        </div>
      </div>

      <div className="flex flex-col justify-between p-4 sm:p-5">
        <div>
          <div className="text-xs font-semibold text-[var(--text-muted)]">
            Moving time
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5">
            <span className="font-display text-3xl font-extrabold leading-none tracking-tight tabular-nums text-[var(--text)]">
              {totalDays.toFixed(1)} days
            </span>
            <span className="text-xs tabular-nums text-[var(--text-muted)]">
              {Math.round(totalHours).toLocaleString("en-US")} hours · each sun = 24h
            </span>
          </div>
        </div>
        <div className="mt-5">
          <MovingTimeSuns totalTimeMin={totalTimeMin} isDark={isDark} />
        </div>
      </div>
    </div>
  );
}
