import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import path from "node:path";

const SHEET_CSV_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vRePCvC9b_RY80n7ulOgVQQwKEWi5GZm8gDeyl7UTaTBONtAOqOsNgGGRm5R9vQtoospZ7RaPbIupBp/pub?gid=0&single=true&output=csv";

function readDefaultSeasonYear(): string {
  try {
    const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../seasons.json"), "utf-8")) as {
      defaultYear?: number;
    };
    if (typeof raw.defaultYear === "number" && Number.isFinite(raw.defaultYear)) {
      return String(raw.defaultYear);
    }
  } catch {
    // Fall back if seasons.json cannot be read
  }
  return "2026";
}

function localApiProxyPlugin(): Plugin {
  let cachedCsv: string | null = null;
  let cachedAt = 0;
  const TTL_MS = 5 * 60 * 1000;

  return {
    name: "local-api-proxy",
    configureServer(server) {
      server.middlewares.use("/api/routes", (req, res) => {
        try {
          const url = new URL(req.url ?? "/", "http://127.0.0.1");
          const year = (url.searchParams.get("year") ?? readDefaultSeasonYear()).trim().toLowerCase();
          if (year === "all") {
            const pubDir = path.resolve(__dirname, "public");
            const files = fs
              .readdirSync(pubDir)
              .filter((f) => /^routes-\d{4}\.json$/.test(f))
              .sort();
            if (files.length === 0) {
              res.statusCode = 404;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ error: "Not found" }));
              return;
            }
            const merged: Array<Record<string, unknown>> = [];
            for (const f of files) {
              const raw = JSON.parse(fs.readFileSync(path.join(pubDir, f), "utf-8")) as {
                activities?: Array<Record<string, unknown>>;
              };
              if (Array.isArray(raw.activities)) merged.push(...raw.activities);
            }
            merged.sort(
              (a, b) =>
                String(a.dateStr ?? "").localeCompare(String(b.dateStr ?? "")) ||
                (Number(a.startTs ?? 0) - Number(b.startTs ?? 0)) ||
                String(a.id ?? "").localeCompare(String(b.id ?? "")),
            );
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.setHeader("X-Data-Source", "local-file");
            res.end(
              JSON.stringify({
                version: 1,
                year: "all",
                epsilonM: 3,
                generatedAt: new Date().toISOString(),
                count: merged.length,
                activities: merged,
              }),
            );
            return;
          }
          if (!/^\d{4}$/.test(year)) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ error: "Invalid year" }));
            return;
          }
          const routesPath = path.resolve(__dirname, `public/routes-${year}.json`);
          if (fs.existsSync(routesPath)) {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.setHeader("X-Data-Source", "local-file");
            res.end(fs.readFileSync(routesPath, "utf-8"));
            return;
          }
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Not found" }));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Unknown error" }));
        }
      });

      server.middlewares.use("/api/sheet", async (req, res) => {
        try {
          const url = new URL(req.url ?? "/", "http://127.0.0.1");
          const forceRefresh = url.searchParams.get("refresh") === "1";
          const now = Date.now();

          if (!forceRefresh && cachedCsv && now - cachedAt < TTL_MS) {
            res.setHeader("Content-Type", "text/csv; charset=utf-8");
            res.setHeader("X-Data-Source", "cache");
            res.end(cachedCsv);
            return;
          }

          try {
            const upstream = await fetch(SHEET_CSV_URL, {
              headers: { "User-Agent": "SleepCompWeb/1.0" },
              signal: AbortSignal.timeout(8000),
            });
            if (!upstream.ok) {
              throw new Error(`Upstream HTTP ${upstream.status}`);
            }
            const text = await upstream.text();
            if (text.includes("Distance (km)") && text.length > 500) {
              cachedCsv = text;
              cachedAt = now;
              res.setHeader("Content-Type", "text/csv; charset=utf-8");
              res.setHeader("X-Data-Source", "live");
              res.end(text);
              return;
            }
          } catch {
            // Fall through to bundled snapshot
          }

          const fallbackPath = path.resolve(__dirname, "public/data-2026.csv");
          if (fs.existsSync(fallbackPath)) {
            res.setHeader("Content-Type", "text/csv; charset=utf-8");
            res.setHeader("X-Data-Source", "snapshot");
            res.end(fs.readFileSync(fallbackPath, "utf-8"));
            return;
          }

          res.statusCode = 502;
          res.end("Failed to load sheet CSV");
        } catch (err) {
          res.statusCode = 500;
          res.end(err instanceof Error ? err.message : "Unknown error");
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localApiProxyPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          echarts: ["echarts"],
          maplibre: ["maplibre-gl"],
          h3: ["h3-js"],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: "127.0.0.1",
    fs: {
      allow: [".."],
    },
  },
});
