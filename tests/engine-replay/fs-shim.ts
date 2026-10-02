// Synchronous XMLHttpRequest shim for node:fs readFileSync in the Vite browser environment.
// Used exclusively by recovery-evidence-fixture.ts when served through Vite /@fs/ URLs.

declare const XMLHttpRequest: {
  new (): {
    open(method: string, url: string, async: boolean): void;
    send(): void;
    status: number;
    responseText: string;
  };
};

export function readFileSync(path: string | URL, _encoding?: string): string {
  const request = new XMLHttpRequest();
  request.open("GET", String(path), false);
  request.send();
  if (request.status !== 200) {
    throw new Error(`fs shim: ${String(path)} answered ${request.status}`);
  }
  return request.responseText;
}
