/**
 * Token counts for the Context tab, from the model server's own tokenizer.
 *
 * `/tokenize` gives the exact count of one text and does not take a generation slot. Each text is counted ONCE (cached by
 * its content), so after a reply only the new messages cost a call. When the model is not loaded, or the server does not
 * answer, the text is estimated (3.5 characters per token) and the count says `exact: false`: the page shows it as "about"
 * and never caches it, so the exact count is asked for as soon as the model is there.
 *
 * The tool list is counted as the difference between `/apply-template` with and without `tools` (the chat template turns
 * the list into prompt text, which is not in our messages). A template that does not render tools gives no difference:
 * then the count is "about".
 */
import { API_TOKENIZE } from '#lib/constants/index.ts';
import { contextStatsStore } from '#lib/stores/chat/context-stats.svelte.ts';
import { serverStore } from '#lib/stores/llama-server.svelte.ts';
import { getJsonHeaders } from '#lib/utils/index.ts';
import { tokenScale } from '#lib/utils/token-scale.ts';

export interface TokenCount {
	exact: boolean;
	tokens: number;
}

export interface CounterDeps {
	/** The request body for a template render ({messages, tools?}) -> the prompt text, or null when the server cannot. */
	applyTemplate: (body: { messages: object[]; tools?: object[] }) => Promise<string | null>;
	/** False while the model is not loaded: nothing is asked of the server then. */
	available: () => boolean;
	estimate: (text: string) => number;
	/** Which model counts: another model has another tokenizer, so its counts are kept apart (the model's id; '' when there is one). */
	scope?: () => string;
	/** The cache size limit (texts). */
	maxEntries?: number;
	/** The exact token count of a text, or null when the server did not answer. */
	tokenize: (text: string) => Promise<number | null>;
}

const DEFAULT_MAX_ENTRIES = 5000;
const PARALLEL = 4;
/** The guess when nothing can be measured: a small wrapper and a few tokens per message. */
const FORMAT_GUESS_BASE = 8;
const FORMAT_GUESS_PER_MESSAGE = 4;
const PROBE_MESSAGES = [{ content: 'hi', role: 'user' }];

