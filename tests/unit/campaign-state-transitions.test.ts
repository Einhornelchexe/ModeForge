// Stage 5a, region R00c: identities, tickets, ownership and the shared
// invalidating transition of apps/web/src/state.ts. Every probe calls the real
// state functions; nothing here rebuilds a C/M/R tuple or a transition rule.
import assert from "node:assert/strict";
import test from "node:test";
import type {
  CausticCampaignFit,
  CausticFrameObservation,
  CausticPlaneGroup,
  MeasuredEnvelopeResult,
  MeasuredSourceEnsemble,
} from "../../packages/api/src/index.ts";
import { strings } from "../../apps/web/src/i18n.ts";
import {
  CAMPAIGN_JOB_KINDS,
  CAMPAIGN_TRANSITION_RULES,
  adoptDerivedZMm,
  applyCampaignTransition,
  applyCausticCameraPreset,
  applyCausticRowParam,
  applyCausticTextParam,
  campaignIdentityC,
  campaignIdentityM,
  campaignIdentityR,
  claimBusy,
  claimProgress,
  clearCampaignRecovery,
  compareCampaignC,
  compareCampaignIdentity,
  initialCausticTabState,
  invalidateCaustic,
  isCurrent,
  releaseBusy,
  restoreCampaignSnapshot,
  setCampaignRecovery,
  setCausticBackgroundMethod,
  setCausticRowsIncluded,
  startCampaignJob,
  startTicket,
  toggleZGroupOpen,
  trainDraftDecision,
  type CampaignOwner,
  type CampaignTrigger,
  type CausticProgress,
  type CausticTabState,
  type CausticTrainRecovery,
} from "../../apps/web/src/state.ts";
import type { MeasurementTrainResultViewmodel } from "../../apps/web/src/views/measurement-train.ts";

const EN = strings("en");
const DE = strings("de");

function fitOf(campaign: string | undefined, fingerprint = "fit-1", source = "intrinsic"): CausticCampaignFit {
  return { campaignFingerprint: campaign, fingerprint, source } as unknown as CausticCampaignFit;
}

function ensembleOf(digest: string, extra: Record<string, string> = {}): MeasuredSourceEnsemble {
  return { digest, ...extra } as unknown as MeasuredSourceEnsemble;
}

function viewOf(confirmed: boolean): MeasurementTrainResultViewmodel {
  return { adopted: false, adoptableAsSource: true, stage: "footnote", reviewConfirmed: confirmed } as unknown as MeasurementTrainResultViewmodel;
}

function recoveryOf(train: string): CausticTrainRecovery {
  return { train: { fingerprint: train }, result: { ok: true }, identity: null } as unknown as CausticTrainRecovery;
}

const progress: CausticProgress = { phase: "observe", done: 1, total: 2, label: "s.tif · 1", startedAt: 1000 };

/** Observed, fitted, back-calculated and with the viewer rendering a frame. */
function populated(): CausticTabState {
  return {
    ...initialCausticTabState(),
    rows: [
      { id: "src:0", sourceFileId: "src", fileName: "s.tif", pageIndex: 0, zMm: "10", groupId: "z:10", included: true },
      { id: "src:1", sourceFileId: "src", fileName: "s.tif", pageIndex: 1, zMm: "20", groupId: "z:20", included: true },
    ],
    observations: {
      "src:0": { frameId: "src:0", zMm: 10, planeStatus: "usable", planeReasons: [] } as unknown as CausticFrameObservation,
      "src:1": { frameId: "src:1", zMm: 20, planeStatus: "usable", planeReasons: [] } as unknown as CausticFrameObservation,
    },
    groups: [{ groupId: "z:10", zMm: 10 } as unknown as CausticPlaneGroup],
    fit: fitOf("c1"),
    ensemble: ensembleOf("e1"),
    envelope: { propagationStatus: "modeled" } as unknown as MeasuredEnvelopeResult,
    selectedRowId: "src:0",
    reviewHandoffConfirmed: true,
    trainResult: viewOf(true),
    trainEligibility: { allowed: true, reasons: [] },
    lastTrainRecovery: recoveryOf("t1"),
    trainDraftCampaign: "c1",
    viewerOpen: true,
    viewerRowId: "src:0",
    viewerPhase: "render",
    viewerErrs: ["late render"],
  };
}

/** `populated()` with an observation run of ticket O1 holding busy and progress. */
function observing(): CausticTabState {
  const owner: CampaignOwner = { kind: "O", ticket: 1 };
  return {
    ...populated(),
    tickets: { A: 0, O: 1, F: 0, I: 0, Q: 0, T: 0 },
    busy: true,
    phase: "observe",
    progress,
    busyOwner: owner,
    progressOwner: owner,
  };
}

