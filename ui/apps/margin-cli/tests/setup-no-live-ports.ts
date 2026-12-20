// Safety net for every test: a request to a live port (8123, 8124, 6026, 8888) throws instead of leaving the process. A test that wants the live ADDRESS answered
// installs its own in-process fake over this (helpers/live-fetch.ts). Nothing in the suite may ever reach the owner's running Margin.
const LIVE_PORTS = ["8123", "8124", "6026", "8888"];
const real = globalThis.fetch;

globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const port = new URL(input instanceof Request ? input.url : String(input)).port;

  if (LIVE_PORTS.includes(port)) throw new Error(`test: a request to the live port ${port} must never be made`);

  return real(input, init);
};
