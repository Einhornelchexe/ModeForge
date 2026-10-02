/**
 * Form adapter and state model for measurement-train inputs (Plan v2, Track O, Stage 4).
 *
 * Requirements:
 * - Only this form adapter converts entryZ uncertainty between µm (UI) and mm (API).
 * - Converts percent-f to mm exactly once.
 * - Distinguishes three distinct states: empty input, 'fixed', and 'unknown'.
 * - Clean switching between thin-lens and file optic preserving draft values.
 * - Stage 5c: the operator's recovery declarations live in their own draft
 *   (`RecoveryDeclarationDraft`, end of file), apart from the train draft.
 */

import type {
  FreshRecoveryDeclarations,
  SourceRecoveryModel,
  SourceRecoverySampling,
} from "../../../packages/api/src/index.ts";

export type MeasurementTrainOpticKind = "thin-lens" | "file";

export type UncertaintyDistributionKind = "fixed" | "normal" | "rectangular" | "triangular" | "lognormal" | "unknown";

export type UncertaintyDistribution =
  | { kind: "fixed" }
  | { kind: "normal"; sigma: number }
  | { kind: "rectangular"; halfWidth: number }
  | { kind: "triangular"; halfWidth: number }
  | { kind: "lognormal"; sigmaLog: number }
  | { kind: "unknown" };

export type MeasurementTrainFormDraft = {
  opticKind: MeasurementTrainOpticKind;
  focalLengthMm: string;
  focalLengthUncertaintyKind: UncertaintyDistributionKind | "";
  focalLengthUncertaintyValue: string;
  focalLengthUncertaintyIsPercent: boolean;
  apertureRadiusMm: string;
  fileOpticName?: string;
  fileOpticSurfaces?: unknown[];
  fileOpticPrescriptionSha?: string;
  fileOpticZmxText?: string;
  sourceToEntryMm: string;
  sourceToEntryUncertaintyKind: UncertaintyDistributionKind | "";
  sourceToEntryUncertaintyValueMm: string;
  entryZmm: string;
  entryZUncertaintyKind: UncertaintyDistributionKind | "";
  entryZUncertaintyValueUm: string;
};

export type FormParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: Record<string, string> };

export function parseNumber(raw: string | number | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const trimmed = raw.trim().replace(",", ".");
  if (trimmed === "") return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export function formatNumber(val: number | null | undefined, maxDecimals = 6): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "";
  if (Number.isInteger(val)) return val.toString();
  return parseFloat(val.toFixed(maxDecimals)).toString();
}

/**
 * Parses the entry-z uncertainty entered in µm into mm for the API.
 *
 * Returns `{ state: "empty" }` when input is blank or invalid, distinct from
 * `{ kind: "fixed" }` and `{ kind: "unknown" }`.
 */
export function parseEntryZUncertainty(
  kind: UncertaintyDistributionKind | "",
  valueUmStr: string,
): UncertaintyDistribution | { state: "empty" } {
  if (kind === "") return { state: "empty" };
  if (kind === "fixed") return { kind: "fixed" };
  if (kind === "unknown") return { kind: "unknown" };

  const valUm = parseNumber(valueUmStr);
  if (valUm === null || valUm < 0) return { state: "empty" };

  // EXACT conversion µm -> mm: divide by 1000
  const valMm = valUm / 1000;

  if (kind === "normal") {
    return { kind: "normal", sigma: valMm };
  }
  if (kind === "rectangular") {
    return { kind: "rectangular", halfWidth: valMm };
  }
  if (kind === "triangular") {
    return { kind: "triangular", halfWidth: valMm };
  }

  return { state: "empty" };
}

/**
 * Converts stored mm uncertainty back to µm string for reverse display in the form.
 */
export function formatEntryZUncertaintyForDisplay(
  dist: UncertaintyDistribution | { state: "empty" } | undefined,
): { kind: UncertaintyDistributionKind | ""; valueUm: string; unit: "µm" } {
  if (!dist || "state" in dist) {
    return { kind: "", valueUm: "", unit: "µm" };
  }
  if (dist.kind === "fixed") {
    return { kind: "fixed", valueUm: "", unit: "µm" };
  }
  if (dist.kind === "unknown") {
    return { kind: "unknown", valueUm: "", unit: "µm" };
  }
  if (dist.kind === "normal") {
    // EXACT conversion mm -> µm: multiply by 1000
    return { kind: "normal", valueUm: formatNumber(dist.sigma * 1000), unit: "µm" };
  }
  if (dist.kind === "rectangular" || dist.kind === "triangular") {
    return { kind: dist.kind, valueUm: formatNumber(dist.halfWidth * 1000), unit: "µm" };
  }
  return { kind: "", valueUm: "", unit: "µm" };
}