function assertViewerClosed(state: CausticTabState, label: string): void {
  assert.equal(state.viewerOpen, false, label);
  assert.equal(state.viewerRowId, null, label);
  assert.equal(state.viewerPhase, "idle", label);
  assert.deepEqual(state.viewerErrs, [], label);
}

function assertRecoveryGone(state: CausticTabState, label: string): void {
  assert.equal(state.trainResult, null, label);
  assert.equal(state.trainEligibility, null, label);
  assert.equal(state.lastTrainRecovery, null, label);
}

// ── identities ─────────────────────────────────────────────────────────

test("R00c/C: the campaign identity is the fit's own fingerprint; unknown is never the same", () => {
  assert.equal(campaignIdentityC(fitOf("c1")), "c1");
  assert.equal(campaignIdentityC(fitOf(undefined)), null);
  assert.equal(campaignIdentityC(fitOf("")), null);
  assert.equal(campaignIdentityC(null), null);
  assert.equal(compareCampaignC("c1", "c1"), "same");
  assert.equal(compareCampaignC("c1", "c2"), "different");
  assert.equal(compareCampaignC(null, "c1"), "unknown");
  assert.equal(compareCampaignC(null, null), "unknown");
  // The draft and the setup mode follow C: only the same known campaign keeps them.
  assert.equal(trainDraftDecision("c1", fitOf("c1", "fit-2")), "keep");
  assert.equal(trainDraftDecision("c1", fitOf("c2")), "fresh");
  assert.equal(trainDraftDecision("c1", fitOf(undefined)), "fresh");
  assert.equal(trainDraftDecision(null, fitOf("c1")), "fresh");
  assert.equal(trainDraftDecision("c1", null), "fresh");
});

test("R00c/M: missing optional members are explicit null; a known difference wins over an unknown key", () => {
  const m = campaignIdentityM(fitOf("c1"), ensembleOf("e1"));
  assert.deepEqual(m, {
    campaignFingerprint: "c1",
    fitFingerprint: "fit-1",
    source: "intrinsic",
    ensembleDigest: "e1",
    calibrationDigest: null,
    generationRecipe: null,
  });
  assert.equal(campaignIdentityM(null, ensembleOf("e1")), null);
  assert.equal(compareCampaignIdentity(m, campaignIdentityM(fitOf("c1"), ensembleOf("e1"))), "same");
  assert.equal(compareCampaignIdentity(m, campaignIdentityM(fitOf("c1"), null)), "different");
  const variants: [string, CausticCampaignFit, MeasuredSourceEnsemble][] = [
    ["campaign", fitOf("c2"), ensembleOf("e1")],
    ["fit fingerprint", fitOf("c1", "fit-2"), ensembleOf("e1")],
    ["source", fitOf("c1", "fit-1", "delivered-sample"), ensembleOf("e1")],
    ["ensemble digest", fitOf("c1"), ensembleOf("e2")],
    ["calibration digest", fitOf("c1"), ensembleOf("e1", { calibrationDigest: "k1" })],
    ["generation recipe", fitOf("c1"), ensembleOf("e1", { generationRecipe: "positive-calibration-effective-weighting-v1" })],
  ];
  for (const [label, fit, ensemble] of variants) {
    assert.equal(compareCampaignIdentity(m, campaignIdentityM(fit, ensemble)), "different", label);
  }
  const unknownC = campaignIdentityM(fitOf(undefined), ensembleOf("e1"));
  assert.equal(compareCampaignIdentity(m, unknownC), "unknown");
  assert.equal(compareCampaignIdentity(unknownC, unknownC), "unknown");
  assert.equal(compareCampaignIdentity(m, campaignIdentityM(fitOf(undefined), ensembleOf("e2"))), "different");
  assert.equal(compareCampaignIdentity(null, m), "unknown");
});

