import { useCallback, useEffect, useState } from "react";

export type UserLocationStatus =
  | "idle"
  | "prompting"
  | "granted"
  | "denied"
  | "unavailable"
  | "error";

export interface UserLocationSnapshot {
  /** Strictly client-side [lon, lat] coordinates. Never sent to any backend. */
  coords: [number, number] | null;
  accuracyM: number | null;
  status: UserLocationStatus;
  error: string | null;
}

const INITIAL_SNAPSHOT: UserLocationSnapshot = {
  coords: null,
  accuracyM: null,
  status: "idle",
  error: null,
};

let snapshot: UserLocationSnapshot = INITIAL_SNAPSHOT;
let requestInFlight = false;
let requestIsSilent = false;
let permissionProbeStarted = false;
const listeners = new Set<() => void>();

function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function deniedMessage(): string {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "Location requires HTTPS.";
  }
  return isIosDevice()
    ? "Location blocked. Check iOS Settings > Location Services."
    : "Location permission denied.";
}

function emit(next: Partial<UserLocationSnapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) {
    listener();
  }
}

function requestPosition(silent = false) {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    if (!silent) {
      emit({
        status: "unavailable",
        error: "Location is unavailable in this browser.",
      });
    } else {
      emit({ status: "unavailable" });
    }
    return;
  }
  if (requestInFlight) {
    // If a silent background probe is running and the user explicitly clicks Locate,
    // surface the prompting state so their tap is never swallowed silently.
    if (!silent && requestIsSilent) {
      requestIsSilent = false;
      emit({ status: "prompting", error: null });
    }
    return;
  }
  requestInFlight = true;
  requestIsSilent = silent;
  if (!silent) {
    emit({ status: "prompting", error: null });
  }

  try {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        requestInFlight = false;
        requestIsSilent = false;
        emit({
          coords: [pos.coords.longitude, pos.coords.latitude],
          accuracyM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
          status: "granted",
          error: null,
        });
      },
      (err) => {
        const wasSilent = requestIsSilent;
        requestInFlight = false;
        requestIsSilent = false;
        if (err.code === 1) {
          emit({
            coords: null,
            accuracyM: null,
            status: "denied",
            error: wasSilent ? null : deniedMessage(),
          });
        } else if (wasSilent) {
          // Silent background check timed out or had no fix: stay idle without alarming the user
          emit({ status: "idle", error: null });
        } else if (err.code === 3) {
          emit({
            status: "error",
            error: "Location request timed out.",
          });
        } else {
          emit({
            status: "unavailable",
            error: "Could not determine your location.",
          });
        }
      },
      {
        enableHighAccuracy: false,
        timeout: silent ? 4000 : 8000,
        maximumAge: silent ? 300_000 : 120_000,
      },
    );
  } catch {
    const wasSilent = requestIsSilent;
    requestInFlight = false;
    requestIsSilent = false;
    emit({
      status: wasSilent ? "idle" : "unavailable",
      error: wasSilent ? null : "Location is unavailable in this browser.",
    });
  }
}

function probePermissionOnce() {
  if (permissionProbeStarted) return;
  permissionProbeStarted = true;
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    emit({ status: "unavailable" });
    return;
  }
  const permissions = navigator.permissions;
  if (!permissions?.query) return;

  try {
    permissions
      .query({ name: "geolocation" as PermissionName })
      .then((result) => {
        if (result.state === "granted") {
          requestPosition(true);
        } else if (result.state === "denied") {
          emit({
            coords: null,
            accuracyM: null,
            status: "denied",
            error: null,
          });
        }
        result.onchange = () => {
          if (result.state === "granted") {
            requestPosition(true);
          } else if (result.state === "denied") {
            emit({
              coords: null,
              accuracyM: null,
              status: "denied",
              error: null,
            });
          } else {
            emit({ coords: null, accuracyM: null, status: "idle", error: null });
          }
        };
      })
      .catch(() => {
        // Ignore browsers that reject geolocation permission queries
      });
  } catch {
    // Ignore synchronous errors from unsupported permission APIs
  }
}

export interface UserLocationState extends UserLocationSnapshot {
  locate: () => void;
  clear: () => void;
}

/**
 * Shared client-side geolocation hook across Home and Map views.
 * Never prompts automatically on load — only auto-reads coordinates when
 * permission is already "granted". Coordinates never leave the browser.
 */
export function useUserLocation(): UserLocationState {
  const [state, setState] = useState<UserLocationSnapshot>(snapshot);

  useEffect(() => {
    const onChange = () => setState(snapshot);
    listeners.add(onChange);
    setState(snapshot);
    probePermissionOnce();
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const locate = useCallback(() => {
    requestPosition();
  }, []);

  const clear = useCallback(() => {
    emit({
      coords: null,
      accuracyM: null,
      status: snapshot.status === "denied" ? "denied" : "idle",
      error: null,
    });
  }, []);

  return {
    ...state,
    locate,
    clear,
  };
}
