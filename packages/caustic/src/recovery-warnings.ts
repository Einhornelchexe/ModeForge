import { warning, type SimulationWarning } from "../../core/src/index.ts";

/**
 * Seven dedicated warning codes for measurement-train recovery and aperture
 * handling (Plan v2, Track O, Stage 4).
 */
export const RECOVERY_WARNING_CODES = [
  "CAUSTIC_TRAIN_CONDITIONING",
  "CAUSTIC_TRAIN_SOURCE_REFUSED",
  "CAUSTIC_TRAIN_APERTURE_RISK",
  "CAUSTIC_TRAIN_APERTURE_CLIPPED",
  "CAUSTIC_TRAIN_CONDITIONING_PROBE",
  "CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE",
  "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH",
] as const;

export type RecoveryWarningCode = (typeof RECOVERY_WARNING_CODES)[number];

/**
 * The conditioning reasons that BLOCK the adoption of a recovered source.
 *
 * One named list, which is also where the reason for unidentified outer band
 * edges lives. `eligibility.reasons` mixes refusal and review reasons in a
 * single list, so a trigger may not test `allowed === false`: it names the
 * blocking reasons.
 */
export const CONDITIONING_SOURCE_REFUSAL_REASONS = [
  "conditioning-blocked",
  "rejection-rate-excessive",
  "conditioning-edges-unidentified",
] as const;

/** True when the given reason keys contain a conditioning adoption block. */
export function isConditioningSourceRefusal(reasons: readonly string[] | undefined): boolean {
  if (reasons === undefined) return false;
  return reasons.some((reason) => (CONDITIONING_SOURCE_REFUSAL_REASONS as readonly string[]).includes(reason));
}

export const RECOVERY_WARNING_DESCRIPTIONS_EN: Record<RecoveryWarningCode, string> = {
  CAUSTIC_TRAIN_CONDITIONING:
    "The stated measurement-train uncertainty makes the recovered waist uncertain. Check the reported bounds before adopting the source.",
  CAUSTIC_TRAIN_SOURCE_REFUSED:
    "The recovered beam cannot be adopted as a source because the conditioning assessment does not release it. The measured M² value remains available.",
  CAUSTIC_TRAIN_APERTURE_RISK:
    "The measurement optic has insufficient aperture reserve. Clipping cannot be ruled out; the recovery assumes an uncut beam.",
  CAUSTIC_TRAIN_APERTURE_CLIPPED:
    "The measurement optic clips the beam. A lossless back-calculation cannot be used as a source.",
  CAUSTIC_TRAIN_CONDITIONING_PROBE:
    "The image-side position uncertainty is unknown. The displayed result uses a sensitivity probe, not a measured uncertainty.",
  CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE:
    "This beam is defined at the measurement plane. It has not been back-calculated through the measurement optic.",
  CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH:
    "For a new measurement with a longer focal length, the calculated image-side position bound for a 1% waist change is wider.",
};

export const RECOVERY_WARNING_DESCRIPTIONS_DE: Record<RecoveryWarningCode, string> = {
  CAUSTIC_TRAIN_CONDITIONING:
    "Die angegebene Unsicherheit der Messstrecke macht die rückgerechnete Taille unsicher. Prüfen Sie die ausgewiesenen Grenzen vor der Quellenübernahme.",
  CAUSTIC_TRAIN_SOURCE_REFUSED:
    "Der rückgerechnete Strahl kann nicht als Quelle übernommen werden, weil die Konditionsbeurteilung ihn nicht freigibt. Der gemessene M²-Wert bleibt verfügbar.",
  CAUSTIC_TRAIN_APERTURE_RISK:
    "Die Messoptik hat zu wenig Blendenreserve. Abschneiden ist nicht ausgeschlossen; die Rückrechnung setzt einen unbeschnittenen Strahl voraus.",
  CAUSTIC_TRAIN_APERTURE_CLIPPED:
    "Die Messoptik schneidet den Strahl ab. Eine verlustfreie Rückrechnung kann nicht als Quelle verwendet werden.",
  CAUSTIC_TRAIN_CONDITIONING_PROBE:
    "Die Unsicherheit der bildseitigen Position ist unbekannt. Das angezeigte Ergebnis verwendet eine Empfindlichkeitssonde, keine gemessene Unsicherheit.",
  CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE:
    "Dieser Strahl ist an der Messebene definiert. Er wurde nicht durch die Messoptik zurückgerechnet.",
  CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH:
    "Für eine neue Messung mit längerer Brennweite ist die berechnete bildseitige Positionsschranke für 1 % Taillenänderung größer.",
};

