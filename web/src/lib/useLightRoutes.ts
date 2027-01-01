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
): { routes: LightRouteActivity[] | null; routeIndex: RouteIndex } {
  const [routes, setRoutes] = useState<LightRouteActivity[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loadLightRoutes(season.year, false, season.routesFallback).then((loaded) => {
      if (active) setRoutes(loaded);
    });
    return () => {
      active = false;
    };
  }, [enabled, season.year, season.routesFallback, refreshNonce]);

  const routeIndex = useMemo(() => buildRouteIndex(routes), [routes]);
  return { routes, routeIndex };
}
