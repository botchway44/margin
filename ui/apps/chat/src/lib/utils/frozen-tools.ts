/**
 * The tool list a chat sends, frozen per chat. llama-server renders the tools ahead of every message, so any change
 * to the list (a connector or MCP server arriving, a tool's text changing) makes it re-read the whole chat. A chat
 * therefore keeps the list it had at its first request. It takes a new one only when the person changes a tool
 * setting (the signature changes) or starts a new chat. Tools that arrive later are reported, never added.
 */
import type { OpenAIToolDefinition } from '#lib/types/index.ts';

interface Frozen {
	/** Text built from the same sources as the tools (connected accounts, connector list), kept as long as the list is. */
	notes?: string[];
	names: ReadonlySet<string>;
	signature: string;
	tools: OpenAIToolDefinition[];
}

export interface ResolvedTools {
	/** True when tools exist now that this chat's frozen list does not have. */
	newToolsReady: boolean;
	tools: OpenAIToolDefinition[];
}

/** A copy of the list ordered by name, so the same tools always render in the same order. */
export function sortByName(defs: readonly OpenAIToolDefinition[]): OpenAIToolDefinition[] {
	return [...defs].sort((a, b) => (a.function.name < b.function.name ? -1 : a.function.name > b.function.name ? 1 : 0));
}

export class FrozenToolLists {
	private readonly chats = new Map<string, Frozen>();

	forget(conversationId: string): void {
		this.chats.delete(conversationId);
	}

	/**
	 * The chat's connector-dependent text, kept with its frozen list: it names tools and accounts, so a change in
	 * it mid-chat would move the prompt just as a changed list does. `build` runs once per snapshot; with
	 * `keep` false (the sources are not loaded yet) its result is used but not kept.
	 */
	notes(conversationId: string, build: () => string[], keep = true): string[] {
		const frozen = this.chats.get(conversationId);

		if (!frozen) return build();

		if (frozen.notes) return frozen.notes;

		const built = build();

		if (keep) frozen.notes = built;

		return built;
	}

	/** The tool names the chat's frozen list offers, or null before its first request. */
	offeredNames(conversationId: string): ReadonlySet<string> | null {
		return this.chats.get(conversationId)?.names ?? null;
	}

	/** The chat's frozen list as it is, without freezing anything (the Context tab only looks), or null before its first request. */
	peek(conversationId: string): OpenAIToolDefinition[] | null {
		return this.chats.get(conversationId)?.tools ?? null;
	}

	/**
	 * The list this chat sends now. `live` is what the store would offer today (already ordered); `signature`
	 * summarizes the person's tool settings. An empty `live` is not frozen: the tools may still be loading.
	 */
	resolve(conversationId: string, signature: string, live: OpenAIToolDefinition[]): ResolvedTools {
		const frozen = this.chats.get(conversationId);

		if (frozen && frozen.signature === signature) {
			return { newToolsReady: live.some((d) => !frozen.names.has(d.function.name)), tools: frozen.tools };
		}

		if (live.length > 0) {
			this.chats.set(conversationId, { names: new Set(live.map((d) => d.function.name)), signature, tools: live });
		} else {
			this.chats.delete(conversationId);
		}

		return { newToolsReady: false, tools: live };
	}
}
