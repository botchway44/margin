// Draws the interactive chat. Loaded by `chat.ts` with a dynamic import, so only a real terminal run pays for ink and react.
import { render } from "ink";
import type { ChatDeps } from "../chat.js";
import { EXIT } from "../cli.js";
import { ChatController } from "./controller.js";
import { App } from "./app.js";

export async function runTuiChat(chat: ChatDeps): Promise<number> {
  const { stdin, stdout, signal } = chat.deps;
  const deps = chat.deps;

  if (stdin === undefined || stdout === undefined) {
    chat.write(`${deps.program ?? "margin-cli"} chat needs a terminal (stdin and stdout); use \`ask\` in scripts\n`);

    return EXIT.usage;
  }

  const holder: { unmount: () => void } = { unmount: () => undefined };
  const controller = new ChatController(chat, { onQuit: () => holder.unmount() });
  const instance = render(<App controller={controller} />, { exitOnCtrlC: false, stdin, stdout });

  holder.unmount = () => instance.unmount();
  controller.watchInput(stdin);
  signal?.addEventListener("abort", () => controller.quit(), { once: true });

  await instance.waitUntilExit();
  await controller.idle();
  chat.write(`bye (${controller.turnCount} turn${controller.turnCount === 1 ? "" : "s"})\n`);

  return EXIT.ok;
}
