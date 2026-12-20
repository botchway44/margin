// Where the owner's running Margin keeps its chat store, in one place: `margin chats` (read-only) and `margin chat` both start from it.

/** the chat store of the owner's running app */
export const LIVE_STORE = "http://127.0.0.1:8124";

/** `MARGIN_STORE_URL` (when set and not empty) names the live store's address, else the app's own. The address is judged (loopback only) by the caller. */
export function liveStoreUrl(env: Record<string, string | undefined>): string {
  const named = env["MARGIN_STORE_URL"];

  return named !== undefined && named !== "" ? named : LIVE_STORE;
}
