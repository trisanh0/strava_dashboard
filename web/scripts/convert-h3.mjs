import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { latLngToCell } from "h3-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, "../public/territory-sample.json");
const RESOLUTIONS = [8, 9, 10];
const MAX_STEP_M = 40;
const MAX_INTERP_POINTS = 250; // guard against GPS dropouts / teleport jumps

function approxDistMeters(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const meanLat = ((lat1 + lat2) / 2) * rad;
  const dx = dLon * Math.cos(meanLat) * 6371000;
  const dy = dLat * 6371000;
  return Math.sqrt(dx * dx + dy * dy);
}

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on("data", (c) => chunks.push(c));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

async function main() {
  const raw = await readStdin();
  const payload = JSON.parse(raw);

  const uniqueByRes = { 8: new Set(), 9: new Set(), 10: new Set() };
  const activities = [];

  for (const act of payload.activities || []) {
    const latlng = Array.isArray(act.latlng) ? act.latlng : [];
    if (latlng.length === 0) continue;

    const sets = { 8: new Set(), 9: new Set(), 10: new Set() };

    for (let i = 0; i < latlng.length; i++) {
      const pt = latlng[i];
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lat = Number(pt[0]);
      const lon = Number(pt[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

      for (const res of RESOLUTIONS) {
        sets[res].add(latLngToCell(lat, lon, res));
      }

      if (i > 0) {
        const prev = latlng[i - 1];
        if (Array.isArray(prev) && prev.length >= 2) {
          const pLat = Number(prev[0]);
          const pLon = Number(prev[1]);
          if (Number.isFinite(pLat) && Number.isFinite(pLon)) {
            const dist = approxDistMeters(pLat, pLon, lat, lon);
            // Skip interpolating huge GPS pauses/jumps (> 2km)
            if (dist > MAX_STEP_M && dist < 2000) {
              const steps = Math.min(MAX_INTERP_POINTS, Math.ceil(dist / MAX_STEP_M));
              for (let s = 1; s < steps; s++) {
                const f = s / steps;
                const iLat = pLat + (lat - pLat) * f;
                const iLon = pLon + (lon - pLon) * f;
                for (const res of RESOLUTIONS) {
                  sets[res].add(latLngToCell(iLat, iLon, res));
                }
              }
            }
          }
        }
      }
    }

    const h3 = {};
    for (const res of RESOLUTIONS) {
      const arr = Array.from(sets[res]);
      h3[String(res)] = arr;
      for (const cell of arr) uniqueByRes[res].add(cell);
    }

    activities.push({
      id: String(act.id),
      name: String(act.name),
      team: String(act.team),
      type: String(act.type),
      dateStr: String(act.dateStr),
      distanceKm: Number(Number(act.distanceKm || 0).toFixed(2)),
      effort: Number(Number(act.effort || 0).toFixed(2)),
      h3,
    });
  }

  const dates = activities.map((a) => a.dateStr).filter(Boolean).sort();
  const output = {
    generatedAt: new Date().toISOString(),
    fetchedActivities: Number(payload.fetchedActivities || 0),
    gpsActivities: activities.length,
    skippedNoMap: Number(payload.skippedNoMap || 0),
    skippedErrors: Number(payload.skippedErrors || 0),
    dateRange: {
      start: dates[0] || "",
      end: dates[dates.length - 1] || "",
    },
    activities,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const jsonText = JSON.stringify(output);
  fs.writeFileSync(OUT_PATH, jsonText, "utf8");

  const sizeKb = (Buffer.byteLength(jsonText, "utf8") / 1024).toFixed(1);
  console.log(
    JSON.stringify({
      outPath: OUT_PATH,
      sizeKb: Number(sizeKb),
      fetchedActivities: output.fetchedActivities,
      gpsActivities: output.gpsActivities,
      skippedNoMap: output.skippedNoMap,
      skippedErrors: output.skippedErrors,
      dateRange: output.dateRange,
      uniqueHexes: {
        res8: uniqueByRes[8].size,
        res9: uniqueByRes[9].size,
        res10: uniqueByRes[10].size,
      },
    }),
  );
}

main().catch((err) => {
  console.error("convert-h3 failed:", err);
  process.exit(1);
});