test("R00c/R: M plus train, declared model, evidence, sampling and calculation version", () => {
  const m = campaignIdentityM(fitOf("c1"), ensembleOf("e1"));
  const declaration = () => ({
    trainFingerprint: "t1",
    model: { axes: "lab-decoupled", status: "compatible-assumption", reasons: [] as string[], evidenceDigest: "ev1" },
    sampling: { schemaVersion: "1", geometryDependence: "independent", measurementIndependenceConfirmed: true },
    calculationVersion: "2",
  });
  const r = campaignIdentityR(m, declaration());
  assert.equal(compareCampaignIdentity(r, campaignIdentityR(campaignIdentityM(fitOf("c1"), ensembleOf("e1")), declaration())), "same");
  const edits: [string, (input: ReturnType<typeof declaration>) => void][] = [
    ["train", (input) => (input.trainFingerprint = "t2")],
    ["axes", (input) => (input.model.axes = "unconfirmed")],
    ["model status", (input) => (input.model.status = "undetermined")],
    ["model reasons", (input) => (input.model.reasons = ["rank-deficient"])],
    ["evidence digest", (input) => (input.model.evidenceDigest = "ev2")],
    ["sampling", (input) => (input.sampling.measurementIndependenceConfirmed = false)],
    ["calculation version", (input) => (input.calculationVersion = "3")],
  ];
  for (const [label, edit] of edits) {
    const input = declaration();
    edit(input);
    assert.equal(compareCampaignIdentity(r, campaignIdentityR(m, input)), "different", label);
  }
  // An undeclared model is an explicit null, and null is a value, not a match.
  assert.equal(compareCampaignIdentity(r, campaignIdentityR(m, { ...declaration(), model: null })), "different");
  assert.equal(compareCampaignIdentity(r, campaignIdentityR(m, { ...declaration(), trainFingerprint: null })), "unknown");
  assert.equal(compareCampaignIdentity(r, campaignIdentityR(campaignIdentityM(fitOf("c1", "fit-2"), ensembleOf("e1")), declaration())), "different");
  assert.equal(campaignIdentityR(null, declaration()), null);
});

// ── tickets and ownership ──────────────────────────────────────────────

test("R00c/tickets: every area counts on its own, monotonically, and only the newest ticket is current", () => {
  const initial = initialCausticTabState();
  const first = startTicket(initial, "F");
  assert.deepEqual(first.ticket, { kind: "F", value: 1 });
  assert.equal(isCurrent(first.state, first.ticket), true);
  const second = startTicket(first.state, "F");
  assert.equal(second.ticket.value, 2);
  assert.equal(isCurrent(second.state, first.ticket), false);
  assert.equal(isCurrent(second.state, second.ticket), true);
  assert.deepEqual(second.state.tickets, { A: 0, O: 0, F: 2, I: 0, Q: 0, T: 0 });
  assert.equal(initial.tickets.F, 0);

  // Each table row moves exactly the tickets it names, by one, and never back.
  let state = populated();
  for (const trigger of Object.keys(CAMPAIGN_TRANSITION_RULES) as CampaignTrigger[]) {
    const before = state.tickets;
    state = applyCampaignTransition(state, trigger).state;
    for (const kind of CAMPAIGN_JOB_KINDS) {
      const moved = CAMPAIGN_TRANSITION_RULES[trigger].supersedes.includes(kind) ? 1 : 0;
      assert.equal(state.tickets[kind], before[kind] + moved, `${trigger} ${kind}`);
    }
  }
});

test("R00c/busy: foreign busy stays, own busy is freed, an older propagation hands over to a newer one", () => {
  const observe = startCampaignJob(initialCausticTabState(), "O", progress);
  assert.ok(observe.ok);
  const running = observe.state;
  const owner: CampaignOwner = { kind: "O", ticket: observe.ticket.value };
  assert.deepEqual(running.busyOwner, owner);
  assert.deepEqual(running.progressOwner, owner);
  assert.equal(running.phase, "observe");
  assert.equal(running.progress, progress);

  // A propagation computes next to a foreign owner, but never takes its fields.
  assert.deepEqual(claimBusy(running, { kind: "P", ticket: 9 }, "propagate", null), { ok: false, running: "O" });
  assert.equal(releaseBusy(running, { kind: "P", ticket: 9 }), running);
  assert.equal(releaseBusy(running, { kind: "O", ticket: owner.ticket - 1 }), running);
  const released = releaseBusy(running, owner);
  assert.equal(released.busy, false);
  assert.equal(released.phase, null);
  assert.equal(released.progress, null);
  assert.equal(released.busyOwner, null);
  assert.equal(released.progressOwner, null);

  const p1 = claimBusy(initialCausticTabState(), { kind: "P", ticket: 1 }, "propagate", null);
  assert.ok(p1.ok);
  const p2 = claimBusy(p1.state, { kind: "P", ticket: 2 }, "propagate", null);
  assert.ok(p2.ok);
  assert.deepEqual(p2.state.busyOwner, { kind: "P", ticket: 2 });
  assert.equal(releaseBusy(p2.state, { kind: "P", ticket: 1 }), p2.state);
  assert.deepEqual(claimBusy(p2.state, { kind: "P", ticket: 1 }, "propagate", null), { ok: false, running: "P" });
  // A writer that is not converted yet sets busy without an owner: foreign too.
  const legacy = { ...initialCausticTabState(), busy: true, phase: "fit" as const };
  assert.deepEqual(claimBusy(legacy, { kind: "P", ticket: 3 }, "propagate", null), { ok: false, running: "unknown" });
});

