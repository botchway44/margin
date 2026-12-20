// Enter in `margin chats`: the chat the person chose is continued in the terminal, on the store the picker read. This is the SAME path `margin chat --conv <id>` runs:
//   no flag      the live store, through `runChatCommand`: it reads the token file, makes its OWN live-store pass and checks the chat is there. This file never makes,
//                receives or passes that pass (nor does any file of the picker); only chat-command.ts issues one (a test scans for it).
//   --store URL  that running stack (a live port is refused, as `chat --store` refuses it)
//   --data-dir   the kept stack the picker already holds (`command.ts` stops it after the chat ends); a second stack is never started on the folder
// The earlier messages are read with the picker's own read-only reader (GET only, no token).
import { Flags } from "../args.js";
import { EXIT } from "../cli.js";
import { runChatCommand } from "../chat-command.js";
import { HISTORY_MAX, type HistoryLine } from "../chat-history.js";
import { runChat } from "../chat.js";
import { chatOptions, type CliDeps } from "../cli.js";
import { LiveRefusal, refuseLiveUrl } from "../guard.js";
import { liveStoreUrl } from "../live-store.js";
import { StoreClient } from "../store-client.js";
import { CleanRow } from "./clean.js";
import { cleanText } from "../tui/clean-text.js";
import { toHistory } from "./history.js";
import { ChatsError, ChatsReader, chatIdRefusal } from "./reader.js";

/** which store the picker read */
export type Attach = { kind: "live" } | { kind: "store"; url: string } | { kind: "kept"; url: string };

/** the last messages of the chat, cleaned; a store that cannot give them is said so, and the chat goes on without */
async function earlier(url: string, id: string, deps: CliDeps): Promise<HistoryLine[]> {
  const row = CleanRow.of({ id, lastModified: 0, name: "", pinned: false, priv: false, workspace: "" });

  try {
    const page = await new ChatsReader(url, deps.fetchImpl ?? fetch).messages(row, { limit: HISTORY_MAX });

    return toHistory(page.lines.map((line) => ({ role: line.role, text: line.text })));
  } catch (error) {
    // any failure to read them (a refusal, a dropped connection, a broken body) is a warning: the chat itself does not depend on them
    deps.err(`margin: could not read the earlier messages of this chat (${error instanceof ChatsError ? error.message : "the store's answer could not be read"})\n`);

    return [];
  }
}

/** the flags of `chats` that mean the same on the chat it continues */
function chatFlags(id: string, from: Flags): Flags {
  const values = new Map<string, string | boolean>([["conv", id]]);
  const folder = from.string("folder");
  const model = from.string("model");

  if (folder !== undefined) values.set("folder", folder);
  if (model !== undefined) values.set("model", model);
  if (from.boolean("no-cwd")) values.set("no-cwd", true);

  return new Flags(values);
}

export async function continueChat(id: string, attach: Attach, from: Flags, deps: CliDeps): Promise<number> {
  if (chatIdRefusal(id) !== null) throw new Error("that chat has an id that cannot be opened from here");

  const stopped = (): boolean => deps.signal?.aborted === true;

  // a Ctrl-C during the hand-off ends here: the chat is never opened
  if (stopped()) return EXIT.ok;

  const flags = chatFlags(id, from);

  if (attach.kind === "live") {
    try {
      return await runChatCommand(flags, deps, () => earlier(liveStoreUrl(deps.env ?? {}), id, deps));
    } catch (error) {
      // the person is in the picker flow: name the flags `margin chats` takes
      if (error instanceof LiveRefusal && error.message.includes("--no-cwd")) throw new LiveRefusal(`${error.message} (with the picker: margin chats --folder DIR or margin chats --no-cwd)`);

      throw error;
    }
  }

  if (attach.kind === "store") refuseLiveUrl(attach.url, "--store");

  const store = new StoreClient(attach.url);

  await store.identify();

  // an id that is not here is not made: a chat deleted since the list was read would otherwise start a new one under its name
  if ((await store.conversation(id)) === null) throw new Error(`no chat ${cleanText(id)} in Margin`);

  const history = await earlier(attach.url, id, deps);

  if (stopped()) return EXIT.ok;

  return runChat({ ...chatOptions(deps, flags, attach.url), history });
}
