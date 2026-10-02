// ---------------------------------------------------------------------------
// R00b test harness: marked production regions of `apps/web/src/main.ts`,
// loaded UNCHANGED into a fresh temporary module.
//
// `main.ts` cannot be imported by a test: at module scope it queries the DOM
// and imports CSS. The `[I5a]` marker pairs cut out exactly the declarations a
// transition test needs - module variables, dispatchers and handlers - and this
// harness writes them into a temporary `.mts` file that node's own type
// stripping executes, the same mechanism that ships in the Vorbild
// `recovery-worker-identity.test.ts` (tag `I3b`). The lifted regions stay byte
// for byte what ships; only the names they close over are supplied by the
// generated header below, and every one of those is either the real module or
// an explicitly named stand-in.
//
// A missing marker is a hard failure (see `markedRegion`) and is covered by its
// own test: a harness that quietly found nothing would let every later region
// test pass for the wrong reason.
//
// R00b finding - why the worker fake is installed before the import and why
// `worker.next()` waits instead of asserting: the production
// `getCausticWorker` builds its worker with a bare global `new Worker(...)`,
// resolved against `globalThis` at CALL time. Inside `observeCausticCampaign`
// that call happens only after `await file.arrayBuffer()`, i.e. after the first
// microtask of the round. A test that reads the instance list synchronously
// right after starting the round therefore sees no worker even though the
// dispatcher is perfectly healthy. `worker.next()` now WAITS for the instance
// (bounded by WORKER_WAIT_MS) and, if the round ends without one, reports the
// real reason - the round error or the recorded `S.caustic.errs` - instead of
// the misleading "never created a worker".
//
// The temp module lives in `<tmp>/apps/web/src/`, so `new URL("./caustic-
// worker.ts", import.meta.url)` resolves the way it does in the shipping tree;
// the fake accepts any URL and only records it.
//
// NOTE: node runs these files in strip-only mode, so this file uses no
// TypeScript-only CLASS syntax (no parameter properties, no `private` fields).
// ---------------------------------------------------------------------------

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ModeForgeProject } from "../../packages/api/src/index.ts";
import { causticFrameRenderCache } from "../../apps/web/src/caustic-frame-cache.ts";
import { initialState } from "../../apps/web/src/state.ts";
import { S } from "../../apps/web/src/store.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
/**
 * The `main.ts` whose regions are loaded. `I5A_MAIN_SOURCE` selects another
 * copy (e.g. `git show <commit>:apps/web/src/main.ts` written to a temp file)
 * so the same behaviour tests run against an older source without a second
 * working tree. Everything else - state.ts, i18n, packages - stays the working
 * tree's; such a run only proves something while those are unchanged.
 */
const MAIN_PATH = process.env.I5A_MAIN_SOURCE ?? join(REPO, "apps", "web", "src", "main.ts");

/** Absolute `file://` URL of a repository file, so the temp module can import it. */
function moduleUrl(...segments: string[]): string {
  return pathToFileURL(join(REPO, ...segments)).href;
}

/**
 * The regions this first R00b part loads, in load order.
 *
 * `R11` is the observation handler under test. It closes over the worker
 * dispatcher (`inv-dispatcher-worker`, `inv-dispatcher-job`), its module
 * variables (`mod-caustic-worker`), the input helpers it reads from the UI
 * (`dep-caustic-inputs`), the progress helpers (`mod-progress`, `R01.2`) and
 * the error writer (`R01.1`).
 *
 * R01/R02 add the real worker abort (`R02`), the abort action (`R01.3`) and
 * what the shared transition of `R01.1` closes over: the propagation variables
 * (`mod-propagation`), the source selection (`dep-active-source`), the I3b
 * identity region, the propagation return (`R03`) and plan/sync (`R04`). The
 * I3b region sits between two I5a regions and carries its own tag.
 *
 * R14/R03/R04 add the bundle import: `R14`, `R15` and `R16` are consecutive
 * parts of one function and are loaded in that order, with what they close
 * over - the outcome split (`I2b` bundle-import-outcome), the payload routing
 * (`I4b`), the project parser of the interpretation (`dep-source-archive`), the
 * imported project fields (`I2b` imported-project-state) and `setProject`
 * (`R05.1`), which the R04 probes also use for a real lens change.
 *
 * R06/R07 add the measurement-train card: the recovery invalidation (`R06.1`
 * with the nested `I4b` train-invalidation, `mod-train-recovery`, `R06.2`), the
 * contract and R (`R07.1`), the diagnosis, the setup switch and the release
 * (`R07.2`), and what they close over - the reason texts (`dep-train-reasons`),
 * the warning lines (`I4b` recovery-notices), the adoption gate (`I4b`
 * adoption-gate), the train builder (`dep-train-build`) and the card's
 * viewmodel (`dep-recovery-viewmodel`). The diagnosis runs the real head job.
 *
 * R05/R08 add the project writers: the JSON project import (`R05.2`), the
 * direct handoff (`R08.1`), the card's two adoptions (`R08.2`) with the record
 * builder they call (`I4b` recovery-record). The preset action (`R05.3`) is an
 * entry of the `actions` object, see CAMPAIGN_TRANSITION_ACTION_REGIONS.
 *
 * R09 adds the input commits of the tab: the shared commit path (`R09.1`), the
 * override (`R09.2`), the measurement-train controls (`R09.3`) with the draft
 * editor they call (`I4b` train-draft), the text-field commit (`R09.6`) with the
 * discard question in front of it (`dep-caustic-discard-confirm`). The camera,
 * inclusion and OME-z buttons (`R09.4`) and the language switch
 * (`act-tab-lang`) are entries of the `actions` object; the flat-field,
 * background and override-reason fields (`R09.5`) are `case`s of `applyField`,
 * see CAMPAIGN_TRANSITION_FIELD_REGIONS.
 *
 * R10/R11 add the capture job: the file preflight with its loop (`R10.1`) and
 * the file picker that enters it (`R10.2`). The drop entry (`R10.3`) registers
 * a document listener at module scope and is not loaded; it calls the same
 * `ingestCausticFiles`.
 *
 * R15/R12 add the fit job (`R12`), which closes over the row grouping of the
 * campaign table, the z_ref resolution and the pinned ensemble draw count; the
 * bundle adoption (`R15`) is already part of the import above and now also
 * reaches the project switch helpers of `R05.1`, the train builder
 * (`dep-train-build`) and the diagnosis (`R07.2`).
 *
 * R13/R17 add the export (`R13`) with the campaign.json it writes
 * (`dep-campaign-context`), and the optic import (`R17`) with its file picker
 * (`entry-train-optic`), the text decoding (`inv-text-import`), the declaration
 * scan (`I4b` train-optic-declaration) and the prescription hash
 * (`dep-prescription-hash`, whose `crypto` the header shadows).
 *
 * R18/R21 add the source import (`R18`) with the one project assignment it
 * decides through (`I4b` bundle-source-apply) and its file picker
 * (`entry-source-file`); its archive read is the header's `readCausticBundle`,
 * which the test can hold. And the image-analyzer handoff (`R21`) with the file
 * lookup of the viewer (`dep-viewer-lookup`); the image tab's loader, re-decoder
 * and analysis live outside every marked region and are header stand-ins.
 *
 * R16 adds no region (the rollback is the tail of the import above): the header
 * imports the `restoreCampaignSnapshot` it calls, and the render stand-in takes
 * a one-shot hook for the defensive probes (a started P(B), a younger import).
 */