export const RECOVERY_REASON_TEXTS_EN: Record<string, string> = {
  "coupled-source-unsupported": "The measured cross moments are incompatible with the uncoupled source model.",
  "coupling-evidence-unavailable": "The available data cannot establish compatibility with the uncoupled source model.",
  "geometry-dependence-unknown": "The dependence between the stated uncertainties is not specified. Only a diagnostic calculation is available.",
  "geometry-uncertainty-unknown": "A required measurement-train uncertainty is unknown. A sensitivity probe cannot certify a source.",
  "measurement-generation-unverified": "Regenerate the measurement ensemble with its original campaign inputs before adopting a recovered source.",
  "measurement-generation-recalculation-required":
    "The measurement ensemble was generated with an older recipe. Please regenerate it from the original observations.",
  "aperture-coupling-unresolved": "The aperture reserve does not rule out clipping of a rotated beam.",
  "conditioning-blocked": "The conditioning assessment does not release a recovered source for this measurement.",
  // The same sentence as the interface table: the renderer is asked first, so
  // either owner shows the operator one wording.
  "conditioning-edges-unidentified":
    "The surviving draws do not reach the stabilized outer band edges, so the band only describes the surviving draws and releases no source.",
  "rejection-rate-excessive": "Too many draws were rejected for a usable band.",
  // Stage 5b (M2): a stored recovery of another calculation version is not
  // accused of anything; it has to be recalculated from its archived inputs.
  "recovery-recalculation-required":
    "This recovery uses a different calculation version. Please recalculate it from its archived inputs.",
  "fit-unconfirmed":
    "The archived campaign fit is missing, does not reproduce its own fingerprint or is not the fit this recovery names, so no recovered source is built from it.",
  // Stage 5c: contract preparation (prepareRecoveryContract).
  "contract-archive-foreign": "The archived declarations belong to another measurement campaign and are not reused.",
  "contract-archive-damaged": "The archived declarations of this campaign do not verify. They are not replaced silently; restore the archive or declare the assumptions again explicitly.",
  "contract-train-changed": "The measurement train differs from the archived one. Declare the assumptions again for this train.",
  "contract-fresh-missing": "No declarations are available for this back-calculation yet.",
  "contract-evidence-invalid": "The preserved fit inputs do not form valid evidence for the source model.",
  "contract-fresh-invalid": "The new declarations do not verify against the measurement archive.",
};

export const RECOVERY_REASON_TEXTS_DE: Record<string, string> = {
  "coupled-source-unsupported": "Die gemessenen Kreuzmomente sind mit dem entkoppelten Quellenmodell unvereinbar.",
  "coupling-evidence-unavailable": "Mit den vorhandenen Daten lässt sich die Verträglichkeit mit dem entkoppelten Quellenmodell nicht prüfen.",
  "geometry-dependence-unknown": "Die Abhängigkeit zwischen den angegebenen Unsicherheiten ist nicht festgelegt. Es ist nur eine Diagnoserechnung verfügbar.",
  "geometry-uncertainty-unknown": "Eine erforderliche Unsicherheit der Messstrecke ist unbekannt. Eine Empfindlichkeitssonde kann keine Quelle freigeben.",
  "measurement-generation-unverified": "Erzeugen Sie das Messensemble mit seinen ursprünglichen Kampagneneingaben neu, bevor Sie eine rückgerechnete Quelle übernehmen.",
  "measurement-generation-recalculation-required":
    "Das Messensemble wurde mit einer älteren Erzeugungsfassung berechnet. Bitte erzeugen Sie es aus den Originalbeobachtungen neu.",
  "aperture-coupling-unresolved": "Die Blendenreserve schließt das Abschneiden eines gedrehten Strahls nicht aus.",
  "conditioning-blocked": "Die Konditionsbeurteilung gibt für diese Messung keine rückgerechnete Quelle frei.",
  "conditioning-edges-unidentified":
    "Die überlebenden Ziehungen reichen nicht bis an die stabilisierten äußeren Bandkanten; das Band beschreibt nur die überlebenden Ziehungen und gibt keine Quelle frei.",
  "rejection-rate-excessive": "Zu viele Ziehungen wurden verworfen; daraus entsteht kein brauchbares Band.",
  "recovery-recalculation-required":
    "Diese Rückrechnung verwendet eine andere Rechenfassung. Bitte berechnen Sie sie aus ihren archivierten Eingaben neu.",
  "fit-unconfirmed":
    "Der archivierte Kampagnenfit fehlt, reproduziert seine eigene Prüfsumme nicht oder ist nicht der Fit, den diese Rückrechnung nennt; daraus entsteht keine rückgerechnete Quelle.",
  // Stage 5c: contract preparation (prepareRecoveryContract).
  "contract-archive-foreign": "Die archivierten Erklärungen gehören zu einer anderen Messkampagne und werden nicht wiederverwendet.",
  "contract-archive-damaged": "Die archivierten Erklärungen dieser Kampagne lassen sich nicht bestätigen. Sie werden nicht stillschweigend ersetzt; stellen Sie das Archiv wieder her oder legen Sie die Erklärungen ausdrücklich neu fest.",
  "contract-train-changed": "Die Messstrecke weicht von der archivierten ab. Legen Sie die Erklärungen für diese Strecke neu fest.",
  "contract-fresh-missing": "Für diese Rückrechnung liegen noch keine Erklärungen vor.",
  "contract-evidence-invalid": "Die bewahrten Fiteingaben ergeben keine gültige Evidenz für das Quellenmodell.",
  "contract-fresh-invalid": "Die neuen Erklärungen lassen sich gegen das Messarchiv nicht bestätigen.",
};