/**
 * Parses focal length uncertainty. Supports entering either absolute mm or a percent
 * of the nominal focal length. Percent-f -> mm is computed exactly once here.
 */
export function parseFocalLengthUncertainty(
  kind: UncertaintyDistributionKind | "",
  valueStr: string,
  isPercent: boolean,
  focalLengthMm: number,
): UncertaintyDistribution | { state: "empty" } {
  if (kind === "") return { state: "empty" };
  if (kind === "fixed") return { kind: "fixed" };
  if (kind === "unknown") return { kind: "unknown" };

  const rawVal = parseNumber(valueStr);
  if (rawVal === null || rawVal < 0) return { state: "empty" };

  // Percent-f -> mm exactly once
  const valMm = isPercent ? (rawVal / 100) * focalLengthMm : rawVal;

  if (kind === "normal") {
    return { kind: "normal", sigma: valMm };
  }
  if (kind === "rectangular") {
    return { kind: "rectangular", halfWidth: valMm };
  }
  if (kind === "triangular") {
    return { kind: "triangular", halfWidth: valMm };
  }

  return { state: "empty" };
}

export function formatFocalLengthUncertaintyForDisplay(
  dist: UncertaintyDistribution | { state: "empty" } | undefined,
  focalLengthMm?: number,
  asPercent = false,
): { kind: UncertaintyDistributionKind | ""; value: string; isPercent: boolean } {
  if (!dist || "state" in dist) {
    return { kind: "", value: "", isPercent: false };
  }
  if (dist.kind === "fixed") {
    return { kind: "fixed", value: "", isPercent: false };
  }
  if (dist.kind === "unknown") {
    return { kind: "unknown", value: "", isPercent: false };
  }

  let mmVal = 0;
  if (dist.kind === "normal") mmVal = dist.sigma;
  else if (dist.kind === "rectangular" || dist.kind === "triangular") mmVal = dist.halfWidth;
  else if (dist.kind === "lognormal") mmVal = dist.sigmaLog;

  if (asPercent && focalLengthMm !== undefined && focalLengthMm > 0) {
    const pct = (mmVal / focalLengthMm) * 100;
    return { kind: dist.kind, value: formatNumber(pct), isPercent: true };
  }
  return { kind: dist.kind, value: formatNumber(mmVal), isPercent: false };
}

export function parseDistanceUncertainty(
  kind: UncertaintyDistributionKind | "",
  valueMmStr: string,
): UncertaintyDistribution | { state: "empty" } {
  if (kind === "") return { state: "empty" };
  if (kind === "fixed") return { kind: "fixed" };
  if (kind === "unknown") return { kind: "unknown" };

  const valMm = parseNumber(valueMmStr);
  if (valMm === null || valMm < 0) return { state: "empty" };

  if (kind === "normal") return { kind: "normal", sigma: valMm };
  if (kind === "rectangular") return { kind: "rectangular", halfWidth: valMm };
  if (kind === "triangular") return { kind: "triangular", halfWidth: valMm };

  return { state: "empty" };
}

export function initialMeasurementTrainDraft(): MeasurementTrainFormDraft {
  return {
    opticKind: "thin-lens",
    focalLengthMm: "25",
    focalLengthUncertaintyKind: "normal",
    focalLengthUncertaintyValue: "1",
    focalLengthUncertaintyIsPercent: true,
    apertureRadiusMm: "12.5",
    sourceToEntryMm: "250",
    sourceToEntryUncertaintyKind: "fixed",
    sourceToEntryUncertaintyValueMm: "0",
    entryZmm: "0",
    entryZUncertaintyKind: "normal",
    entryZUncertaintyValueUm: "50",
  };
}

export type ValidatedMeasurementTrainInput = {
  schemaVersion: "1";
  wavelengthUm: number;
  campaignZRefMm: number;
  optic:
    | { kind: "thin-lens"; focalLengthMm: number; apertureRadiusMm?: number }
    | { kind: "surface-stack"; name?: string; surfaces: unknown[]; prescription?: { sha256: string; format: "zmx"; text: string } };
  sourceToEntryMm: number;
  entryZmm: number;
  uncertainty: {
    sourceToEntry: UncertaintyDistribution;
    entryZ: UncertaintyDistribution;
    focalLength?: UncertaintyDistribution;
  };
};

