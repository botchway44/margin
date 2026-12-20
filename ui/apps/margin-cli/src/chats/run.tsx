// Draws the chat picker. Loaded by `command.ts` with a dynamic import, so only a real terminal run pays for ink and react. The picker runs on the terminal's
// ALTERNATE screen: chats can hold private text, so nothing it drew is left in the scrollback when it quits.
import { render, type Instance, type RenderOptions } from "ink";
import type { ReactElement } from "react";
import { EXIT } from "../cli.js";
import type { CliDeps } from "../cli.js";
import { NARROW } from "../tui/layout.js";
import { flatText } from "./clean.js";
import { PickerController } from "./controller.js";
import { ChatsApp } from "./picker.js";
import type { ChatsReader } from "./reader.js";

/** the part of Ink's instance this uses (a test gives its own `draw` to see how the screen is started and always taken down) */
export type Drawn = Pick<Instance, "unmount" | "waitUntilExit">;

export type Draw = (tree: ReactElement, options: RenderOptions) => Drawn;

/** how the picker ended: its exit code, and the id of the chat Enter chose (null when the person quit or there was an error) */
export interface Picked {
  exit: number;
  chosen: string | null;
}

export async function runChatsScreen(reader: ChatsReader, deps: CliDeps, draw: Draw = render): Promise<number> {
  return (await pickChat(reader, deps, draw)).exit;
}

/** Draws the picker and, when it ends, hands back the chat Enter chose. The screen is already taken down when this returns, so the caller may start a chat on the same terminal. */
export async function pickChat(reader: ChatsReader, deps: CliDeps, draw: Draw = render): Promise<Picked> {
  const { stdin, stdout, signal } = deps;

  if (stdin === undefined || stdout === undefined) {
    deps.err("margin chats needs a terminal (stdin and stdout); use --plain for JSON lines\n");

    return { chosen: null, exit: EXIT.usage };
  }

  const controller = new PickerController(reader, { previewOn: (stdout.columns ?? 80) >= NARROW, url: flatText(reader.url) });
  const instance: Drawn = draw(<ChatsApp controller={controller} />, { alternateScreen: true, exitOnCtrlC: false, stdin, stdout });
  const closed = (): void => controller.quit();

  stdin.once("end", closed);
  stdin.once("close", closed);
  signal?.addEventListener("abort", closed, { once: true });
  controller.start();

  try {
    await instance.waitUntilExit();
  } finally {
    controller.quit();
    instance.unmount();
    stdin.off("end", closed);
    stdin.off("close", closed);
    signal?.removeEventListener("abort", closed);
  }

  return { chosen: controller.getState().chosen, exit: EXIT.ok };
}