test("R00c/start: a refused start names both jobs and leaves the running job untouched", () => {
  const fit = startCampaignJob(populated(), "F", { ...progress, phase: "fit", total: 0, done: 0 });
  assert.ok(fit.ok);
  const running = fit.state;
  const frozen = structuredClone(running);
  for (const kind of ["A", "O", "F", "Q", "T"] as const) {
    const decision = startCampaignJob(running, kind);
    assert.deepEqual(decision, { ok: false, reason: "busy", notice: { kind: "refused", job: kind, running: "F" } }, kind);
  }
  assert.deepEqual(running, frozen);
  assert.equal(isCurrent(running, fit.ticket), true);
  assert.equal(EN.causticJobRefused("O", "F"), "The observation was not started: the fit is still running.");
  assert.equal(DE.causticJobRefused("O", "F"), "Die Beobachtung wurde nicht gestartet: der Fit läuft noch.");
  const legacy = startCampaignJob({ ...initialCausticTabState(), busy: true, phase: "observe" }, "F");
  assert.deepEqual(legacy, { ok: false, reason: "busy", notice: { kind: "refused", job: "F", running: "unknown" } });
  assert.equal(DE.causticJobRefused("F", "unknown"), "Der Fit wurde nicht gestartet: ein anderer Auftrag läuft noch.");
  const propagating = claimBusy(initialCausticTabState(), { kind: "P", ticket: 4 }, "propagate", null);
  assert.ok(propagating.ok);
  assert.deepEqual(startCampaignJob(propagating.state, "A"), {
    ok: false,
    reason: "busy",
    notice: { kind: "refused", job: "A", running: "P" },
  });
});

test("R00c/fit and observe start: recovery and both confirmations go, the observations and the fit on screen stay", () => {
  for (const kind of ["F", "O"] as const) {
    const before = populated();
    const decision = startCampaignJob(before, kind);
    assert.ok(decision.ok, kind);
    assert.equal(decision.state.observations, before.observations, kind);
    assert.equal(decision.state.fit, before.fit, kind);
    assert.equal(decision.state.envelope, before.envelope, kind);
    assertRecoveryGone(decision.state, kind);
    // The review release belonged to the old fit; a new fit has to be confirmed again.
    assert.equal(decision.state.reviewHandoffConfirmed, false, kind);
    assertViewerClosed(decision.state, kind);
    assert.equal(decision.state.phase, kind === "F" ? "fit" : "observe", kind);
    assert.equal(decision.effects.viewerReset, true, kind);
  }
});

// ── the replacement table, row by row ─────────────────────────────────

test("R00c/import: a campaign import replaces every job, names what it discarded and may replace an older import", () => {
  const running = observing();
  const decision = startCampaignJob(running, "I");
  assert.ok(decision.ok);
  const state = decision.state;
  assert.deepEqual(state.tickets, { A: 1, O: 2, F: 1, I: 1, Q: 1, T: 1 });
  assert.deepEqual(state.busyOwner, { kind: "I", ticket: 1 });
  assert.deepEqual(state.progressOwner, { kind: "I", ticket: 1 });
  assert.equal(state.phase, "bundle");
  assert.equal(isCurrent(state, { kind: "O", value: 1 }), false);
  assert.deepEqual(decision.effects.revoked, [{ kind: "O", ticket: 1 }]);
  assert.deepEqual(decision.effects.notices, [{ kind: "discarded", job: "O", reason: "campaign-import" }]);
  assertViewerClosed(state, "import");
  assert.equal(DE.causticJobDiscarded("O", "campaign-import"), "Die Beobachtung wurde durch einen Kampagnenimport verworfen.");
  assert.equal(EN.causticJobDiscarded("O", "campaign-import"), "The observation was discarded because of a campaign import.");

  const newer = startCampaignJob(state, "I");
  assert.ok(newer.ok);
  assert.equal(isCurrent(newer.state, decision.ticket), false);
  assert.deepEqual(newer.effects.notices, [{ kind: "discarded", job: "I", reason: "campaign-import" }]);

  // A propagation loses the spinner to the import but keeps running: no P reset, no notice.
  const propagating = claimBusy(populated(), { kind: "P", ticket: 3 }, "propagate", null);
  assert.ok(propagating.ok);
  const overP = startCampaignJob(propagating.state, "I");
  assert.ok(overP.ok);
  assert.equal(overP.effects.propagation, "none");
  assert.deepEqual(overP.effects.revoked, [{ kind: "P", ticket: 3 }]);
  assert.deepEqual(overP.effects.notices, []);
});

