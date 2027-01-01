import { useEffect, useRef } from "react";
import { type SeasonConfig, getTeamColor, getTeamMapRamp } from "../lib/seasons";

interface ConfettiCanvasProps {
  enabled: boolean;
  isDark: boolean;
  season: SeasonConfig;
  winningTeam?: string | null;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rotation: number;
  rotSpeed: number;
  tilt: number;
  tiltSpeed: number;
  swayPhase: number;
  swayFreq: number;
  swayAmp: number;
  color: string;
  alpha: number;
  ambient: boolean;
}

const DARK_ACCENTS = ["#fbbf24", "#f8fafc", "#cbd5e1"];
const LIGHT_ACCENTS = ["#d97706", "#f59e0b", "#e2e8f0"];

function getSeasonPalette(
  season: SeasonConfig,
  isDark: boolean,
  winningTeam: string | null,
): string[] {
  const accents = isDark ? DARK_ACCENTS : LIGHT_ACCENTS;
  if (winningTeam && season.teams.some((t) => t.id === winningTeam)) {
    const winBase = getTeamColor(winningTeam, isDark, season);
    const ramp = getTeamMapRamp(winningTeam, isDark, season);
    const winBright = isDark ? ramp[3] : ramp[1];
    const winDeep = isDark ? ramp[1] : ramp[3];
    const others = season.teams
      .filter((t) => t.id !== winningTeam)
      .map((t) => getTeamColor(t.id, isDark, season));
    // Heavily weighted toward winning team shades, with gold/light sparkle and a small nod to runners-up
    return [
      winBase,
      winBase,
      winBase,
      winBase,
      winBase,
      winBright,
      winBright,
      winDeep,
      winDeep,
      accents[0],
      accents[1],
      ...others.slice(0, 1),
    ];
  }
  const teamColors = season.teams.map((t) => getTeamColor(t.id, isDark, season));
  return [...teamColors, ...accents];
}

const BURST_COUNT = 190;
const AMBIENT_COUNT = 52;

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function makeBurstParticle(w: number, h: number, palette: string[], origin: "left" | "right" | "center"): Particle {
  let x = w * 0.5;
  let y = h * 0.08;
  let vx = rand(-220, 220);
  let vy = rand(-180, -40);

  if (origin === "left") {
    x = w * rand(0.05, 0.24);
    y = h * rand(0.03, 0.16);
    vx = rand(120, 440);
    vy = rand(-280, -60);
  } else if (origin === "right") {
    x = w * rand(0.76, 0.95);
    y = h * rand(0.03, 0.16);
    vx = rand(-440, -120);
    vy = rand(-280, -60);
  } else {
    x = w * rand(0.28, 0.72);
    y = h * rand(0.0, 0.1);
    vx = rand(-260, 260);
    vy = rand(-240, -50);
  }

  const isRibbon = Math.random() < 0.22;
  return {
    x,
    y,
    vx,
    vy,
    w: isRibbon ? rand(10, 16) : rand(6, 10.5),
    h: isRibbon ? rand(2.5, 4) : rand(3.5, 6),
    rotation: rand(0, Math.PI * 2),
    rotSpeed: rand(-6, 6),
    tilt: rand(0, Math.PI * 2),
    tiltSpeed: rand(4, 10),
    swayPhase: rand(0, Math.PI * 2),
    swayFreq: rand(1.4, 2.8),
    swayAmp: rand(12, 26),
    color: pick(palette),
    alpha: rand(0.8, 0.96),
    ambient: false,
  };
}

function makeAmbientParticle(w: number, h: number, palette: string[], isDark: boolean, startAbove: boolean): Particle {
  const isRibbon = Math.random() < 0.2;
  return {
    x: rand(0, w),
    y: startAbove ? rand(-160, -12) : rand(-h * 0.6, h),
    vx: rand(-10, 10),
    vy: rand(26, 52),
    w: isRibbon ? rand(9, 14) : rand(5, 8.5),
    h: isRibbon ? rand(2.2, 3.6) : rand(3, 5),
    rotation: rand(0, Math.PI * 2),
    rotSpeed: rand(-1.8, 1.8),
    tilt: rand(0, Math.PI * 2),
    tiltSpeed: rand(1.4, 3.2),
    swayPhase: rand(0, Math.PI * 2),
    swayFreq: rand(0.7, 1.4),
    swayAmp: rand(16, 34),
    color: pick(palette),
    alpha: isDark ? rand(0.46, 0.68) : rand(0.54, 0.78),
    ambient: true,
  };
}