/** A cheap 2 x 32-bit hash plus the length: the cache key of a text, so a long text is not held twice. */
function keyOf(text: string): string {
	let a = 0x811c9dc5;
	let b = 0x1b873593;

	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);

		a = Math.imul(a ^ c, 0x01000193);
		b = Math.imul(b + c, 0x85ebca6b) ^ (b >>> 13);
	}

	return `${text.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}

export class TokenCounter {
	private cache = new Map<string, number>();
	private maxEntries: number;
	private tools = new Map<string, number>();

	clear(): void {
		this.cache.clear();
		this.tools.clear();
	}

	constructor(private deps: CounterDeps) {
		this.maxEntries = deps.maxEntries ?? DEFAULT_MAX_ENTRIES;
	}

	/** One text. Exact when the server counted it; else the estimate, marked rough. */
	async count(text: string): Promise<TokenCount> {
		return (await this.countMany([text]))[0];
	}

	/** Many texts, in order. Each distinct text is asked once; after the server fails once, the rest of the batch is estimated. */
	async countMany(texts: string[]): Promise<TokenCount[]> {
		const result: TokenCount[] = new Array<TokenCount>(texts.length);
		const wanted = new Map<string, { indexes: number[]; text: string }>();

		texts.forEach((text, index) => {
			if (text === '') {
				result[index] = { exact: true, tokens: 0 };

				return;
			}

			const key = this.key(text);
			const known = this.cache.get(key);

			if (known !== undefined) {
				result[index] = { exact: true, tokens: known };

				return;
			}

			const entry = wanted.get(key);

			if (entry) entry.indexes.push(index);
			else wanted.set(key, { indexes: [index], text });
		});

		const queue = [...wanted.entries()];

		let failed = !this.deps.available();

		const worker = async () => {
			for (let next = queue.shift(); next; next = queue.shift()) {
				const [key, { indexes, text }] = next;
				const tokens = failed ? null : await this.deps.tokenize(text);

				if (tokens === null) failed = true;
				else this.remember(key, tokens);

				for (const index of indexes) {
					result[index] = tokens === null ? { exact: false, tokens: this.deps.estimate(text) } : { exact: true, tokens };
				}
			}
		};

		await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));

		return result;
	}

	/** What the tool list adds to the prompt. Exact when the template renders it; "about" when it cannot be measured. */
	async countTools(tools: object[]): Promise<TokenCount> {
		if (tools.length === 0) return { exact: true, tokens: 0 };

		const json = JSON.stringify(tools);
		const key = this.key(json);
		const known = this.tools.get(key);

		if (known !== undefined) return { exact: true, tokens: known };

		const rough = { exact: false, tokens: this.deps.estimate(json) };

		if (!this.deps.available()) return rough;

		const [bare, withTools] = await Promise.all([
			this.deps.applyTemplate({ messages: PROBE_MESSAGES }),
			this.deps.applyTemplate({ messages: PROBE_MESSAGES, tools })
		]);

		if (bare === null || withTools === null) return rough;

		const [a, b] = await this.countMany([bare, withTools]);
		const difference = b.tokens - a.tokens;

		// the template did not render the tools (it ignores them, or the tokenizer failed): there is nothing to subtract
		if (!a.exact || !b.exact || difference <= 0) return rough;

		this.tools.set(key, difference);

		return { exact: true, tokens: difference };
	}

	/**
	 * The template's own tokens around the parts (role markers, separators): the size of the whole NEXT request, rendered by
	 * `/apply-template`, minus the parts already counted. It is exact when the server rendered and counted the whole request and
	 * every part was exact; otherwise "about": measured with a dummy message (a fixed wrapper plus a little per extra message),
	 * or a small guess when the model is not loaded. Never taken from the last reply, so thinking tokens and pins added since
	 * do not skew it.
	 */
	async formatting(request: { messages: Array<{ content: string; role: string }>; partsExact: boolean; partsTokens: number; tools: object[] }): Promise<TokenCount> {
		const { messages, partsExact, partsTokens, tools } = request;
		const guess = { exact: false, tokens: FORMAT_GUESS_BASE + FORMAT_GUESS_PER_MESSAGE * messages.length };

		if (!this.deps.available() || messages.length === 0) return guess;

		const whole = await this.deps.applyTemplate({ messages, ...(tools.length > 0 ? { tools } : {}) });

		if (whole !== null) {
			const [counted] = await this.countMany([whole]);

			if (counted.exact) return { exact: partsExact, tokens: Math.max(0, counted.tokens - partsTokens) };
		}

		// the whole request could not be rendered (a template that refuses some message order): measure the wrapper with a dummy message
		const [one, two] = await Promise.all([
			this.deps.applyTemplate({ messages: [{ content: '.', role: 'user' }] }),
			this.deps.applyTemplate({ messages: [{ content: '.', role: 'user' }, { content: '.', role: 'assistant' }] })
		]);

		if (one === null || two === null) return guess;

		const [dot, a, b] = await this.countMany(['.', one, two]);

		if (!dot.exact || !a.exact || !b.exact) return guess;

		const wrapper = Math.max(0, a.tokens - dot.tokens);
		const perMessage = Math.max(0, b.tokens - a.tokens - dot.tokens);

		return { exact: false, tokens: wrapper + perMessage * Math.max(0, messages.length - 1) };
	}

	private key(text: string): string {
		return `${this.deps.scope?.() ?? ''}|${keyOf(text)}`;
	}

	private remember(key: string, tokens: number): void {
		this.cache.delete(key);
		this.cache.set(key, tokens);

		if (this.cache.size > this.maxEntries) this.cache.delete(this.cache.keys().next().value as string);
	}
}

function modelParam(): { model?: string } {
	const model = contextStatsStore.activeModelId;

	return serverStore.isRouterMode && model ? { model } : {};
}

async function post<T>(path: string, body: object): Promise<T | null> {
	try {
		const response = await fetch(path, { body: JSON.stringify({ ...body, ...modelParam() }), headers: getJsonHeaders(), method: 'POST' });

		return response.ok ? ((await response.json()) as T) : null;
	} catch {
		return null;
	}
}

/** The counter the page uses, wired to the model server. */
export const tokenCounter = new TokenCounter({
	applyTemplate: async (body) => {
		const answer = await post<{ prompt?: unknown }>(API_TOKENIZE.APPLY_TEMPLATE, body);

		return typeof answer?.prompt === 'string' ? answer.prompt : null;
	},
	available: () => contextStatsStore.isActiveModelLoaded,
	estimate: (text) => Math.ceil((text.length / 3.5) * tokenScale()),
	scope: () => contextStatsStore.activeModelId ?? '',
	tokenize: async (text) => {
		const answer = await post<{ tokens?: unknown }>(API_TOKENIZE.TOKENIZE, { add_special: false, content: text });

		return Array.isArray(answer?.tokens) ? answer.tokens.length : null;
	}
});