/**
 * Validates and converts form draft into full typed measurement-train input.
 */
export function parseMeasurementTrainForm(
  draft: MeasurementTrainFormDraft,
  campaign: { wavelengthUm: number; campaignZRefMm: number },
): FormParseResult<ValidatedMeasurementTrainInput> {
  const errors: Record<string, string> = {};

  const sourceToEntryMm = parseNumber(draft.sourceToEntryMm);
  if (sourceToEntryMm === null || sourceToEntryMm <= 0) {
    errors.sourceToEntryMm = "Distance L must be a positive number in mm.";
  }

  const entryZmm = parseNumber(draft.entryZmm);
  if (entryZmm === null) {
    errors.entryZmm = "Entry position must be a finite number in mm.";
  }

  const distL = parseDistanceUncertainty(
    draft.sourceToEntryUncertaintyKind,
    draft.sourceToEntryUncertaintyValueMm,
  );
  if ("state" in distL) {
    errors.sourceToEntryUncertainty = "Specify uncertainty for distance L or choose Fixed/Unknown.";
  }

  const distEntryZ = parseEntryZUncertainty(
    draft.entryZUncertaintyKind,
    draft.entryZUncertaintyValueUm,
  );
  if ("state" in distEntryZ) {
    errors.entryZUncertainty = "Specify entry position uncertainty in µm or choose Fixed/Unknown.";
  }

  let optic: ValidatedMeasurementTrainInput["optic"];
  let distFocal: UncertaintyDistribution | undefined = undefined;

  if (draft.opticKind === "thin-lens") {
    const f = parseNumber(draft.focalLengthMm);
    if (f === null || f === 0) {
      errors.focalLengthMm = "Focal length f must be a non-zero number in mm.";
    }

    const apR = parseNumber(draft.apertureRadiusMm);
    if (apR !== null && apR <= 0) {
      errors.apertureRadiusMm = "Aperture clear radius must be positive in mm.";
    }

    if (f !== null) {
      const parsedDistF = parseFocalLengthUncertainty(
        draft.focalLengthUncertaintyKind,
        draft.focalLengthUncertaintyValue,
        draft.focalLengthUncertaintyIsPercent,
        f,
      );
      if ("state" in parsedDistF) {
        errors.focalLengthUncertainty = "Specify focal length uncertainty or choose Fixed/Unknown.";
      } else {
        distFocal = parsedDistF;
      }
    }

    optic = {
      kind: "thin-lens",
      focalLengthMm: f ?? 0,
      ...(apR !== null && apR > 0 ? { apertureRadiusMm: apR } : {}),
    };
  } else {
    // File optic
    if (!draft.fileOpticSurfaces || draft.fileOpticSurfaces.length === 0) {
      errors.fileOptic = "An optical file (ZMX) must be loaded.";
      optic = { kind: "surface-stack", surfaces: [] };
    } else {
      optic = {
        kind: "surface-stack",
        name: draft.fileOpticName,
        surfaces: draft.fileOpticSurfaces,
        ...(draft.fileOpticPrescriptionSha && draft.fileOpticZmxText
          ? {
              prescription: {
                sha256: draft.fileOpticPrescriptionSha,
                format: "zmx" as const,
                text: draft.fileOpticZmxText,
              },
            }
          : {}),
      };
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      schemaVersion: "1",
      wavelengthUm: campaign.wavelengthUm,
      campaignZRefMm: campaign.campaignZRefMm,
      optic,
      sourceToEntryMm: sourceToEntryMm!,
      entryZmm: entryZmm!,
      uncertainty: {
        sourceToEntry: distL as UncertaintyDistribution,
        entryZ: distEntryZ as UncertaintyDistribution,
        ...(distFocal ? { focalLength: distFocal } : {}),
      },
    },
  };
}

// ----------------------------------------------------------------------------
// Stage 5c: the operator's declarations for the fresh back-calculation path
// ----------------------------------------------------------------------------

/**
 * The three statements the operator makes before a fresh back-calculation.
 *
 * Kept apart from `MeasurementTrainFormDraft` on purpose: a declaration is no
 * part of the measurement train, so changing one must not read as a changed
 * setup, and it never enters the train validation or the train fingerprint.
 *
 * The draft only records what the operator states. What a statement permits
 * (model status, release, review) is decided in packages/* by
 * `prepareRecoveryContract` and the model gate, never here.
 */