export function ConfettiCanvas({
  enabled,
  isDark,
  season,
  winningTeam = null,
}: ConfettiCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDarkRef = useRef(isDark);
  const seasonRef = useRef(season);
  const winningTeamRef = useRef(winningTeam);
  isDarkRef.current = isDark;
  seasonRef.current = season;
  winningTeamRef.current = winningTeam;

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const palette = getSeasonPalette(
      seasonRef.current,
      isDarkRef.current,
      winningTeamRef.current,
    );
    const particles: Particle[] = [];

    for (let i = 0; i < BURST_COUNT; i++) {
      const origin: "left" | "right" | "center" =
        i % 3 === 0 ? "left" : i % 3 === 1 ? "right" : "center";
      particles.push(makeBurstParticle(width, height, palette, origin));
    }

    let ambientSpawned = 0;
    let elapsed = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      if (document.hidden) {
        lastTs = now;
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      elapsed += dt;

      // Ease in gentle ambient slow fall once initial burst starts petering out
      if (elapsed > 1.0 && ambientSpawned < AMBIENT_COUNT) {
        const curPalette = getSeasonPalette(
          seasonRef.current,
          isDarkRef.current,
          winningTeamRef.current,
        );
        const targetAmbient = Math.min(AMBIENT_COUNT, Math.floor((elapsed - 1.0) * 14));
        while (ambientSpawned < targetAmbient) {
          particles.push(makeAmbientParticle(width, height, curPalette, isDarkRef.current, true));
          ambientSpawned++;
        }
      }

      ctx.clearRect(0, 0, width, height);

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.swayPhase += p.swayFreq * dt;
        p.rotation += p.rotSpeed * dt;
        p.tilt += p.tiltSpeed * dt;

        if (!p.ambient) {
          // Burst physics: drag + gravity
          const drag = Math.pow(0.45, dt);
          p.vx *= drag;
          p.vy += 320 * dt;
          if (p.vy > 210) p.vy = 210;
          p.x += (p.vx + Math.sin(p.swayPhase) * p.swayAmp) * dt;
          p.y += p.vy * dt;

          // Fade slightly in the last 25% of viewport before removing
          const fadeFactor = p.y > height * 0.72 ? Math.max(0, 1 - (p.y - height * 0.72) / (height * 0.28)) : 1;
          if (p.y > height + 24 || p.x < -60 || p.x > width + 60) {
            particles.splice(i, 1);
            continue;
          }

          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.scale(1, Math.max(0.2, Math.abs(Math.cos(p.tilt))));
          ctx.globalAlpha = p.alpha * fadeFactor;
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          ctx.restore();
        } else {
          // Passive slow fall
          p.x += (p.vx + Math.sin(p.swayPhase) * p.swayAmp) * dt;
          p.y += p.vy * dt;

          if (p.y > height + 20) {
            const curPalette = getSeasonPalette(
              seasonRef.current,
              isDarkRef.current,
              winningTeamRef.current,
            );
            p.x = rand(0, width);
            p.y = rand(-48, -12);
            p.color = pick(curPalette);
            p.alpha = isDarkRef.current ? rand(0.46, 0.68) : rand(0.54, 0.78);
          } else if (p.x < -30) {
            p.x = width + 20;
          } else if (p.x > width + 30) {
            p.x = -20;
          }

          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.scale(1, Math.max(0.25, Math.abs(Math.cos(p.tilt))));
          ctx.globalAlpha = p.alpha;
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (!document.hidden) lastTs = performance.now();
    };

    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, winningTeam]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30"
    />
  );
}