test("R00c/fit input: wavelength and z_ref keep O and the observations, drop the fit level and the recovery", () => {
  for (const [key, field, value] of [
    ["causticWavelength", "wavelengthUm", "0.532"],
    ["causticZRef", "zRefMm", "12"],
  ] as const) {
    const before = observing();
    const next = applyCausticTextParam(before, key, value);
    assert.ok(next !== null && next !== before, key);
    assert.equal(next[field], value, key);
    assert.equal(next.observations, before.observations, key);
    assert.equal(next.selectedRowId, "src:0", key);
    assert.deepEqual(next.groups, [], key);
    assert.equal(next.fit, null, key);
    assert.equal(next.ensemble, null, key);
    assert.equal(next.envelope, null, key);
    assert.equal(next.reviewHandoffConfirmed, false, key);
    assertRecoveryGone(next, key);
    assertViewerClosed(next, key);
    // The running observation keeps its ticket, busy and progress.
    assert.deepEqual(next.tickets, { A: 0, O: 1, F: 1, I: 1, Q: 0, T: 1 }, key);
    assert.equal(next.busy, true, key);
    assert.deepEqual(next.busyOwner, before.busyOwner, key);
    assert.equal(next.progress, before.progress, key);
    assert.equal(next.trainDraftCampaign, "c1", key);
  }
  const effects = applyCampaignTransition(observing(), "fit-input").effects;
  assert.deepEqual(effects, { viewerReset: true, propagation: "reset", revoked: [], notices: [] });
  // The group assignment is the same row of the table.
  const ungrouped = observing();
  const grouped = applyCausticRowParam(ungrouped, "causticGroup-src:0", "front");
  assert.ok(grouped !== null);
  assert.equal(grouped.rows[0].groupId, "front");
  assert.equal(grouped.observations, ungrouped.observations);
  assert.equal(grouped.tickets.O, 1);
  assert.deepEqual(grouped.busyOwner, ungrouped.busyOwner);
  assert.equal(grouped.fit, null);
  assertRecoveryGone(grouped, "group");
});

test("R00c/observation input: pitch, z, page, background, camera statements and derived z drop O, F and the recovery", () => {
  const setters: [string, (state: CausticTabState) => CausticTabState | null][] = [
    ["pitch", (state) => applyCausticTextParam(state, "causticPitchX", "5.5")],
    ["z", (state) => applyCausticRowParam(state, "causticZ-src:0", "11")],
    ["page", (state) => applyCausticRowParam(state, "causticPage-src:1", "4")],
    ["background", (state) => setCausticBackgroundMethod(state, "none")],
    ["camera preset", (state) => applyCausticCameraPreset(state, "typical")],
    ["derived z", (state) => adoptDerivedZMm({ ...state, rows: [{ ...state.rows[0], zMm: "", derivedZMm: "12" }] }, "all")],
  ];
  for (const [label, commit] of setters) {
    const next = commit(observing());
    assert.ok(next !== null, label);
    assert.deepEqual(next.observations, {}, label);
    assert.equal(next.discardedObservationCount, 2, label);
    assert.equal(next.selectedRowId, null, label);
    assert.equal(next.fit, null, label);
    assertRecoveryGone(next, label);
    assertViewerClosed(next, label);
    assert.equal(next.tickets.O, 2, label);
    assert.equal(next.busy, false, label);
    assert.equal(next.busyOwner, null, label);
    assert.equal(next.progress, null, label);
  }
  const effects = applyCampaignTransition(observing(), "observation-input").effects;
  assert.deepEqual(effects.revoked, [{ kind: "O", ticket: 1 }]);
  assert.deepEqual(effects.notices, [{ kind: "discarded", job: "O", reason: "observation-input" }]);
  assert.equal(effects.propagation, "reset");
  // Before any observation exists the same row still supersedes a running O.
  const empty = { ...observing(), observations: {} };
  const unobserved = invalidateCaustic(empty, "observations");
  assert.equal(unobserved.observations, empty.observations);
  assert.equal(unobserved.tickets.O, 2);
});

test("R00c/inclusion: a running O is replaced, the fit and the recovery go, still valid observations stay", () => {
  const before = observing();
  const next = setCausticRowsIncluded(before, new Set(["src:1"]), false);
  assert.equal(next.rows[1].included, false);
  assert.equal(next.observations, before.observations);
  assert.equal(next.fit, null);
  assertRecoveryGone(next, "inclusion");
  assertViewerClosed(next, "inclusion");
  assert.equal(next.tickets.O, 2);
  assert.equal(next.busyOwner, null);
});

