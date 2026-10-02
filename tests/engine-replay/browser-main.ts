// Browser main entry point for the cross-engine replay gate under Vite.
import { buildRecordsJson, checkForeignRecords, measureArchiveCheckTimings } from "./exchange.ts";

export type EngineReplayGlobal = {
  userAgent: string;
  build: () => string;
  check: (json: string) => ReturnType<typeof checkForeignRecords>;
  measureArchiveCheckTimings: (runs: number) => ReturnType<typeof measureArchiveCheckTimings>;
};

declare global {
  interface Window {
    __engineReplay?: EngineReplayGlobal;
  }
}

const g = globalThis as unknown as {
  __engineReplay?: EngineReplayGlobal;
  navigator?: { userAgent: string };
  document?: { body?: { dataset: Record<string, string> } };
};

g.__engineReplay = {
  userAgent: g.navigator?.userAgent ?? "unknown",
  build: buildRecordsJson,
  check: checkForeignRecords,
  measureArchiveCheckTimings,
};

if (g.document?.body) {
  g.document.body.dataset.engineReplay = "ready";
}
