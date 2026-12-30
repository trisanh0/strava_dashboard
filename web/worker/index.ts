interface Env {
  SHEET_CSV_URL?: string;
  ASSETS: {
    fetch(request: Request | URL): Promise<Response>;
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

const DEFAULT_SHEET_CSV_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vRePCvC9b_RY80n7ulOgVQQwKEWi5GZm8gDeyl7UTaTBONtAOqOsNgGGRm5R9vQtoospZ7RaPbIupBp/pub?gid=0&single=true&output=csv";

const EDGE_CACHE_KEY = "https://sleep-comp.internal/sheet-csv";
const EDGE_CACHE_TTL_SEC = 300;
const BROWSER_CACHE_TTL_SEC = 60;

async function handleSheetRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";
  const upstreamUrl = env.SHEET_CSV_URL || DEFAULT_SHEET_CSV_URL;

  const cacheStorage = caches as unknown as { default: Cache };
  const edgeCache = cacheStorage.default;
  const cacheKey = new Request(EDGE_CACHE_KEY);

  if (!forceRefresh) {
    const hit = await edgeCache.match(cacheKey);
    if (hit) {
      const body = await hit.text();
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "X-Data-Source": "cache",
          "Cache-Control": `public, max-age=${BROWSER_CACHE_TTL_SEC}`,
        },
      });
    }
  }

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: { "User-Agent": "SleepCompWeb/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (upstream.ok) {
      const text = await upstream.text();
      if (text.includes("Distance (km)") && text.length > 500) {
        const toCache = new Response(text, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Cache-Control": `public, max-age=${EDGE_CACHE_TTL_SEC}`,
          },
        });
        ctx.waitUntil(edgeCache.put(cacheKey, toCache));

        return new Response(text, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "X-Data-Source": "live",
            "Cache-Control": `public, max-age=${BROWSER_CACHE_TTL_SEC}`,
          },
        });
      }
    }
  } catch {
    // Fall back to bundled snapshot
  }

  try {
    const fallback = await env.ASSETS.fetch(new URL("/data-2026.csv", request.url));
    if (fallback.ok) {
      const text = await fallback.text();
      return new Response(text, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "X-Data-Source": "snapshot",
          "Cache-Control": `public, max-age=${BROWSER_CACHE_TTL_SEC}`,
        },
      });
    }
  } catch {
    // Fall through to 502
  }

  return new Response("Failed to load sheet CSV", { status: 502 });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/sheet") {
      return handleSheetRequest(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};