export function renderRecoveryReason(reason: string, lang: "en" | "de"): string {
  const table = lang === "de" ? RECOVERY_REASON_TEXTS_DE : RECOVERY_REASON_TEXTS_EN;
  return table[reason] ?? reason;
}

export type RecoveryWarningProbeParams = {
  probeMm: number;
};

export type RecoveryWarningFocalAdviceParams = {
  currentFocalMm: number;
  suggestedFocalMm: number;
  currentToleranceUm: number | null;
  suggestedToleranceUm: number | null;
};

export type RecoveryWarningParamMap = {
  CAUSTIC_TRAIN_CONDITIONING: Record<string, never>;
  CAUSTIC_TRAIN_SOURCE_REFUSED: Record<string, never>;
  CAUSTIC_TRAIN_APERTURE_RISK: Record<string, never>;
  CAUSTIC_TRAIN_APERTURE_CLIPPED: Record<string, never>;
  CAUSTIC_TRAIN_CONDITIONING_PROBE: RecoveryWarningProbeParams;
  CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE: Record<string, never>;
  CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH: RecoveryWarningFocalAdviceParams;
};

/**
 * Numeric detail carried BESIDE a recovery warning (Plan line 124: the seven
 * codes come with NUMERICAL details). The core `SimulationWarning` stays the
 * transport type - these fields are added numbers, never a second message, and
 * they are deliberately absent from every physical digest.
 */
export type RecoveryWarningNumbers = {
  /** Model margin at the binding aperture plane (the clipping evidence). */
  minMarginModel?: number;
  currentFocalMm?: number;
  suggestedFocalMm?: number;
  currentToleranceUm?: number;
  suggestedToleranceUm?: number;
};

export type RecoveryWarning = SimulationWarning & RecoveryWarningNumbers;

function formatDisplayNumber(val: number, lang: "en" | "de", maxDecimals = 4): string {
  if (!Number.isFinite(val)) return "NaN";
  const str = Number.isInteger(val) ? val.toString() : parseFloat(val.toFixed(maxDecimals)).toString();
  return lang === "de" ? str.replace(".", ",") : str;
}

/**
 * Renders the fully interpolated message for a recovery warning, ensuring no
 * unresolved `{...}` placeholders appear in output.
 */
