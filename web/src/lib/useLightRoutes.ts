import { useEffect, useMemo, useState } from "react";
import {
  type LightRouteActivity,
  type RouteIndex,
  buildRouteIndex,
  loadLightRoutes,
} from "./polyline";
import type { SeasonConfig } from "./seasons";

export function useLightRoutes(
  season: SeasonConfig,
  refreshNonce = 0,
  enabled = true,
  scope?: number | "all",
): { routes: LightRouteActivity[] | null; routeIndex: RouteIndex } {
  const [routes, setRoutes] = useState<LightRouteActivity[] | null>(null);
  const targetScope: number | "all" = scope ?? season.year;
  const fallbackPath = targetScope === "all" ? "/routes-2026.json" : season.routesFallback;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loadLightRoutes(targetScope, false, fallbackPath).then((loaded) => {
      if (active) setRoutes(loaded);
    });
    return () => {
      active = false;
    };
  }, [enabled, targetScope, fallbackPath, refreshNonce]);

  const routeIndex = useMemo(() => buildRouteIndex(routes), [routes]);
  return { routes, routeIndex };
}