test("R00c/train input and optic commit: the recovery goes, A/O/F, the fit and the envelope stay", () => {
  for (const trigger of ["train-input", "optic-commit"] as const) {
    const before = observing();
    const { state, effects } = applyCampaignTransition(before, trigger);
    assert.equal(state.observations, before.observations, trigger);
    assert.equal(state.fit, before.fit, trigger);
    assert.equal(state.envelope, before.envelope, trigger);
    assert.equal(state.reviewHandoffConfirmed, true, trigger);
    assert.equal(state.trainDraftCampaign, "c1", trigger);
    assertRecoveryGone(state, trigger);
    assert.deepEqual(state.busyOwner, before.busyOwner, trigger);
    assert.equal(state.tickets.O, 1, trigger);
    assert.equal(state.tickets.F, 0, trigger);
    assert.equal(state.tickets.I, 1, trigger);
    assert.equal(effects.propagation, "none", trigger);
  }
});

test("R00c/beamline: a project edit keeps all measurement work and only syncs P", () => {
  const before = populated();
  const { state, effects } = applyCampaignTransition(before, "beamline");
  assert.equal(state.observations, before.observations);
  assert.equal(state.fit, before.fit);
  assert.equal(state.trainResult, before.trainResult);
  assert.equal(state.viewerOpen, true);
  assert.equal(state.viewerPhase, "render");
  assert.deepEqual(state.tickets, { A: 0, O: 0, F: 0, I: 1, Q: 1, T: 0 });
  assert.deepEqual(effects, { viewerReset: false, propagation: "sync", revoked: [], notices: [] });
});

test("R00c/own commit: a job committing its own result does not supersede itself", () => {
  const source = startCampaignJob(populated(), "Q");
  assert.ok(source.ok);
  const own = applyCampaignTransition(source.state, "beamline", source.ticket);
  assert.equal(isCurrent(own.state, source.ticket), true);
  assert.deepEqual(own.state.busyOwner, { kind: "Q", ticket: source.ticket.value });
  assert.equal(own.state.tickets.I, source.state.tickets.I + 1);
  // The same edit by somebody else replaces the waiting source import by name.
  const foreign = applyCampaignTransition(source.state, "beamline");
  assert.equal(isCurrent(foreign.state, source.ticket), false);
  assert.deepEqual(foreign.effects.notices, [{ kind: "discarded", job: "Q", reason: "beamline" }]);
});

test("R00c/abort: every user job and its runtime go, the data stay and P is reset", () => {
  const before = startCampaignJob(populated(), "F");
  assert.ok(before.ok);
  const { state, effects } = applyCampaignTransition(before.state, "abort");
  assert.equal(state.busy, false);
  assert.equal(state.phase, null);
  assert.equal(state.progress, null);
  assert.equal(state.busyOwner, null);
  assert.equal(state.progressOwner, null);
  assert.equal(state.observations, before.state.observations);
  assert.equal(state.fit, before.state.fit);
  for (const kind of CAMPAIGN_JOB_KINDS) assert.equal(state.tickets[kind], before.state.tickets[kind] + 1, kind);
  assert.equal(effects.propagation, "reset");
  assert.deepEqual(effects.notices, [{ kind: "discarded", job: "F", reason: "abort" }]);
  assertViewerClosed(state, "abort");
});

test("R00c/no-op: power, language, display and unchanged inputs discard nothing", () => {
  const before = observing();
  const power = applyCausticTextParam(before, "causticPower", "2.5");
  assert.ok(power !== null);
  assert.equal(power.powerW, "2.5");
  for (const field of ["tickets", "observations", "fit", "ensemble", "envelope", "trainResult", "lastTrainRecovery", "busyOwner", "progress"] as const) {
    assert.equal(power[field], before[field], field);
  }
  assert.equal(power.viewerOpen, true);
  assert.equal(applyCausticTextParam(before, "causticWavelength", before.wavelengthUm), before);
  assert.equal(applyCausticTextParam(before, "causticPitchX", before.pitchX), before);
  assert.equal(applyCausticRowParam(before, "causticZ-src:0", "10"), before);
  assert.equal(setCausticRowsIncluded(before, "all", true), before);
  assert.equal(setCausticBackgroundMethod(before, before.backgroundMethod), before);
  assert.equal(adoptDerivedZMm(before, "all"), before);
  assert.equal(invalidateCaustic(before, "none"), before);
  // Language and display: the transition row "none" is the identical state, and
  // rendering a notice in either language reads the state without writing it.
  const frozen = structuredClone(before);
  assert.deepEqual(applyCampaignTransition(before, "none"), {
    state: before,
    effects: { viewerReset: false, propagation: "none", revoked: [], notices: [] },
  });
  EN.causticJobDiscarded("O", "fit-input");
  DE.causticJobDiscarded("O", "fit-input");
  assert.deepEqual(before, frozen);
  const folded = toggleZGroupOpen(before, "z:10", true);
  assert.equal(folded.tickets, before.tickets);
  assert.equal(folded.observations, before.observations);
  // Stripping a suggestion next to a z the operator already typed moves no input.
  const typed = { ...before, rows: [{ ...before.rows[0], derivedZMm: "12" }, before.rows[1]] };
  const stripped = adoptDerivedZMm(typed, "all");
  assert.equal(stripped.rows[0].derivedZMm, undefined);
  assert.equal(stripped.observations, before.observations);
  assert.equal(stripped.tickets, before.tickets);
});