export function renderRecoveryWarningMessage<C extends RecoveryWarningCode>(
  code: C,
  params?: RecoveryWarningParamMap[C],
  lang: "en" | "de" = "en",
): string {
  if (code === "CAUSTIC_TRAIN_CONDITIONING_PROBE") {
    const probe = (params as RecoveryWarningProbeParams | undefined)?.probeMm ?? 0.1;
    const probeStr = formatDisplayNumber(probe, lang);
    if (lang === "de") {
      return `Die Unsicherheit der bildseitigen Position ist unbekannt. Das angezeigte Ergebnis verwendet eine Empfindlichkeitssonde von ±${probeStr} mm, keine gemessene Unsicherheit.`;
    }
    return `The image-side position uncertainty is unknown. The displayed result uses a ±${probeStr} mm sensitivity probe, not a measured uncertainty.`;
  }

  if (code === "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH") {
    const advice = params as RecoveryWarningFocalAdviceParams | undefined;
    if (
      !advice ||
      advice.currentToleranceUm === null ||
      advice.suggestedToleranceUm === null ||
      !Number.isFinite(advice.currentToleranceUm) ||
      !Number.isFinite(advice.suggestedToleranceUm)
    ) {
      return lang === "de"
        ? "Die erforderliche Positionsschranke konnte nicht bestimmt werden."
        : "The required position bound could not be determined.";
    }
    const sugF = formatDisplayNumber(advice.suggestedFocalMm, lang);
    const curF = formatDisplayNumber(advice.currentFocalMm, lang);
    const sugTol = formatDisplayNumber(advice.suggestedToleranceUm, lang);
    const curTol = formatDisplayNumber(advice.currentToleranceUm, lang);
    if (lang === "de") {
      return `Für eine neue Messung mit f = ${sugF} mm statt ${curF} mm beträgt die berechnete bildseitige Positionsschranke für 1 % Taillenänderung ±${sugTol} µm statt ±${curTol} µm.`;
    }
    return `For a new measurement with f = ${sugF} mm instead of ${curF} mm, the calculated image-side position bound for a 1% waist change is ±${sugTol} µm instead of ±${curTol} µm.`;
  }

  const table = lang === "de" ? RECOVERY_WARNING_DESCRIPTIONS_DE : RECOVERY_WARNING_DESCRIPTIONS_EN;
  return table[code] ?? code;
}

export type RecoveryWarningsInput = {
  plane?: "measured" | "recovered";
  conditioningStage?: "footnote" | "warning" | "blocked-as-source";
  /**
   * Release verdict of the assessment. It is NOT a trigger for the refusal
   * code any more: a missing ensemble, a missing sampling declaration, a model
   * rejection and every other pure eligibility refusal travel through
   * `eligibility.allowed` and its reason keys.
   */
  adoptableAsSource?: boolean;
  /**
   * The reason keys the refusal rests on, when the caller has them. Only the
   * conditioning keys of `CONDITIONING_SOURCE_REFUSAL_REASONS` raise the
   * refusal code; review reasons in the same list do not.
   */
  conditioningReasons?: readonly string[];
  apertureStatus?: "clear" | "risk" | "clipped" | "not-declared" | "unavailable";
  /** Model margin of the binding aperture plane, when the source was clipped. */
  minMarginModel?: number | null;
  probeUsed?: boolean;
  probeMm?: number;
  focalAdvice?: RecoveryWarningFocalAdviceParams | null;
  lang?: "en" | "de";
};

/**
 * Creates the structured simulation warnings for a recovery outcome.
 *
 * All numeric parameters are preserved as structured properties on the warning
 * while localized messages are generated for both EN and DE.
 */
