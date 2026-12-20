// The "live store" of a test: the address http://127.0.0.1:8124 is answered IN PROCESS by a fake store on a random port. `fetch` is replaced, so a request to the live
// address is rewritten to the fake and no request ever leaves for a real live port (8123, 8124, 6026, 8888); a request to any other live port, or a live address
// that was not meant, throws. `attempts` lists every request the code tried on a live port, in order.
import { vi } from "vitest";
import type { Seen } from "./fake-store.js";
import { askStore, type AskStore } from "./ask-store.js";
import type { Answer } from "./fake-store.js";

export const LIVE = "http://127.0.0.1:8124";
const LIVE_PORTS = ["8123", "8124", "6026", "8888"];

export interface LiveFake {
  /** the fake store (its `seen` holds what was asked, with the live path) */
  fake: AskStore;
  /** every request made to a live port: url, headers' token flag */
  attempts: { url: string; port: string }[];
  /** the requests the fake store saw, by method and path */
  seen(): Seen[];
  restore(): void;
}

export async function installLiveFetch(chatFolder: string, overrides: Record<string, Answer | ((seen: Seen) => Answer)> = {}): Promise<LiveFake> {
  const fake = await askStore(chatFolder, { "GET /api/ui-token": { body: { error: "the live store gives no token here" }, status: 500 }, ...overrides });
  const real = globalThis.fetch;
  const attempts: { url: string; port: string }[] = [];

  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const text = input instanceof Request ? input.url : String(input);
    const url = new URL(text);

    if (LIVE_PORTS.includes(url.port)) {
      attempts.push({ port: url.port, url: text });

      if (url.origin === LIVE) return real(`${fake.store.url}${url.pathname}${url.search}`, init);

      throw new Error(`test: a request to the live port ${url.port} (${text}) must never be made`);
    }

    return real(input, init);
  });

  return { attempts, fake, restore: () => void vi.unstubAllGlobals(), seen: () => fake.store.seen };
}
