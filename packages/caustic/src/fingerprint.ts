import { canonicalJson, fingerprintOf } from "../../core/src/canonical-json.ts";
import type {
  CausticCampaignFit,
  CausticCampaignInput,
  CausticFrameObservation,
  CausticPlaneGroup,
  CampaignCalibration,
} from "./contracts.ts";

export { canonicalJson, fingerprintOf };

/** @deprecated Prefer `fingerprintOf`; kept for existing call sites. */
export const fingerprintHex = fingerprintOf;

export function observationFingerprint(observation: CausticFrameObservation): string {
  return fingerprintOf(observation);
}

export function planeGroupFingerprint(group: CausticPlaneGroup): string {
  return fingerprintOf(group);
}

export function campaignInputFingerprint(input: CausticCampaignInput): string {
  return fingerprintOf(input);
}

/** Campaign identity from included plane groups (Pack-1-Plan v6 §7.2, I-04). */
export function campaignFingerprintFromGroups(params: {
  groups: readonly Pick<CausticPlaneGroup, "fingerprint" | "planeStatus">[];
  calibration: CampaignCalibration;
  source: CausticCampaignInput["source"];
  wavelengthUm: number;
  zRefMm: number;
}): string {
  const groupFingerprints = params.groups
    .filter((group) => group.planeStatus !== "blocked")
    .map((group) => group.fingerprint)
    .sort();
  return fingerprintOf({
    groupFingerprints,
    calibration: params.calibration,
    source: params.source,
    wavelengthUm: params.wavelengthUm,
    zRefMm: params.zRefMm,
  });
}

/**
 * The fields of a campaign fit its stamp covers: exactly the body
 * `fitAggregatedCampaign` builds and stamps (`fit.ts`, the `body` literal).
 *
 * An archive stores the fit ENRICHED - `groups`, `frameGroups`, an `ensemble`
 * and whatever a later writer adds ride along so the file stays
 * self-contained - and hashing the whole object therefore never reproduced the
 * stamp of a stored fit. The stamp is about the fit, so the recipe names the
 * fit's fields instead of taking what it is handed.
 */
export const CAMPAIGN_FIT_STAMPED_FIELDS = [
  "schemaVersion",
  "x",
  "y",
  "xyDiagnostic",
  "sigmaAtRef",
  "includedGroupIds",
  "excludedGroups",
  "campaignPlaneStatus",
  "source",
  "wavelengthUm",
  "zRefMm",
  "fitWeightingUsed",
  "campaignFingerprint",
  "warnings",
] as const;

/**
 * The stamped body of a campaign fit, projected out of whatever carries it.
 *
 * A field the fit does not carry is left out rather than filled in: an older
 * fit without `fitWeightingUsed` was stamped without it, and supplying a
 * default here would describe a body that was never hashed.
 */
export function campaignFitStampedBody(fit: CausticCampaignFit): Record<string, unknown> {
  const record = fit as unknown as Record<string, unknown>;
  const body: Record<string, unknown> = {};
  for (const field of CAMPAIGN_FIT_STAMPED_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(record, field)) body[field] = record[field];
  }
  return body;
}

/**
 * The stamp of a campaign fit, over its stamped body only.
 *
 * For a fit straight out of `fitAggregatedCampaign` this is the value it has
 * always been - the body there carries exactly these fields - so no stamp
 * moves. What changes is the answer for an enriched archive: it now reproduces
 * the stamp it carries instead of hashing its enrichment along.
 */
export function campaignFitFingerprint(fit: CausticCampaignFit): string {
  return fingerprintOf(campaignFitStampedBody(fit));
}