export function recoveryWarnings(input: RecoveryWarningsInput): RecoveryWarning[] {
  const warnings: RecoveryWarning[] = [];
  const lang = input.lang ?? "en";

  // 1. Conditioning warning stage
  if (input.conditioningStage === "warning") {
    warnings.push(
      warning(
        "CAUSTIC_TRAIN_CONDITIONING",
        renderRecoveryWarningMessage("CAUSTIC_TRAIN_CONDITIONING", {} as any, lang),
        "warning",
        {
          detailEn: RECOVERY_WARNING_DESCRIPTIONS_EN.CAUSTIC_TRAIN_CONDITIONING,
          detailDe: RECOVERY_WARNING_DESCRIPTIONS_DE.CAUSTIC_TRAIN_CONDITIONING,
        },
      ),
    );
  }

  // 2. Conditioning source refused. The code names ONE cause: the conditioning
  // assessment does not release the source. A substantiated block by stage or
  // by a named conditioning reason publishes it; `adoptableAsSource === false`
  // alone does not, because that verdict also carries refusals that have
  // nothing to do with the conditioning. A substantiated clipping keeps its own
  // code below and no conditioning code - naming two causes would name one
  // wrong.
  const conditioningRefusal =
    input.apertureStatus !== "clipped" &&
    (input.conditioningStage === "blocked-as-source" || isConditioningSourceRefusal(input.conditioningReasons));
  if (conditioningRefusal) {
    warnings.push(
      warning(
        "CAUSTIC_TRAIN_SOURCE_REFUSED",
        renderRecoveryWarningMessage("CAUSTIC_TRAIN_SOURCE_REFUSED", {} as any, lang),
        "error",
        {
          detailEn: RECOVERY_WARNING_DESCRIPTIONS_EN.CAUSTIC_TRAIN_SOURCE_REFUSED,
          detailDe: RECOVERY_WARNING_DESCRIPTIONS_DE.CAUSTIC_TRAIN_SOURCE_REFUSED,
        },
      ),
    );
  }

  // 3. Aperture risk
  if (input.apertureStatus === "risk") {
    warnings.push(
      warning(
        "CAUSTIC_TRAIN_APERTURE_RISK",
        renderRecoveryWarningMessage("CAUSTIC_TRAIN_APERTURE_RISK", {} as any, lang),
        "warning",
        {
          detailEn: RECOVERY_WARNING_DESCRIPTIONS_EN.CAUSTIC_TRAIN_APERTURE_RISK,
          detailDe: RECOVERY_WARNING_DESCRIPTIONS_DE.CAUSTIC_TRAIN_APERTURE_RISK,
        },
      ),
    );
  }

  // 4. Aperture clipped. The margin rides along when the caller has it: the
  // finding has to arrive with the number that proves it, not as an assertion.
  if (input.apertureStatus === "clipped") {
    const clippedWarning = warning(
      "CAUSTIC_TRAIN_APERTURE_CLIPPED",
      renderRecoveryWarningMessage("CAUSTIC_TRAIN_APERTURE_CLIPPED", {} as any, lang),
      "error",
      {
        detailEn: RECOVERY_WARNING_DESCRIPTIONS_EN.CAUSTIC_TRAIN_APERTURE_CLIPPED,
        detailDe: RECOVERY_WARNING_DESCRIPTIONS_DE.CAUSTIC_TRAIN_APERTURE_CLIPPED,
      },
    );
    const margin = input.minMarginModel;
    warnings.push(
      typeof margin === "number" && Number.isFinite(margin) ? { ...clippedWarning, minMarginModel: margin } : clippedWarning,
    );
  }

  // 5. Sensitivity probe used
  if (input.probeUsed) {
    const probeParams: RecoveryWarningProbeParams = { probeMm: input.probeMm ?? 0.1 };
    warnings.push(
      warning(
        "CAUSTIC_TRAIN_CONDITIONING_PROBE",
        renderRecoveryWarningMessage("CAUSTIC_TRAIN_CONDITIONING_PROBE", probeParams, lang),
        "warning",
        {
          detailEn: renderRecoveryWarningMessage("CAUSTIC_TRAIN_CONDITIONING_PROBE", probeParams, "en"),
          detailDe: renderRecoveryWarningMessage("CAUSTIC_TRAIN_CONDITIONING_PROBE", probeParams, "de"),
        },
      ),
    );
  }

  // 6. Source at measurement plane
  if (input.plane === "measured") {
    warnings.push(
      warning(
        "CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE",
        renderRecoveryWarningMessage("CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE", {} as any, lang),
        "warning",
        {
          detailEn: RECOVERY_WARNING_DESCRIPTIONS_EN.CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE,
          detailDe: RECOVERY_WARNING_DESCRIPTIONS_DE.CAUSTIC_SOURCE_AT_MEASUREMENT_PLANE,
        },
      ),
    );
  }

  // 7. Focal length advice (only when warning/blocked and bounds are determined)
  if (input.focalAdvice) {
    const { currentFocalMm, suggestedFocalMm, currentToleranceUm, suggestedToleranceUm } = input.focalAdvice;
    if (
      currentToleranceUm !== null &&
      suggestedToleranceUm !== null &&
      Number.isFinite(currentToleranceUm) &&
      Number.isFinite(suggestedToleranceUm) &&
      (input.conditioningStage === "warning" || input.conditioningStage === "blocked-as-source" || input.adoptableAsSource === false)
    ) {
      const adviceWarning = warning(
        "CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH",
        renderRecoveryWarningMessage("CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH", input.focalAdvice, lang),
        "info",
        {
          detailEn: renderRecoveryWarningMessage("CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH", input.focalAdvice, "en"),
          detailDe: renderRecoveryWarningMessage("CAUSTIC_TRAIN_LONGER_FOCAL_LENGTH", input.focalAdvice, "de"),
        },
      );
      warnings.push(
        {
          ...adviceWarning,
          currentFocalMm,
          suggestedFocalMm,
          currentToleranceUm,
          suggestedToleranceUm,
        },
      );
    }
  }

  return warnings;
}