export type RecoveryDeclarationDraft = {
  /** True only while the operator has ticked the axes declaration. */
  axesDecoupledDeclared: boolean;
  /** A fresh contract offers exactly these two values, never "joint-normal". */
  geometryDependence: "independent" | "unspecified";
  measurementIndependenceConfirmed: boolean;
};

/**
 * Start values required by the plan: axes unconfirmed, dependence
 * unspecified, confirmation off. Frozen, so a caller copies it instead of
 * editing the shared start value.
 */
export const INITIAL_RECOVERY_DECLARATION_DRAFT: Readonly<RecoveryDeclarationDraft> = Object.freeze({
  axesDecoupledDeclared: false,
  geometryDependence: "unspecified",
  measurementIndependenceConfirmed: false,
});

/**
 * The draft in the shape the package contract takes
 * (`prepareRecoveryContract({ fresh: { declarations } })`).
 *
 * Pure transport: a ticked axes box becomes "lab-decoupled", anything else
 * "unconfirmed"; the dependence and the confirmation pass through unchanged.
 */
export function declarationsFromDraft(draft: RecoveryDeclarationDraft): FreshRecoveryDeclarations {
  return {
    axesDeclared: draft.axesDecoupledDeclared === true ? "lab-decoupled" : "unconfirmed",
    geometryDependence: draft.geometryDependence,
    measurementIndependenceConfirmed: draft.measurementIndependenceConfirmed === true,
  };
}

/**
 * The declarations as the card SHOWS them. A fresh draft is one of these; an
 * archived record may in addition carry a validated "joint-normal" matrix,
 * which the card shows read-only and never offers as a choice.
 */
export type RecoveryDeclarationView = {
  axesDecoupledDeclared: boolean;
  geometryDependence: SourceRecoverySampling["geometryDependence"];
  measurementIndependenceConfirmed: boolean;
};

/**
 * The declarations an archived section states, for the read-only archive view.
 * The section must already have passed the package validator (it comes from
 * a prepared contract); this only reads the three fields, it checks nothing.
 */
export function declarationsOfSection(section: {
  model: Pick<SourceRecoveryModel, "axes">;
  sampling: Pick<SourceRecoverySampling, "geometryDependence" | "measurementIndependenceConfirmed">;
}): RecoveryDeclarationView {
  return {
    axesDecoupledDeclared: section.model.axes === "lab-decoupled",
    geometryDependence: section.sampling.geometryDependence,
    measurementIndependenceConfirmed: section.sampling.measurementIndependenceConfirmed === true,
  };
}

/** The `data-act` names of the three declaration controls on the card. */
export const RECOVERY_DECLARATION_ACTS = {
  axes: "caustic-train-declare-axes",
  geometryDependence: "caustic-train-geometry-dependence",
  measurementIndependence: "caustic-train-measurement-independence",
} as const;

export type RecoveryDeclarationEditResult =
  | { kind: "ignored" }
  | { kind: "changed"; draft: RecoveryDeclarationDraft };

/**
 * One committed `change` of a declaration control, applied to the draft.
 *
 * The two checkboxes carry their `checked` state. The dependence radios commit
 * the value of the radio that became checked; any other value, "joint-normal"
 * included, is ignored, so a fresh contract can never be handed one. A control
 * that is not a declaration control, or a change that changes nothing, is
 * "ignored".
 */
export function applyRecoveryDeclarationEdit(
  draft: RecoveryDeclarationDraft,
  act: string,
  control: { checked: boolean; value: string },
): RecoveryDeclarationEditResult {
  let next: RecoveryDeclarationDraft;
  if (act === RECOVERY_DECLARATION_ACTS.axes) {
    next = { ...draft, axesDecoupledDeclared: control.checked === true };
  } else if (act === RECOVERY_DECLARATION_ACTS.measurementIndependence) {
    next = { ...draft, measurementIndependenceConfirmed: control.checked === true };
  } else if (act === RECOVERY_DECLARATION_ACTS.geometryDependence) {
    if (control.checked !== true) return { kind: "ignored" };
    if (control.value !== "independent" && control.value !== "unspecified") return { kind: "ignored" };
    next = { ...draft, geometryDependence: control.value };
  } else {
    return { kind: "ignored" };
  }
  const unchanged =
    next.axesDecoupledDeclared === draft.axesDecoupledDeclared &&
    next.geometryDependence === draft.geometryDependence &&
    next.measurementIndependenceConfirmed === draft.measurementIndependenceConfirmed;
  return unchanged ? { kind: "ignored" } : { kind: "changed", draft: next };
}