test("R00c/viewer: every invalidating transition closes the viewer and leaves it idle", () => {
  const invalidating: CampaignTrigger[] = [
    "capture-commit",
    "observation-input",
    "fit-input",
    "inclusion",
    "train-input",
    "optic-commit",
    "abort",
  ];
  for (const trigger of invalidating) {
    const { state, effects } = applyCampaignTransition(populated(), trigger);
    assertViewerClosed(state, trigger);
    assert.equal(effects.viewerReset, true, trigger);
    assert.equal(state.viewerPreviewView, populated().viewerPreviewView, trigger);
  }
  for (const kind of CAMPAIGN_JOB_KINDS) {
    const decision = startCampaignJob(populated(), kind);
    assert.ok(decision.ok, kind);
    assertViewerClosed(decision.state, `start ${kind}`);
    assert.equal(decision.effects.viewerReset, true, kind);
  }
});

test("R00c/export: the export shows its own progress and loses it when the snapshot no longer matches", () => {
  const exportOwner: CampaignOwner = { kind: "export", ticket: 1 };
  const bundle: CausticProgress = { phase: "bundle", done: 0, total: 0, label: "writing", startedAt: 5 };
  const exporting = claimProgress(populated(), exportOwner, bundle);
  assert.ok(exporting.ok);
  assert.equal(exporting.state.busy, false);
  assert.deepEqual(claimProgress(observing(), exportOwner, bundle), { ok: false, running: "O" });
  const changed = applyCausticTextParam(exporting.state, "causticWavelength", "0.8");
  assert.ok(changed !== null);
  assert.equal(changed.progress, null);
  assert.equal(changed.progressOwner, null);
  const effects = applyCampaignTransition(exporting.state, "fit-input").effects;
  assert.deepEqual(effects.revoked, [exportOwner]);
  assert.deepEqual(effects.notices, []);
  // A late cleanup of that export no longer owns anything.
  assert.equal(releaseBusy(changed, exportOwner), changed);
  // project.json is part of the snapshot too: a project edit takes the bar, not
  // the measurement work, and closes nothing.
  const edited = applyCampaignTransition(exporting.state, "beamline");
  assert.equal(edited.state.progress, null);
  assert.equal(edited.state.fit, exporting.state.fit);
  assert.equal(edited.state.viewerOpen, true);
  assert.deepEqual(edited.effects, { viewerReset: false, propagation: "sync", revoked: [exportOwner], notices: [] });
});

test("R00c/recovery: result, R, view and eligibility are set and cleared together; a diagnosis unconfirms", () => {
  const before = populated();
  assert.equal(before.trainResult?.reviewConfirmed, true);
  const recovery = recoveryOf("t1");
  const set = setCampaignRecovery(before, recovery, { ...viewOf(false), reviewConfirmed: false, adopted: false }, {
    allowed: false,
    reasons: ["conditioning-review"],
  });
  assert.equal(set.lastTrainRecovery, recovery);
  assert.equal(set.trainResult?.reviewConfirmed, false);
  assert.equal(set.trainResult?.adopted, false);
  assert.deepEqual(set.trainEligibility, { allowed: false, reasons: ["conditioning-review"] });
  const cleared = clearCampaignRecovery(set);
  assertRecoveryGone(cleared, "clear");
  assert.equal(clearCampaignRecovery(cleared), cleared);
});

