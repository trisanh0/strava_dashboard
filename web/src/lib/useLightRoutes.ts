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
  allYears = false,
): { routes: LightRouteActivity[] | null; routeIndex: RouteIndex } {
  const [routes, setRoutes] = useState<LightRouteActivity[] | null>(null);
  const targetYear: number | "all" = allYears ? "all" : season.year;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loadLightRoutes(targetYear, false, season.routesFallback).then((loaded) => {
      if (active) setRoutes(loaded);
    });
    return () => {
      active = false;
    };
  }, [enabled, targetYear, season.routesFallback, refreshNonce]);

  const routeIndex = useMemo(() => buildRouteIndex(routes), [routes]);
  return { routes, routeIndex };
}