export const CAMPAIGN_TRANSITION_REGIONS: readonly (string | readonly [tag: string, name: string])[] = [
  "mod-caustic-worker",
  "inv-dispatcher-worker",
  "R02",
  "inv-dispatcher-job",
  "dep-caustic-inputs",
  "R01.1",
  "mod-progress",
  "R01.2",
  "R10.1",
  "R10.2",
  "R11",
  "R12",
  "mod-propagation",
  "dep-active-source",
  ["I3b", "propagation-identity"],
  "R03",
  "R04",
  "R01.3",
  ["I2b", "bundle-import-outcome"],
  "R14",
  "R15",
  "R16",
  ["I4b", "bundle-payload-routing"],
  "dep-source-archive",
  ["I2b", "imported-project-state"],
  "R05.1",
  "dep-train-reasons",
  ["I4b", "recovery-notices"],
  "R06.1",
  ["I4b", "adoption-gate"],
  "mod-train-recovery",
  "R06.2",
  "dep-train-build",
  "R07.1",
  "dep-recovery-viewmodel",
  "R07.2",
  "R05.2",
  ["I4b", "recovery-record"],
  "R08.1",
  "R08.2",
  ["I4b", "train-draft"],
  "R09.1",
  "R09.2",
  "R09.3",
  "dep-caustic-discard-confirm",
  "R09.6",
  "dep-campaign-context",
  "R13",
  ["I4b", "train-optic-declaration"],
  "inv-text-import",
  "dep-prescription-hash",
  "R17",
  "entry-train-optic",
  ["I4b", "bundle-source-apply"],
  "R18",
  "entry-source-file",
  "dep-viewer-lookup",
  "R21",
];

/**
 * Regions that are entries of the production `actions` object rather than
 * declarations. They are loaded unchanged inside an object literal of their own
 * (`markedActions`), which is the only syntax their text is valid in.
 */
export const CAMPAIGN_TRANSITION_ACTION_REGIONS: readonly string[] = ["act-tab-lang", "R05.3", "R09.4", "act-declare-again"];

/**
 * Regions that are `case` clauses of the production `applyField` switch. They
 * are loaded unchanged inside a `switch (key)` of their own (`markedApplyField`),
 * which, like the production function, answers `false` for any other key.
 */
export const CAMPAIGN_TRANSITION_FIELD_REGIONS: readonly string[] = ["R09.5"];

/** The shipping source of `main.ts`. Read-only; the harness never writes it. */
export function readMainSource(): string {
  return readFileSync(MAIN_PATH, "utf8");
}

/**
 * The text between `// [I5a] <name> begin` and `// [I5a] <name> end`.
 *
 * A missing or unterminated marker throws with the marker name: the harness
 * must never report a green test for a region it did not actually load.
 */
export function markedRegion(source: string, name: string, tag = "I5a"): string {
  const begin = `// [${tag}] ${name} begin`;
  const end = `// [${tag}] ${name} end`;
  const from = source.indexOf(begin);
  const to = source.indexOf(end);
  assert.ok(from >= 0, `main.ts no longer carries the marker "${begin}"`);
  assert.ok(to > from, `main.ts no longer carries the marker "${end}"`);
  return source.slice(from + begin.length, to);
}

// ---------------------------------------------------------------------------
// Browser stand-ins (R00b building blocks, no tests of their own yet).
//
// Every stand-in is built by `guarded`: it knows exactly the names listed here
// and THROWS on any other read or write. A browser stand-in that silently
// answers `undefined` turns a missing piece into a confusing failure far away,
// while this one names the missing member at the point of use.
// ---------------------------------------------------------------------------

/** Names node's own tooling may look up on an arbitrary object; never state. */
const INSPECTION_KEYS = new Set(["toJSON", "inspect"]);

/**
 * An object that only knows the explicitly listed names.
 *
 * Symbols, inherited names (`toString`, `constructor`, ...) and the inspection
 * keys above pass through, because neither states nor simulates anything - they
 * only keep error messages and `console.log` readable.
 */
function guarded<T extends object>(label: string, target: T): T {
  return new Proxy(target, {
    get(object, property, receiver) {
      if (typeof property === "symbol" || property in object) {
        return Reflect.get(object, property, receiver);
      }
      if (INSPECTION_KEYS.has(property)) return undefined;
      throw new Error(
        `${label}.${String(property)} has no stand-in in this harness; add it explicitly if the code under test needs it`,
      );
    },
    set(object, property, value, receiver) {
      if (typeof property === "symbol" || property in object) {
        return Reflect.set(object, property, value, receiver);
      }
      throw new Error(
        `${label}.${String(property)} has no stand-in in this harness; add it explicitly if the code under test needs it`,
      );
    },
  }) as T;
}

/** `element.style`: CSS property names are open ended, so writes are kept. */
export type FakeStyle = Record<string, string> & {
  setProperty: (name: string, value: string) => void;
  getPropertyValue: (name: string) => string;
  removeProperty: (name: string) => void;
};

function createFakeStyle(): FakeStyle {
  const values = new Map<string, string>();
  const base = {
    setProperty(name: string, value: string): void {
      values.set(name, String(value));
    },
    getPropertyValue(name: string): string {
      return values.get(name) ?? "";
    },
    removeProperty(name: string): void {
      values.delete(name);
    },
  };
  return new Proxy(base, {
    get(object, property, receiver) {
      if (typeof property === "symbol" || property in object) {
        return Reflect.get(object, property, receiver);
      }
      return values.get(String(property)) ?? "";
    },
    set(object, property, value) {
      if (typeof property === "symbol" || property in object) {
        return Reflect.set(object, property, value);
      }
      values.set(String(property), String(value));
      return true;
    },
  }) as unknown as FakeStyle;
}

/** `element.classList`. */
export type FakeClassList = {
  add: (...names: string[]) => void;
  remove: (...names: string[]) => void;
  contains: (name: string) => boolean;
  toggle: (name: string, force?: boolean) => boolean;
  readonly length: number;
  readonly value: string;
};

/** A DOM element stand-in: enough to build and arm a control, nothing more. */
export type FakeElement = {
  tagName: string;
  id: string;
  className: string;
  title: string;
  textContent: string;
  innerHTML: string;
  innerText: string;
  value: string;
  type: string;
  accept: string;
  multiple: boolean;
  files: unknown[] | null;
  checked: boolean;
  disabled: boolean;
  hidden: boolean;
  readonly children: FakeElement[];
  parentNode: FakeElement | null;
  readonly style: FakeStyle;
  readonly classList: FakeClassList;
  readonly dataset: Record<string, string>;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  removeAttribute: (name: string) => void;
  hasAttribute: (name: string) => boolean;
  addEventListener: (type: string, listener: (event: unknown) => void) => void;
  removeEventListener: (type: string, listener: (event: unknown) => void) => void;
  /** Test-side trigger; production code only registers listeners. */
  emit: (type: string, event?: unknown) => void;
  appendChild: (child: FakeElement) => FakeElement;
  append: (...nodes: FakeElement[]) => void;
  replaceChildren: (...nodes: FakeElement[]) => void;
  remove: () => void;
  click: () => void;
  focus: () => void;
  blur: () => void;
};

