// Draws the chat picker. Loaded by `command.ts` with a dynamic import, so only a real terminal run pays for ink and react. The picker runs on the terminal's
// ALTERNATE screen: chats can hold private text, so nothing it drew is left in the scrollback when it quits.
import { render, type RenderOptions } from "ink";
import type { ReactElement } from "react";
import { EXIT } from "../cli.js";
import type { CliDeps } from "../cli.js";
import { NARROW } from "../tui/layout.js";
import { flatText } from "./clean.js";
import { PickerController } from "./controller.js";
import { ChatsApp } from "./picker.js";
import type { ChatsReader } from "./reader.js";

/** the part of Ink's instance this uses (a test gives its own `draw` to see how the screen is started and always taken down) */
export interface Drawn {
  unmount(): void;
  waitUntilExit(): Promise<unknown>;
}

export type Draw = (tree: ReactElement, options: RenderOptions) => Drawn;

export async function runChatsScreen(reader: ChatsReader, deps: CliDeps, draw: Draw = render): Promise<number> {
  const { stdin, stdout, signal } = deps;

  if (stdin === undefined || stdout === undefined) {
    deps.err("margin chats needs a terminal (stdin and stdout); use --plain for JSON lines\n");

    return EXIT.usage;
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
  }

  return EXIT.ok;
}