test("R00c/rollback: the snapshot's data come back, its tickets and runtime owners never do", () => {
  const snapshot = populated();
  const observe = startCampaignJob(snapshot, "O");
  assert.ok(observe.ok);
  const imported = startCampaignJob(observe.state, "I");
  assert.ok(imported.ok);
  const { state, effects } = restoreCampaignSnapshot(imported.state, snapshot, ["bundle-shape-invalid"]);
  assert.equal(state.fit, snapshot.fit);
  assert.equal(state.observations, snapshot.observations);
  assert.equal(state.lastTrainRecovery, snapshot.lastTrainRecovery);
  assert.equal(state.tickets, imported.state.tickets);
  assert.equal(isCurrent(state, observe.ticket), false);
  assert.equal(state.busy, false);
  assert.equal(state.phase, null);
  assert.equal(state.progress, null);
  assert.equal(state.busyOwner, null);
  assert.equal(state.progressOwner, null);
  assert.equal(state.envelope, null);
  assert.deepEqual(state.errs, ["bundle-shape-invalid"]);
  assert.equal(state.bundleNote, null);
  assertViewerClosed(state, "rollback");
  assert.deepEqual(effects, { viewerReset: true, propagation: "reset", revoked: [{ kind: "I", ticket: 1 }], notices: [] });
});

test("R00c/i18n: every job and every discarding trigger has its own EN and DE wording with real umlauts", () => {
  for (const job of [...CAMPAIGN_JOB_KINDS, "P", "export", "unknown"]) {
    assert.notEqual(EN.causticJobLabel(job), job, job);
    assert.notEqual(DE.causticJobLabel(job), job, job);
    assert.notEqual(DE.causticJobLabel(job), EN.causticJobLabel(job), job);
    assert.match(EN.causticJobRefused("F", job), /^The fit was not started: .+ is still running\.$/, job);
    assert.match(DE.causticJobRefused("F", job), /^Der Fit wurde nicht gestartet: .+ läuft noch\.$/, job);
  }
  for (const trigger of Object.keys(CAMPAIGN_TRANSITION_RULES) as CampaignTrigger[]) {
    if (CAMPAIGN_TRANSITION_RULES[trigger].supersedes.length === 0) continue;
    assert.notEqual(EN.causticJobReason(trigger), trigger, trigger);
    assert.notEqual(DE.causticJobReason(trigger), trigger, trigger);
    assert.match(EN.causticJobDiscarded("O", trigger), /^The observation was discarded because of .+\.$/, trigger);
    assert.match(DE.causticJobDiscarded("O", trigger), /^Die Beobachtung wurde durch .+ verworfen\.$/, trigger);
  }
  assert.match(DE.causticJobReason("fit-input"), /Änderung von Wellenlänge/);
  assert.match(DE.causticJobReason("observation-input"), /Pixelgröße/);
  assert.match(DE.causticJobReason("source-commit"), /übernommene/);
  for (const text of [DE.causticJobReason("fit-input"), DE.causticJobReason("observation-input"), DE.causticJobReason("source-commit")]) {
    assert.doesNotMatch(text, /Aenderung|groesse|uebernommen/, text);
  }
});

test("C5a/the observation and campaign commits are the fit-input and project-import rows under their own names", () => {
  const cases = [
    ["observation-commit", "fit-input", "O", "newly observed frames", "neu beobachtete Frames"],
    ["campaign-commit", "project-import", "I", "an adopted campaign", "eine übernommene Kampagne"],
  ] as const;
  for (const [own, twin, committer, en, de] of cases) {
    assert.deepEqual(CAMPAIGN_TRANSITION_RULES[own], CAMPAIGN_TRANSITION_RULES[twin], own);
    // A foreign running fit, and the committing job's own ticket: the same state and effects, only the reason differs.
    const fit = startCampaignJob(populated(), "F");
    const job = startCampaignJob(populated(), committer);
    assert.ok(fit.ok && job.ok, own);
    for (const [state, by] of [
      [fit.state, null],
      [job.state, job.ticket],
    ] as const) {
      const mine = applyCampaignTransition(state, own, by);
      const other = applyCampaignTransition(state, twin, by);
      assert.deepEqual(mine.state, other.state, own);
      assert.deepEqual({ ...mine.effects, notices: [] }, { ...other.effects, notices: [] }, own);
      assert.deepEqual(mine.effects.notices, other.effects.notices.map((notice) => ({ ...notice, reason: own })), own);
    }
    assert.deepEqual(applyCampaignTransition(fit.state, own).effects.notices, [{ kind: "discarded", job: "F", reason: own }], own);
    assert.equal(EN.causticJobDiscarded("F", own), `The fit was discarded because of ${en}.`);
    assert.equal(DE.causticJobDiscarded("F", own), `Der Fit wurde durch ${de} verworfen.`);
  }
});