export function createFakeElement(tagName: string): FakeElement {
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const attributes = new Map<string, string>();
  const classes = new Set<string>();
  const children: FakeElement[] = [];

  const element: FakeElement = {
    tagName: String(tagName).toUpperCase(),
    id: "",
    className: "",
    title: "",
    textContent: "",
    innerHTML: "",
    innerText: "",
    value: "",
    type: "",
    accept: "",
    multiple: false,
    files: null,
    checked: false,
    disabled: false,
    hidden: false,
    children,
    parentNode: null,
    style: createFakeStyle(),
    classList: guarded("element.classList", {
      add: (...names: string[]) => {
        for (const name of names) classes.add(name);
      },
      remove: (...names: string[]) => {
        for (const name of names) classes.delete(name);
      },
      contains: (name: string) => classes.has(name),
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !classes.has(name);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
      length: 0,
      value: "",
    } as FakeClassList),
    dataset: {},
    setAttribute(name: string, value: string): void {
      attributes.set(name, String(value));
    },
    getAttribute(name: string): string | null {
      const value = attributes.get(name);
      return value === undefined ? null : value;
    },
    removeAttribute(name: string): void {
      attributes.delete(name);
    },
    hasAttribute(name: string): boolean {
      return attributes.has(name);
    },
    addEventListener(type: string, listener: (event: unknown) => void): void {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
    removeEventListener(type: string, listener: (event: unknown) => void): void {
      const list = listeners.get(type) ?? [];
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
      listeners.set(type, list);
    },
    emit(type: string, event?: unknown): void {
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event ?? {});
    },
    appendChild(child: FakeElement): FakeElement {
      children.push(child);
      child.parentNode = element;
      return child;
    },
    append(...nodes: FakeElement[]): void {
      for (const node of nodes) element.appendChild(node);
    },
    replaceChildren(...nodes: FakeElement[]): void {
      for (const child of children) child.parentNode = null;
      children.length = 0;
      element.append(...nodes);
    },
    remove(): void {
      const parent = element.parentNode;
      if (parent === null) return;
      const index = parent.children.indexOf(element);
      if (index >= 0) parent.children.splice(index, 1);
      element.parentNode = null;
    },
    click(): void {
      element.emit("click");
    },
    focus(): void {
      element.emit("focus");
    },
    blur(): void {
      element.emit("blur");
    },
  };

  return guarded(`document.createElement(${JSON.stringify(tagName)})`, element);
}

/** `document` stand-in; everything not listed here throws on access. */
export type FakeDocument = {
  createElement: (tagName: string) => FakeElement;
  createElementNS: (namespace: string, tagName: string) => FakeElement;
  createTextNode: (text: string) => { textContent: string };
  readonly body: FakeElement;
  readonly documentElement: FakeElement;
  readonly created: FakeElement[];
  activeElement: FakeElement | null;
};

export function createFakeDocument(): FakeDocument {
  const created: FakeElement[] = [];
  const body = createFakeElement("body");
  const documentElement = createFakeElement("html");
  documentElement.appendChild(body);

  const createElement = (tagName: string): FakeElement => {
    const element = createFakeElement(tagName);
    created.push(element);
    return element;
  };

  return guarded("document", {
    createElement,
    createElementNS: (_namespace: string, tagName: string) => createElement(tagName),
    createTextNode: (text: string) =>
      guarded("document.createTextNode(...)", { textContent: String(text) }),
    body,
    documentElement,
    created,
    activeElement: null as FakeElement | null,
  } as FakeDocument);
}

/**
 * `window` stand-in. `confirm` answers are test-controlled; `showSaveFilePicker`
 * (the export's save path, R13) is absent until a test installs its own picker.
 */
export type FakeWindow = {
  confirm: (message?: string) => boolean;
  readonly confirmCalls: string[];
  setConfirmAnswer: (value: boolean) => void;
  showSaveFilePicker: unknown;
};

export function createFakeWindow(): FakeWindow {
  const confirmCalls: string[] = [];
  let answer = false;
  return guarded("window", {
    confirm(message?: string): boolean {
      confirmCalls.push(message ?? "");
      return answer;
    },
    confirmCalls,
    setConfirmAnswer(value: boolean): void {
      answer = value;
    },
    showSaveFilePicker: undefined,
  } as FakeWindow);
}

/** `CSS` stand-in. `escape` is deliberately minimal and documented as such. */
export type FakeCSS = { escape: (value: string) => string };

