// The app's request builder, as margin-cli's RequestBuilder: the core's `normalizeRequest` and `finalizeRequest`, fed from what the CLI read from
// the store. What the app reads from its own stores (the default principles, the connector notes) comes in as the options below.
import {
  apiOptionsFromSettings,
  EXPLAIN_INSTRUCTIONS,
  finalizeRequest,
  normalizeRequest,
  ReasoningEffort,
  type ChatBodyOptions,
  type RequestNotes,
} from "@margin/agent-core";
import { toApiMessages, toHarnessMessages } from "./convert.js";
import type { ChatContext, FinalizeInput, NormalizeInput, RequestBuilder } from "./request-builder.js";

export interface RealBuilderOptions {
  /** the built-in default principles (`GET /api/defaults`) */
  principles: string;
  /** the reasoning effort the chat model runs with: `default` sends nothing (the app resolves it from the model and the chat's preference) */
  effort?: string;
  /** the effort levels the model's chat template honors itself */
  templateLevels?: readonly string[];
}

/** The notes of a chat (chat.service.ts requestNotes). margin-cli has no connectors, so their two lines are empty. */
function notesFor(context: ChatContext, principles: string): RequestNotes {
  return {
    explain: EXPLAIN_INSTRUCTIONS,
    fallback: principles,
    folder: context.notes.folderText,
    google: "",
    jobConnectors: "",
    learning: context.settings.learningMemory === false ? "" : context.notes.text,
    pinned: context.pinned,
  };
}

export function createRealBuilder(options: RealBuilderOptions): RequestBuilder {
  return {
    finalize(input: FinalizeInput) {
      // the app's getApiOptions: stream and timings first, the model in router mode, then the saved settings
      const body: ChatBodyOptions = {
        stream: true,
        timings_per_token: true,
        ...(input.model ? { model: input.model } : {}),
        ...apiOptionsFromSettings(input.settings, { effort: options.effort ?? ReasoningEffort.DEFAULT, templateLevels: options.templateLevels ?? [] }),
      };

      return finalizeRequest({ autoFraction: input.autoFraction, conversationId: input.conversationId, messages: toApiMessages(input.messages), options: body, settings: input.settings, tools: input.tools, windowTokens: input.windowTokens });
    },
    normalize(input: NormalizeInput) {
      const builtAt = input.pinsBuiltAt;

      return toHarnessMessages(
        normalizeRequest({
          branch: input.branch,
          notes: notesFor(input, options.principles),
          pinsBuiltAt: builtAt === undefined ? undefined : (conv) => (conv === input.conversationId ? builtAt : undefined),
        }),
      );
    },
  };
}
