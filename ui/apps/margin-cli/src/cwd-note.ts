// The first message of a new chat that has a working folder: "Set working directory to [file:///abs/path](display).", made as the app makes it
// (utils/path-display.ts formatCwdMessage, abbreviateWorkingDir). A copy of those few lines (the app's file reaches the UI's constants barrel); the parity
// test compares the whole new-chat request with the app's, so a change to the app's wording turns it red.
export const CWD_CHANGED_PREFIX = "Set working directory to ";

function lastSegment(path: string): string {
  const trimmed = path.replace(/\/+$/, "");

  return trimmed.slice(trimmed.lastIndexOf("/") + 1) || trimmed;
}

/** `~/...` under `home`, else the last folder name (when home is unknown or the path is outside it). */
export function abbreviateWorkingDir(path: string, home: string | null): string {
  if (path === "~" || path.startsWith("~/")) return path;

  if (!home) return lastSegment(path);

  if (path === home) return "~";

  return path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : lastSegment(path);
}

export function formatCwdMessage(cwd: string, home: string | null): string {
  return `${CWD_CHANGED_PREFIX}[file://${cwd}](${abbreviateWorkingDir(cwd, home)}).`;
}