export function createFakeCSS(): FakeCSS {
  return guarded("CSS", {
    // Minimal, deterministic escaping: a backslash before every character
    // outside [A-Za-z0-9_-]. Enough to build a selector; NOT the full CSS.escape
    // (no hex escapes for control characters), which is why it is documented
    // here instead of pretending to be the standard.
    escape(value: string): string {
      return String(value).replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character}`);
    },
  } as FakeCSS);
}

/** `IntersectionObserver` stand-in; entries are fired by a test, never by time. */
export class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];

  callback: (entries: unknown[], observer: FakeIntersectionObserver) => void;
  root: unknown;
  rootMargin: string;
  thresholds: number[];
  observed: unknown[] = [];
  disconnected = false;

  constructor(
    callback: (entries: unknown[], observer: FakeIntersectionObserver) => void,
    options?: { root?: unknown; rootMargin?: string; threshold?: number | number[] },
  ) {
    this.callback = callback;
    this.root = options?.root ?? null;
    this.rootMargin = options?.rootMargin ?? "0px";
    const threshold = options?.threshold;
    this.thresholds = Array.isArray(threshold) ? [...threshold] : [threshold ?? 0];
    FakeIntersectionObserver.instances.push(this);
  }

  observe(target: unknown): void {
    this.observed.push(target);
  }

  unobserve(target: unknown): void {
    const index = this.observed.indexOf(target);
    if (index >= 0) this.observed.splice(index, 1);
  }

  disconnect(): void {
    this.observed.length = 0;
    this.disconnected = true;
  }

  takeRecords(): unknown[] {
    return [];
  }

  /** Test-side trigger. Nothing here is scheduled. */
  emit(entries: unknown[]): void {
    this.callback(entries, this);
  }
}

/** Everything `installBrowserFakes` put on `globalThis`, plus its undo. */
export type BrowserFakes = {
  document: FakeDocument;
  window: FakeWindow;
  CSS: FakeCSS;
  IntersectionObserver: typeof FakeIntersectionObserver;
  restore: () => void;
};

/**
 * Install the browser stand-ins around the temp module, as `restore`-able set.
 *
 * Deliberately a separate step: a later stage can install them around a call
 * that needs a control, and take them away again, without reloading a module.
 */
export function installBrowserFakes(): BrowserFakes {
  const host = globalThis as unknown as Record<string, unknown>;
  const saved = new Map<string, { had: boolean; value: unknown }>();
  const put = (name: string, value: unknown): void => {
    saved.set(name, { had: Object.prototype.hasOwnProperty.call(host, name), value: host[name] });
    host[name] = value;
  };

  const document = createFakeDocument();
  const window = createFakeWindow();
  const CSS = createFakeCSS();
  put("document", document);
  put("window", window);
  put("CSS", CSS);
  put("IntersectionObserver", FakeIntersectionObserver);

  return {
    document,
    window,
    CSS,
    IntersectionObserver: FakeIntersectionObserver,
    restore: () => {
      for (const [name, entry] of saved) {
        if (entry.had) host[name] = entry.value;
        else delete host[name];
      }
      saved.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// The generated temp module: header (real modules + named stand-ins) and the
// bridge it exports for the tests.
// ---------------------------------------------------------------------------

/** The header the temp module opens with: real modules plus named stand-ins. */
function header(): string {
  return [
    `import { S } from ${JSON.stringify(moduleUrl("apps", "web", "src", "store.ts"))};`,
    `import { saveLang, strings } from ${JSON.stringify(moduleUrl("apps", "web", "src", "i18n.ts"))};`,
    `import { campaignFileOrder } from ${JSON.stringify(moduleUrl("apps", "web", "src", "caustic-z-assist.ts"))};`,
    `import {`,
    `  campaignPageInputToIndex,`,
    `  campaignTableFirstEmpty,`,
    `  campaignTableGroupIsProblematic,`,
    `  campaignTableGroupOpen,`,
    `  campaignTableZGroups,`,
    `  fileEntryFromPreflight,`,
    `  groupRowsForAggregation,`,
    `  imageTabPatchFromCausticFrame,`,
    `  suggestCampaignRowsFromPreflight,`,
    `} from ${JSON.stringify(moduleUrl("apps", "web", "src", "views", "caustic.ts"))};`,
    `import {`,
    `  BundleShapeError,`,
    `  PRESETS,`,
    `  adoptDerivedZMm,`,
    `  applyCampaignTransition,`,
    `  applyCausticCameraPreset,`,
    `  campaignContextBackgroundMethod,`,
    `  campaignIdentityC,`,
    `  campaignIdentityM,`,
    `  campaignIdentityR,`,
    `  causticDiscardImpact,`,
    `  causticDiscardNeedsConfirm,`,
    `  causticObserveBackground,`,
    `  causticSourceAdoptedCurrent,`,
    `  claimBusy,`,
    `  claimProgress,`,
    `  clearCampaignRecovery,`,
    `  commitCausticParam,`,
    `  compareCampaignIdentity,`,
    `  initialCausticTabState,`,
    `  invalidateCaustic,`,
    `  isCurrent,`,
    `  mutateProject,`,
    `  parseCausticRowParam,`,
    `  releaseBusy,`,
    `  resolveCausticZRefMm,`,
    `  restoreCampaignSnapshot,`,
    `  setCampaignRecovery,`,
    `  setCausticBackgroundMethod,`,
    `  setCausticRowsIncluded,`,
    `  startCampaignJob,`,
    `  toggleZGroupOpen,`,
    `  trainDraftDecision,`,
    `  uniqueBundlePath,`,
    `  validateBundleCampaignContext,`,
    `  validateBundleEnsemble,`,
    `  validateBundleFit,`,
    `  validateBundleGroup,`,
    `  validateBundleObservation,`,
    `  BUNDLE_FIT_ORDER_KEY,`,
    `  splitBundleFit,`,
    `} from ${JSON.stringify(moduleUrl("apps", "web", "src", "state.ts"))};`,
    `import { CausticAbortError, rejectPendingWithAbort, runCausticWorkerRequest } from ${JSON.stringify(
      moduleUrl("apps", "web", "src", "caustic-worker.ts"),
    )};`,
    `import { causticFrameRenderCache } from ${JSON.stringify(moduleUrl("apps", "web", "src", "caustic-frame-cache.ts"))};`,
    `import {`,
    `  BUILTIN_MATERIALS,`,
    `  BUNDLE_BLOB_FALLBACK_BYTES_DEFAULT,`,
    `  BundleError,`,
    `  ENSEMBLE_DRAWS,`,
    `  RECOVERY_CALCULATION_VERSION,`,
    `  TRAIN_BUNDLE_PATH,`,
    `  TRAIN_PROBE_ENTRY_Z_MM,`,
    `  applyOverride,`,
    `  bundleBytesAsArrayBuffer,`,
    `  canonicalJson,`,
    `  checkRecoveredBeamBinding,`,
    `  checkTrainAgainstFit,`,
    `  createMeasuredMomentBeam,`,
    `  createRecoveredMomentBeam,`,
    `  createTrainBundleEntry,`,
    `  effectivePlaneStatus,`,
    `  interpretCausticBundle,`,
    `  measurementTrainFingerprint,`,
    `  oneOverE2RadiusToBasisValueMm,`,
    `  parseProjectJson,`,
    `  prepareRecoveryContract,`,
    `  readCausticBundle as harnessRealReadCausticBundle,`,
    `  recoveryDigestOf,`,
    `  recoveryEvidenceDigestOf,`,
    `  renderRecoveryReason,`,
    `  renderRecoveryWarningMessage,`,
    `  runHeadlessJob,`,
    `  saveCausticBundle,`,
    `  selectActiveSourceEnsemble,`,
    `  serializeProject,`,
    `  validateMeasurementTrain,`,
    `  validateSourceRecovery,`,
    `  writeCausticBundle,`,
    `} from ${JSON.stringify(moduleUrl("packages", "api", "src", "index.ts"))};`,
    `import {`,
    `  INITIAL_RECOVERY_DECLARATION_DRAFT,`,
    `  RECOVERY_DECLARATION_ACTS,`,
    `  applyRecoveryDeclarationEdit,`,
    `  declarationsFromDraft,`,
    `  declarationsOfSection,`,
    `  parseMeasurementTrainForm,`,
    `} from ${JSON.stringify(moduleUrl("apps", "web", "src", "measurement-train-form.ts"))};`,
    `import type { CausticWorkerJob, CausticWorkerResponse } from ${JSON.stringify(
      moduleUrl("apps", "web", "src", "caustic-worker.ts"),
    )};`,
    `import type { LabAxisMapping } from ${JSON.stringify(moduleUrl("packages", "api", "src", "index.ts"))};`,
    `import type { CausticRadiometryStatement } from ${JSON.stringify(
      moduleUrl("apps", "web", "src", "caustic-worker.ts"),
    )};`,
    ``,
    `// The production rerender() rebuilds the whole DOM and lives outside every`,
    `// marked region. It is replaced by a recording stand-in whose failure can be`,
    `// triggered on purpose; it decides no state transition of its own. A one-shot`,
    `// hook (R16) lets a test run something while that render is on the stack,`,
    `// e.g. a timer that fires or a younger import that starts; failure and hook`,
    `// are taken before the hook runs, so a nested render neither fails nor hooks.`,
    `const rerenderLog: string[] = [];`,
    `let rerenderFailure: Error | null = null;`,
    `let rerenderHook: (() => void) | null = null;`,
    `function rerender(): void {`,
    `  rerenderLog.push("rerender");`,
    `  const failure = rerenderFailure;`,
    `  const hook = rerenderHook;`,
    `  rerenderFailure = null;`,
    `  rerenderHook = null;`,
    `  if (hook !== null) hook();`,
    `  if (failure !== null) throw failure;`,
    `}`,
    ``,
    `// The propagation plan (R04) is a debounce timer. These two names shadow the`,
    `// globals inside this module only: a plan is recorded with its delay and runs`,
    `// when a test says so - no clock, no sleeping, no polling.`,
    `const harnessTimers = new Map<number, () => void>();`,
    `const harnessTimerLog: number[] = [];`,
    `let harnessTimerId = 0;`,
    `function setTimeout(callback: () => void, delayMs?: number): number {`,
    `  harnessTimerId += 1;`,
    `  harnessTimers.set(harnessTimerId, callback);`,
    `  harnessTimerLog.push(delayMs ?? 0);`,
    `  return harnessTimerId;`,
    `}`,
    `function clearTimeout(id: number | null | undefined): void {`,
    `  if (id !== null && id !== undefined) harnessTimers.delete(id);`,
    `}`,
    ``,
    `// The prescription hash (dep-prescription-hash) awaits crypto.subtle.digest.`,
    `// This name shadows the global inside this module only: the real digest runs,`,
    `// and while a test holds it, its answer waits until the test releases it -`,
    `// or fails it with an error of the test's choosing (S3: the hash's error path).`,
    `const harnessDigestHeld: Array<(failure: Error | null) => void> = [];`,
    `let harnessDigestHold = false;`,
    `let harnessDigestRequests = 0;`,
    `const crypto = {`,
    `  subtle: {`,
    `    digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> {`,
    `      harnessDigestRequests += 1;`,
    `      const real = globalThis.crypto.subtle.digest(algorithm, data);`,
    `      if (!harnessDigestHold) return real;`,
    `      return new Promise((resolve, reject) => {`,
    `        harnessDigestHeld.push((failure) => {`,
    `          if (failure !== null) reject(failure);`,
    `          else real.then(resolve, reject);`,
    `        });`,
    `      });`,
    `    },`,
    `  },`,
    `};`,
    ``,
    `// The archive read of the bundle import (R14) and of the source import (R18).`,
    `// The real reader runs; while a test holds it, its answer waits until the test`,
    `// releases it. Unheld it is the package function itself.`,
    `const harnessBundleHeld: Array<() => void> = [];`,
    `let harnessBundleHold = false;`,
    `let harnessBundleReads = 0;`,
    `function readCausticBundle(bytes: Uint8Array): ReturnType<typeof harnessRealReadCausticBundle> {`,
    `  harnessBundleReads += 1;`,
    `  const real = harnessRealReadCausticBundle(bytes);`,
    `  if (!harnessBundleHold) return real;`,
    `  // Settled at once, so a held failure is never an unhandled rejection.`,
    `  const settled = real.then(`,
    `    (value) => ({ ok: true as const, value }),`,
    `    (error: unknown) => ({ ok: false as const, error }),`,
    `  );`,
    `  return new Promise((resolve, reject) => {`,
    `    harnessBundleHeld.push(() => {`,
    `      void settled.then((answer) => (answer.ok ? resolve(answer.value) : reject(answer.error)));`,
    `    });`,
    `  });`,
    `}`,
    ``,
    `// The image analyzer (R21's handoff target) lives outside every marked region.`,
    `// These stand-ins record what the handoff asks of the image tab and keep the`,
    `// image tab's own job generation the way the production loader and re-decoder`,
    `// (main.ts loadImageFile, reDecodeImage, applyDecodedImage) keep it: a job`,
    `// stamps imageJobGeneration synchronously when it starts, waits at least once,`,
    `// and only the still current job adopts its decode, which moves the generation`,
    `// once more; a failed decode adopts nothing (the loader leaves the tab`,
    `// unloaded, the re-decoder keeps the image). A held job waits until the test`,
    `// answers it. Analysis only records. They write nothing of the campaign.`,
    `// The size limit is the production value (main.ts IMAGE_MAX_FILE_BYTES).`,
    `const IMAGE_MAX_FILE_BYTES = 128 * 1024 * 1024;`,
    `const harnessImageLog: string[] = [];`,
    `const harnessImageHeld: Array<(ok: boolean) => void> = [];`,
    `let harnessImageHold = false;`,
    `function harnessImageAnswer(): Promise<boolean> {`,
    `  return harnessImageHold ? new Promise<boolean>((resolve) => harnessImageHeld.push(resolve)) : Promise.resolve(true);`,
    `}`,
    `async function loadImageFile(file: { name: string }): Promise<void> {`,
    `  harnessImageLog.push(\`load:\${file.name}\`);`,
    `  const generation = S.img.imageJobGeneration + 1;`,
    `  S.img = { ...S.img, causticHandoff: null, imageJobGeneration: generation, fileName: file.name, busy: true, loaded: false };`,
    `  const ok = await harnessImageAnswer();`,
    `  if (S.img.imageJobGeneration !== generation) return;`,
    `  S.img = ok`,
    `    ? { ...S.img, imageJobGeneration: generation + 1, busy: false, loaded: true }`,
    `    : { ...S.img, busy: false, loaded: false, errs: [\`decode of \${file.name} failed\`] };`,
    `}`,
    `async function reDecodeImage(): Promise<void> {`,
    `  harnessImageLog.push(\`redecode:\${S.img.page}\`);`,
    `  if (!S.img.loaded || S.img.busy) return;`,
    `  const generation = S.img.imageJobGeneration + 1;`,
    `  S.img = { ...S.img, imageJobGeneration: generation, busy: true };`,
    `  const ok = await harnessImageAnswer();`,
    `  if (S.img.imageJobGeneration !== generation) return;`,
    `  S.img = ok ? { ...S.img, imageJobGeneration: generation + 1, busy: false } : { ...S.img, busy: false, errs: ["re-decode failed"] };`,
    `}`,
    `function runImageAnalysis(): void {`,
    `  harnessImageLog.push("analysis");`,
    `}`,
    ``,
    `// The measurement-train controls (R09.3) tell a checkbox or text field from a`,
    `// select by its class. This name is that class inside this module only; a`,
    `// test builds a control through the bridge. It decides nothing.`,
    `class HTMLInputElement {`,
    `  dataset: Record<string, string> = {};`,
    `  value = "";`,
    `  checked = false;`,
    `}`,
    ``,
  ].join("\n");
}

/** The bridge the temp module exports for the tests, appended after the regions. */
function bridge(): string {
  return [
    `export const bridge = {`,
    `  runObservation: observeCausticCampaign,`,
    `  fitCausticCampaignFromUi,`,
    `  ingestCausticFiles,`,
    `  pickCausticFiles,`,
    `  causticFiles,`,
    `  rerenderLog,`,
    `  setRerenderFailure(error: Error | null) { rerenderFailure = error; },`,
    `  setRerenderHook(hook: (() => void) | null) { rerenderHook = hook; },`,
    `  postedSourceId: () => causticPostedSourceId,`,
    `  setPostedSourceId(id: string | null) { causticPostedSourceId = id; },`,
    `  pendingJobCount: () => pendingCausticJobs.size,`,
    `  viewerGeneration: () => causticViewerGeneration,`,
    `  thumbObserver: () => causticThumbObserver,`,
    `  setThumbObserver(observer: IntersectionObserver | null) { causticThumbObserver = observer; },`,
    `  runCausticJob,`,
    `  abortCausticWorker,`,
    `  abortCausticUi,`,
    `  showCausticError,`,
    `  startCausticProgress,`,
    `  updateCausticProgress,`,
    `  syncCausticPropagation,`,
    `  causticPropagationKey,`,
    `  importCausticBundleFile,`,
    `  setProject,`,
    `  runTrainDiagnosis,`,
    `  setTrainReviewConfirmed,`,
    `  setCausticSetupMode,`,
    `  trainRecoveryCurrent,`,
    `  applyImport,`,
    `  applyCausticHandoff,`,
    `  adoptRecoveredSourceFromCard,`,
    `  adoptMeasuredSourceFromCard,`,
    `  actions: markedActions,`,
    `  commitCausticTextParam,`,
    `  applySelectedOverride,`,
    `  applyField: markedApplyField,`,
    `  trainControl(act: string, value: string, options: { field?: string; checked?: boolean } = {}) {`,
    `    const control = new HTMLInputElement();`,
    `    control.dataset = options.field === undefined ? { act } : { act, field: options.field };`,
    `    control.value = value;`,
    `    control.checked = options.checked ?? true;`,
    `    handleTrainControlChange(control as never);`,
    `  },`,
    `  exportCausticBundle,`,
    `  importTrainOpticFile,`,
    `  pickTrainOpticFile,`,
    `  loadRecoverySourceFile,`,
    `  applyRecoverySourceInterpretation,`,
    `  pickRecoverySourceFile,`,
    `  openCausticFrameInAnalyzer,`,
    `  bundleRead: {`,
    `    hold() { harnessBundleHold = true; },`,
    `    pending: () => harnessBundleHeld.length,`,
    `    requests: () => harnessBundleReads,`,
    `    release() {`,
    `      harnessBundleHold = false;`,
    `      for (const answer of harnessBundleHeld.splice(0, harnessBundleHeld.length)) answer();`,
    `    },`,
    `  },`,
    `  image: {`,
    `    hold() { harnessImageHold = true; },`,
    `    pending: () => harnessImageHeld.length,`,
    `    log: harnessImageLog,`,
    `    release() {`,
    `      harnessImageHold = false;`,
    `      for (const answer of harnessImageHeld.splice(0, harnessImageHeld.length)) answer(true);`,
    `    },`,
    `    /** Answers the held image job at \`index\` (start order) alone; the others stay held. */`,
    `    answer(index: number, ok: boolean) {`,
    `      const [answer] = harnessImageHeld.splice(index, 1);`,
    `      if (answer === undefined) throw new Error(\`no held image job at \${index}\`);`,
    `      answer(ok);`,
    `    },`,
    `    /** A drop or a file pick in the analyzer: the production entries call exactly loadImageFile(file). */`,
    `    drop: (file: { name: string }) => loadImageFile(file),`,
    `  },`,
    `  hash: {`,
    `    hold() { harnessDigestHold = true; },`,
    `    pending: () => harnessDigestHeld.length,`,
    `    requests: () => harnessDigestRequests,`,
    `    release() {`,
    `      harnessDigestHold = false;`,
    `      for (const answer of harnessDigestHeld.splice(0, harnessDigestHeld.length)) answer(null);`,
    `    },`,
    `    fail(error: Error) {`,
    `      harnessDigestHold = false;`,
    `      for (const answer of harnessDigestHeld.splice(0, harnessDigestHeld.length)) answer(error);`,
    `    },`,
    `  },`,
    `  // The pre-R06 module variable; undefined once the recovery lives in the state.`,
    `  moduleTrainRecovery: () => (typeof lastTrainRecovery === "undefined" ? undefined : lastTrainRecovery),`,
    `  propagation: () => ({`,
    `    token: causticPropagationToken,`,
    `    key: lastCausticPropagationKey,`,
    `    busyOwner: causticPropagationBusyOwner,`,
    `    planned: causticPropagationTimer !== null,`,
    `  }),`,
    `  timers: {`,
    `    pending: () => harnessTimers.size,`,
    `    log: harnessTimerLog,`,
    `    runAll() {`,
    `      for (const [id, callback] of [...harnessTimers]) {`,
    `        harnessTimers.delete(id);`,
    `        callback();`,
    `      }`,
    `    },`,
    `  },`,
    `  // Stage 5a helpers of R01. A source from before R01 lacks them; typeof keeps`,
    `  // such a run loadable, so it fails on behaviour and not on a missing name.`,
    `  applyCausticTransition: typeof applyCausticTransition === "function" ? applyCausticTransition : undefined,`,
    `  startCausticJob: typeof startCausticJob === "function" ? startCausticJob : undefined,`,
    `  endCausticJob: typeof endCausticJob === "function" ? endCausticJob : undefined,`,
    `  /** Module variables back to their load-time values; generations keep counting. */`,
    `  resetModuleState() {`,
    `    causticWorker = undefined;`,
    `    pendingCausticJobs.clear();`,
    `    causticFiles.clear();`,
    `    causticPostedSourceId = null;`,
    `    causticThumbObserver = null;`,
    `    causticPropagationTimer = null;`,
    `    lastCausticPropagationKey = null;`,
    `    causticPropagationBusyOwner = null;`,
    `    // Stage 5a (R04) records; a source from before R04 has none of them.`,
    `    if (typeof causticPropagationPlan !== "undefined") causticPropagationPlan = null;`,
    `    if (typeof causticPropagationInFlight !== "undefined") causticPropagationInFlight = null;`,
    `    if (typeof causticEnvelopeAssignment !== "undefined") causticEnvelopeAssignment = null;`,
    `    // A source from before R06 keeps the back-calculation in a module variable.`,
    `    if (typeof lastTrainRecovery !== "undefined") lastTrainRecovery = null;`,
    `    causticDeclinedCommit = null;`,
    `    // Stage 5a (R13): the export whose save is out; a source from before R13 has none.`,
    `    if (typeof causticExportRunning !== "undefined") causticExportRunning = null;`,
    `    harnessDigestHold = false;`,
    `    harnessDigestHeld.length = 0;`,
    `    harnessDigestRequests = 0;`,
    `    harnessBundleHold = false;`,
    `    harnessBundleHeld.length = 0;`,
    `    harnessBundleReads = 0;`,
    `    harnessImageHold = false;`,
    `    harnessImageHeld.length = 0;`,
    `    harnessImageLog.length = 0;`,
    `    harnessTimers.clear();`,
    `    harnessTimerLog.length = 0;`,
    `    rerenderLog.length = 0;`,
    `    rerenderFailure = null;`,
    `    rerenderHook = null;`,
    `  },`,
    `};`,
    ``,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Types of the pieces the temp module offers.
// ---------------------------------------------------------------------------

/** Structural view of a message the shipping dispatcher posted. */
export type MarkedWorkerRequest = {
  op: string;
  requestId: number;
  fileName?: string;
  sourceFileId?: string;
  identity?: string;
  zMm?: number;
  render?: string;
  calibration?: { pixelPitchUmX: number; pixelPitchUmY: number };
  radiometry?: { cameraLutKnown: boolean; detectorLinearityConfirmed: boolean; flatFieldStatus: string };
};

/** Structural view of a runtime owner (state.ts `CampaignOwner`). */
export type MarkedOwner = { kind: "A" | "O" | "F" | "I" | "Q" | "T" | "P" | "export"; ticket: number };

/** Structural view of a campaign notice (state.ts `CampaignNotice`). */
export type MarkedNotice =
  | { kind: "refused"; job: string; running: string }
  | { kind: "discarded"; job: string; reason: string };

/** The bridge exported by the temp module. Types are structural; runtime is real. */
export type CampaignTransitionBridge = {
  runObservation: () => Promise<void>;
  /** The shipping fit job (R12). */
  fitCausticCampaignFromUi: () => Promise<void>;
  /** The shipping capture job (R10.1); a file is any object with `name`, `size`, `lastModified` and `arrayBuffer()`. */
  ingestCausticFiles: (files: unknown[]) => Promise<void>;
  /** The shipping file picker (R10.2): builds a file input whose `change` enters the capture job. */
  pickCausticFiles: () => Promise<void>;
  causticFiles: Map<string, unknown>;
  rerenderLog: string[];
  setRerenderFailure: (error: Error | null) => void;
  /** Runs once inside the next render, before its failure (if any) is thrown. */
  setRerenderHook: (hook: (() => void) | null) => void;
  postedSourceId: () => string | null;
  setPostedSourceId: (id: string | null) => void;
  pendingJobCount: () => number;
  viewerGeneration: () => number;
  thumbObserver: () => unknown;
  setThumbObserver: (observer: unknown) => void;
  runCausticJob: (job: unknown) => Promise<unknown>;
  abortCausticWorker: () => void;
  abortCausticUi: () => void;
  showCausticError: (message: string, owner?: MarkedOwner | null) => void;
  startCausticProgress: (phase: string, total: number, label: string, owner?: MarkedOwner | null) => void;
  updateCausticProgress: (done: number, label: string, owner?: MarkedOwner | null) => void;
  syncCausticPropagation: () => void;
  causticPropagationKey: () => string | null;
  /** The shipping bundle import (R14 -> R15 -> R16); the file is any object with `name` and `arrayBuffer()`. */
  importCausticBundleFile: (file: unknown) => Promise<void>;
  /** The shipping project mutation (R05.1), sync included; `change` names the kind (R05, default "beamline"). */
  setProject: (mutator: (project: ModeForgeProject) => void, change?: "beamline" | "source" | "own-adoption") => unknown;
  /** The shipping diagnosis of the measurement-train card (R07.2); synchronous. */
  runTrainDiagnosis: () => void;
  /** The shipping release checkbox handler (R07.2). */
  setTrainReviewConfirmed: (confirmed: boolean) => void;
  /** The shipping setup switch (R07.2): drops the recovery, and diagnoses in "train". */
  setCausticSetupMode: (mode: "direct" | "train") => void;
  /** Whether the held back-calculation still belongs to what is on screen (R07.1). */
  trainRecoveryCurrent: () => boolean;
  /** The shipping JSON project import (R05.2); reads `S.importDraft`. */
  applyImport: () => void;
  /** The shipping direct handoff (R08.1). */
  applyCausticHandoff: () => unknown;
  /** The card's "adopt back-calculated source" (R08.2). */
  adoptRecoveredSourceFromCard: () => void;
  /** The card's "use at the measurement plane" (R08.2). */
  adoptMeasuredSourceFromCard: () => void;
  /** The marked entries of the production `actions` object (act-tab-lang, R05.3 `preset`, R09.4). */
  actions: Record<string, (arg: string) => void>;
  /** The shipping commit of a caustic text field (R09.6), discard question included. */
  commitCausticTextParam: (key: string, raw: string) => boolean;
  /** The shipping override of the selected frame (R09.2). */
  applySelectedOverride: () => void;
  /** The marked `case`s of `applyField` (R09.5); `false` for any other key. */
  applyField: (key: string, raw: string) => boolean;
  /** One measurement-train control (R09.3) with its `data-act`, value, `data-field` and checked state. */
  trainControl: (act: string, value: string, options?: { field?: string; checked?: boolean }) => void;
  /** The shipping export (R13); it saves through `window.showSaveFilePicker`, which a test installs. */
  exportCausticBundle: () => Promise<void>;
  /** The shipping optic import (R17); the file is any object with `name`, `size` and `arrayBuffer()`. */
  importTrainOpticFile: (file: unknown) => Promise<void>;
  /** The shipping optic file picker (entry-train-optic): builds a file input whose `change` enters R17. */
  pickTrainOpticFile: () => void;
  /** The prescription hash's digest: held answers wait until `release` or `fail`; `requests` counts every call since the reset. */
  hash: { hold: () => void; pending: () => number; requests: () => number; release: () => void; fail: (error: Error) => void };
  /** The shipping source import (R18); the file is any object with `name` and `text()` (.json) or `arrayBuffer()`. */
  loadRecoverySourceFile: (file: unknown) => Promise<void>;
  /** The shipping source decision (R18) for an interpretation, under the Q owner it is handed. */
  applyRecoverySourceInterpretation: (interpreted: unknown, owner: MarkedOwner, options?: Record<string, boolean>) => void;
  /** The shipping source file picker (entry-source-file): builds a file input whose `change` enters R18. */
  pickRecoverySourceFile: () => void;
  /** The shipping image-analyzer handoff (R21). */
  openCausticFrameInAnalyzer: (id: string) => Promise<void>;
  /** The archive read (`readCausticBundle`): held answers wait until `release`; `requests` counts every read since the reset. */
  bundleRead: { hold: () => void; pending: () => number; requests: () => number; release: () => void };
  /**
   * The image-tab stand-ins R21 hands over to: a held load or re-decode waits for
   * `release` (all, successfully) or `answer` (one, successfully or failed);
   * `drop` is a load entered by a drop or a file pick; `log` records load,
   * re-decode and analysis.
   */
  image: {
    hold: () => void;
    pending: () => number;
    log: string[];
    release: () => void;
    answer: (index: number, ok: boolean) => void;
    drop: (file: { name: string }) => Promise<void>;
  };
  /** The pre-R06 module variable, or undefined when the source has none. */
  moduleTrainRecovery: () => unknown;
  propagation: () => { token: number; key: string | null; busyOwner: number | null; planned: boolean };
  timers: { pending: () => number; log: number[]; runAll: () => void };
  applyCausticTransition:
    | ((trigger: string, by?: { kind: string; value: number } | null) => {
        viewerReset: boolean;
        propagation: string;
        revoked: MarkedOwner[];
        notices: MarkedNotice[];
      })
    | undefined;
  startCausticJob: ((kind: string, progress?: unknown) => MarkedOwner | null) | undefined;
  endCausticJob: ((owner: MarkedOwner | null) => void) | undefined;
  resetModuleState: () => void;
};

// ---------------------------------------------------------------------------
// The fake worker: records what the shipping dispatcher sends and answers only
// when a test says so. No timers, no polling - the answers are test decisions.
// ---------------------------------------------------------------------------

/** Pending `worker.next()` attempts; woken when an instance is created. */
type WorkerWaiter = () => void;
const workerWaiters: WorkerWaiter[] = [];

function notifyWorkerWaiters(): void {
  if (workerWaiters.length === 0) return;
  for (const attempt of workerWaiters.splice(0, workerWaiters.length)) attempt();
}

/**
 * A worker that never answers on its own.
 *
 * Messages are recorded and handed to the test, and only a test decision
 * resolves the pending job. That is what makes "the answer arrives late" a
 * deterministic fact instead of a race: no timer, no polling, no sleeping.
 *
 * The URL is accepted as it comes and only recorded: the temp module lives
 * under `os.tmpdir()`, and the fake must not care whether the relative worker
 * path happens to resolve to an existing file.
 */
class FakeCausticWorker {
  static instances: FakeCausticWorker[] = [];

  url: unknown;
  options: unknown;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  posted: MarkedWorkerRequest[] = [];
  terminated = false;
  cursor = 0;
  waiters: Array<(message: MarkedWorkerRequest) => void> = [];
  listeners: Map<string, Array<(event: unknown) => void>> = new Map();

  constructor(url: unknown, options?: unknown) {
    this.url = url;
    this.options = options;
    FakeCausticWorker.instances.push(this);
    notifyWorkerWaiters();
  }

  postMessage(message: MarkedWorkerRequest): void {
    this.posted.push(message);
    const waiter = this.waiters.shift();
    if (waiter) waiter(message);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
    this.listeners.set(type, list);
  }

  /** DOM order: `addEventListener` listeners first, then the `on<type>` property. */
  emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
    const property = type === "message" ? this.onmessage : type === "error" ? this.onerror : null;
    if (property) property(event as never);
  }

  /** The next request, as a promise. Registered before the run, resolved by it. */
  next(): Promise<MarkedWorkerRequest> {
    const ready = this.posted[this.cursor];
    if (ready !== undefined) {
      this.cursor += 1;
      return Promise.resolve(ready);
    }
    return new Promise((resolve) => {
      this.waiters.push((message) => {
        this.cursor += 1;
        resolve(message);
      });
    });
  }

  deliver(requestId: number, result: unknown): void {
    assert.notEqual(
      this.onmessage === null && !this.listeners.has("message"),
      true,
      "the dispatcher installed no message handler",
    );
    this.emit("message", { data: { type: "done", requestId, result } });
  }

  /** The worker's own error answer for one request (its catch around a job). */
  fail(requestId: number, message: string): void {
    this.emit("message", { data: { type: "error", requestId, message } });
  }

  terminate(): void {
    this.terminated = true;
  }
}

/** How long `worker.next()` waits for the dispatcher before it gives up. */
const WORKER_WAIT_MS = 10_000;

// ---------------------------------------------------------------------------
// Loader.
// ---------------------------------------------------------------------------

export type CampaignTransitionHarness = {
  bridge: CampaignTransitionBridge;
  worker: {
    next: () => Promise<MarkedWorkerRequest>;
    deliver: (requestId: number, result: unknown) => void;
    /** The worker answers one request with its own error message (`type: "error"`). */
    fail: (requestId: number, message: string) => void;
    /** The worker itself fails (`onerror`), as a crashed worker does. */
    crash: () => void;
    requestCount: () => number;
    instanceCount: () => number;
    terminated: () => boolean;
  };
  /** The browser stand-ins installed around the temp module. */
  browser: BrowserFakes;
  /**
   * A fresh start for the next test: `S` from the production initialisation,
   * module variables and the frame cache emptied, and only workers created from
   * now on count for `worker.*`. Generations (V, P, request ids) keep counting.
   */
  reset: () => void;
  /** Puts the global `Worker` (and the browser stand-ins) back as found. */
  restore: () => void;
};

/**
 * Load the marked regions from the file that ships.
 *
 * The temp module is written under `os.tmpdir()`, imported once and removed
 * again; the import cache keeps it alive for the rest of the test file. The
 * `Worker` fake is installed BEFORE the import, because the lifted region
 * resolves the bare global name when it calls it, not when it is defined.
 */
export async function loadCampaignTransitionHarness(): Promise<CampaignTransitionHarness> {
  const source = readMainSource();
  const regions = CAMPAIGN_TRANSITION_REGIONS.map((entry) =>
    typeof entry === "string" ? markedRegion(source, entry) : markedRegion(source, entry[1], entry[0]),
  ).join("\n\n");
  const actionRegions = CAMPAIGN_TRANSITION_ACTION_REGIONS.map((name) => markedRegion(source, name)).join("\n");
  const actions = `const markedActions: Record<string, (arg: string) => void> = {${actionRegions}};`;
  const fieldRegions = CAMPAIGN_TRANSITION_FIELD_REGIONS.map((name) => markedRegion(source, name)).join("\n");
  const fields = `function markedApplyField(key: string, raw: string): boolean {\n  switch (key) {${fieldRegions}\n    default:\n      return false;\n  }\n}`;
  const text = `${header()}${regions}\n\n${actions}\n\n${fields}\n\n${bridge()}`;

  const host = globalThis as { Worker?: unknown };
  const previousWorker = host.Worker;
  host.Worker = FakeCausticWorker as unknown;
  const browser = installBrowserFakes();

  const dir = mkdtempSync(join(tmpdir(), "modeforge-r00b-"));
  // Relative to the temp module, `./caustic-worker.ts` has to look like the
  // sibling the shipping tree uses; the fake accepts the URL either way.
  const sourceDir = join(dir, "apps", "web", "src");
  mkdirSync(sourceDir, { recursive: true });
  const file = join(sourceDir, "campaign-transition.mts");

  let instanceBase = FakeCausticWorker.instances.length;
  const instances = (): FakeCausticWorker[] => FakeCausticWorker.instances.slice(instanceBase);
  const latestInstance = (): FakeCausticWorker | undefined => {
    const seen = instances();
    return seen.length === 0 ? undefined : seen[seen.length - 1];
  };

  // The round is watched, not intercepted: it keeps its own promise. If it ends
  // before a worker appeared, that end is the diagnosis `next()` reports.
  let roundDone = false;
  let roundFailure: unknown = null;
  const onRoundSettled = (failure: unknown): void => {
    roundDone = true;
    roundFailure = failure;
    notifyWorkerWaiters();
  };

  const roundEnded = (): Error => {
    const reason =
      roundFailure !== null
        ? `the round failed with: ${roundFailure instanceof Error ? roundFailure.message : String(roundFailure)}`
        : `the round ended with errs: ${JSON.stringify(S.caustic.errs)}`;
    return new Error(`the shipping dispatcher never created a worker; ${reason}`);
  };

  const waitForWorker = (): Promise<FakeCausticWorker> => {
    const ready = latestInstance();
    if (ready !== undefined) return Promise.resolve(ready);
    if (roundDone) return Promise.reject(roundEnded());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`no worker appeared within ${WORKER_WAIT_MS} ms; errs: ${JSON.stringify(S.caustic.errs)}`));
      }, WORKER_WAIT_MS);
      timer.unref?.();
      const attempt = (): void => {
        const worker = latestInstance();
        if (worker !== undefined) {
          clearTimeout(timer);
          resolve(worker);
          return;
        }
        if (roundDone) {
          clearTimeout(timer);
          reject(roundEnded());
          return;
        }
        workerWaiters.push(attempt);
      };
      workerWaiters.push(attempt);
    });
  };

  const requireInstance = (): FakeCausticWorker => {
    const worker = latestInstance();
    assert.ok(worker, "the shipping dispatcher never created a worker");
    return worker;
  };

  try {
    writeFileSync(file, text, "utf8");
    const loaded = (await import(pathToFileURL(file).href)) as { bridge: CampaignTransitionBridge };
    const bridge = loaded.bridge;
    const runObservation = bridge.runObservation;
    bridge.runObservation = () => {
      const pending = runObservation();
      pending.then(
        () => onRoundSettled(null),
        (error: unknown) => onRoundSettled(error),
      );
      return pending;
    };

    return {
      bridge,
      worker: {
        // Waits for the instance: the dispatcher only builds its worker after
        // the frame bytes have been read, i.e. after the round's first await.
        next: async () => (await waitForWorker()).next(),
        deliver: (requestId, result) => {
          requireInstance().deliver(requestId, result);
        },
        fail: (requestId, message) => {
          requireInstance().fail(requestId, message);
        },
        crash: () => {
          requireInstance().emit("error", { type: "error" });
        },
        requestCount: () => instances().reduce((total, worker) => total + worker.posted.length, 0),
        instanceCount: () => instances().length,
        terminated: () => requireInstance().terminated,
      },
      browser,
      reset: () => {
        bridge.resetModuleState();
        browser.window.showSaveFilePicker = undefined;
        causticFrameRenderCache.clear();
        const fresh = initialState();
        S.caustic = fresh.caustic;
        S.project = fresh.project;
        instanceBase = FakeCausticWorker.instances.length;
        roundDone = false;
        roundFailure = null;
      },
      restore: () => {
        if (previousWorker === undefined) delete host.Worker;
        else host.Worker = previousWorker;
        browser.restore();
      },
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
