import { warning } from "../../core/src/index.ts";
import type { CausticFrameObservation, CausticOverride, CausticPlaneGroup } from "./contracts.ts";

/**
 * Plane status algebra and the manual override (Pack-1-Plan v6 §3.3).
 *
 * `planeStatus` is a total order usable > review > blocked; `fitStatus` is a
 * total order ready > review > blocked. The two scales are linked by the
 * explicit cap map cap(usable) = ready, cap(review) = review,
 * cap(blocked) = blocked, so that `fitStatus = min(fitGateStatus, cap(...))`
 * is well defined.
 */

export type PlaneStatus = "usable" | "review" | "blocked";
export type FitStatus = "ready" | "review" | "blocked";

const planeOrder: Record<PlaneStatus, number> = { blocked: 0, review: 1, usable: 2 };
const fitOrder: Record<FitStatus, number> = { blocked: 0, review: 1, ready: 2 };

export function minPlaneStatus(statuses: readonly PlaneStatus[]): PlaneStatus {
  let current: PlaneStatus = "usable";
  for (const status of statuses) {
    if (planeOrder[status] < planeOrder[current]) current = status;
  }
  return current;
}

export function minFitStatus(statuses: readonly FitStatus[]): FitStatus {
  let current: FitStatus = "ready";
  for (const status of statuses) {
    if (fitOrder[status] < fitOrder[current]) current = status;
  }
  return current;
}

/** cap(usable) = ready, cap(review) = review, cap(blocked) = blocked (§3.3). */
export function capFitStatus(planeStatus: PlaneStatus): FitStatus {
  if (planeStatus === "usable") return "ready";
  if (planeStatus === "review") return "review";
  return "blocked";
}

/**
 * Status of a plane as the fit sees it: a valid override lifts a blocked plane
 * to review, never to usable.
 */
export function effectivePlaneStatus(observation: CausticFrameObservation): PlaneStatus {
  const override = observation.override;
  if (override && override.fingerprint === observation.fingerprint && observation.planeStatus === "blocked") {
    return "review";
  }
  return observation.planeStatus;
}

/** min over the included planes; an empty campaign has no eligible plane (§3.3). */
export function campaignPlaneStatus(groups: readonly CausticPlaneGroup[]): PlaneStatus {
  if (groups.length === 0) return "blocked";
  return minPlaneStatus(groups.map((group) => group.planeStatus));
}

/**
 * Apply a manual override to one observation (§3.3).
 *
 * - only `blocked` is lifted, and only to `review`;
 * - the override carries the observation fingerprint it was taken against; a
 *   mismatch (re-analysis) invalidates it, the override is ignored and a
 *   warning is emitted;
 * - `fingerprint` is NOT recomputed: it identifies the analysis, which is
 *   exactly why §7.2 excludes `override` from it. The status lift is an
 *   override effect layered on top of that analysis.
 */
export function applyOverride(
  observation: CausticFrameObservation,
  override: CausticOverride,
): CausticFrameObservation {
  if (override.fingerprint !== observation.fingerprint) {
    return {
      ...observation,
      warnings: [
        ...observation.warnings,
        warning(
          "CAUSTIC_PLANE_EXCLUDED",
          `override for frame ${observation.frameId} was taken against a different analysis and is ignored`,
          "warning",
          { frameId: observation.frameId },
        ),
      ],
    };
  }
  if (observation.planeStatus !== "blocked") {
    return {
      ...observation,
      warnings: [
        ...observation.warnings,
        warning(
          "CAUSTIC_PLANE_EXCLUDED",
          `override for frame ${observation.frameId} is ignored: the plane is ${observation.planeStatus}, not blocked`,
          "info",
          { frameId: observation.frameId },
        ),
      ],
    };
  }
  const planeReasons = observation.planeReasons.includes("manual-override")
    ? observation.planeReasons
    : [...observation.planeReasons, "manual-override"];
  return {
    ...observation,
    planeStatus: "review",
    planeReasons,
    override,
  };
}
