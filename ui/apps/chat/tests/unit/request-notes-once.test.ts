// C-440 and C-441: a request is built ONCE. The notes (the default principles, me/ and the chat's own notes, pins, connector lines) are in the system
// message one time, whichever path the request took (the plain send, the agentic flow, the compaction frame), and the cache warm-up (pre-encode) carries
// the very prefix the real send carries: the same messages, the same tools, the same template fields.
import { inScenario, recordScenario } from './request-golden/record';
import { ME_NOTES, PRINCIPLES } from './request-golden/scenario-types';
import { SCENARIOS } from './request-golden/scenarios';
import { describe, expect, it, vi } from 'vitest';

interface Body {
	chat_template_kwargs?: object;
	messages?: { content?: string | { text?: string }[]; role?: string }[];
	model?: string;
	reasoning_effort?: string;
	reasoning_format?: string;
	tools?: object[];
}

function occurrences(text: string, needle: string): number {
	return text.split(needle).length - 1;
}

/** The text of every system message of a recorded body. */
function systemTexts(body: Body): string[] {
	return (body.messages ?? [])
		.filter((m) => m.role === 'system')
		.map((m) =>
			typeof m.content === 'string'
				? m.content
				: (m.content ?? []).map((p) => p.text ?? '').join('')
		);
}

/**
 * The fields that decide what the server renders and caches as the prompt: the messages, the tools and the template choices. The fence tokens
 * around attached files are drawn at random each time a chat's messages are converted (so two builds never agree on them, in the app as here):
 * they are masked, which is what this compares, not the tokens.
 */
function promptFields(body: Body): string {
	const { chat_template_kwargs, messages, model, reasoning_effort, reasoning_format, tools } = body;

	return JSON.stringify({
		chat_template_kwargs,
		messages,
		model,
		reasoning_effort,
		reasoning_format,
		tools
	}).replace(/[0-9a-f]{24}/g, 'TOKEN');
}

describe('the notes go into the request once (C-440)', () => {
	for (const scenario of SCENARIOS) {
		it(`${scenario.name}: every request holds the principles and me/ notes at most once`, async () => {
			const recorded = await recordScenario(scenario);
			const all = [...recorded.requests, ...recorded.preEncodes];

			expect(all.length).toBeGreaterThan(0);

			for (const request of all) {
				const system = systemTexts(request.body).join('\n');

				expect(occurrences(system, PRINCIPLES), 'default principles').toBeLessThanOrEqual(1);
				expect(occurrences(system, ME_NOTES), 'me/ notes').toBeLessThanOrEqual(1);
			}
		});
	}

	it('a chat with tools and me/ notes carries the notes exactly once (not zero)', async () => {
		const scenario = SCENARIOS.find((s) => s.name === 'tool-round');

		if (!scenario) throw new Error('tool-round scenario missing');

		const recorded = await recordScenario(scenario);

		for (const request of recorded.requests)
			expect(occurrences(systemTexts(request.body).join('\n'), ME_NOTES)).toBe(1);
	});
});

describe('the pre-encode prefix is the real send prefix (C-441)', () => {
	for (const name of [
		'attachments-text-only-model',
		'reasoning-left-out',
		'new-chat-default-principles'
	]) {
		it(`${name}: same messages, tools and template fields as the send`, async () => {
			const scenario = SCENARIOS.find((s) => s.name === name);

			if (!scenario) throw new Error(`${name} scenario missing`);

			await inScenario(scenario, async ({ ChatService, chatStore, sliced, store }) => {
				const options = { ...chatStore.getApiOptions(), ...scenario.options };
				const prepared = await ChatService.normalizeMessagesForApi(sliced, scenario.options?.model);

				await ChatService.sendMessage(prepared, { ...options, requestReady: true }, scenario.conv);
				await ChatService.preEncode(prepared, options);

				const [sent] = store.completions;
				const [warmed] = store.preEncodes;

				expect(sent && warmed).toBeTruthy();
				expect(promptFields(JSON.parse(warmed.body))).toBe(promptFields(JSON.parse(sent.body)));
				expect(JSON.parse(warmed.body).n_predict).toBe(0);
			});
		});
	}
});

describe('a request built once is still repaired before each send (C-440)', () => {
	it('drops a call with cut-off arguments and its result, gives empty arguments {}, and joins trailing assistants', async () => {
		const scenario = SCENARIOS.find((s) => s.name === 'tool-round');

		if (!scenario) throw new Error('tool-round scenario missing');

		await inScenario(scenario, async ({ ChatService, sliced, store }) => {
			const prepared = await ChatService.normalizeMessagesForApi(sliced, scenario.options?.model);
			const calls = [
				{
					function: { arguments: '{"path": "a.t', name: 'read_file' },
					id: 'cut',
					type: 'function'
				},
				{ function: { arguments: '', name: 'read_file' }, id: 'empty', type: 'function' }
			];
			// what the harness adds: the model's calls as they came, then their results, then two plain assistant lines
			const grown: typeof prepared = [
				...prepared,
				{ content: '', role: 'assistant', tool_calls: calls },
				{ content: 'x', role: 'tool', tool_call_id: 'cut' },
				{ content: 'y', role: 'tool', tool_call_id: 'empty' },
				{ content: 'one', role: 'assistant' },
				{ content: 'two', role: 'assistant' }
			];

			await ChatService.sendMessage(grown, { stream: true, requestReady: true }, scenario.conv);

			const body: Body = JSON.parse(store.completions[0].body);
			const messages = body.messages ?? [];
			const sentCalls = messages.flatMap(
				(m) =>
					(m as { tool_calls?: { function: { arguments: string }; id: string }[] }).tool_calls ?? []
			);

			expect(sentCalls.map((c) => [c.id, c.function.arguments])).toEqual([['empty', '{}']]);
			expect(messages.filter((m) => m.role === 'tool')).toHaveLength(1);
			expect(messages.at(-1)).toMatchObject({ content: 'one\n\ntwo', role: 'assistant' });
			expect(occurrences(systemTexts(body).join('\n'), ME_NOTES)).toBe(1);
		});
	});
});

describe('the compaction written by the chat model carries the notes once (C-440)', () => {
	it('with the summary model off, the frame has the principles and me/ notes exactly once', async () => {
		const base = SCENARIOS.find((s) => s.name === 'over-window-midrun');

		if (!base) throw new Error('over-window-midrun scenario missing');

		const scenario = { ...base, config: { ...base.config, compactionUseSummaryModel: false } };

		await inScenario(scenario, async ({ branch, chatStore, store }) => {
			const { DatabaseService } = await import('#lib/services/database.service.ts');
			const { conversationsStore } = await import('#lib/stores/conversations/index.svelte.ts');
			const node = { ...branch[branch.length - 1], id: 'compaction-node', type: 'compaction' };

			vi.spyOn(conversationsStore, 'activePath').mockResolvedValue(branch);
			vi.spyOn(DatabaseService, 'updateMessage').mockResolvedValue(undefined);

			await chatStore['summarizeIntoNode'](scenario.conv, node, branch, async () => undefined);

			// the episode the compaction saves goes on after it: let it finish against the fake store
			await new Promise((resolve) => setTimeout(resolve, 50));

			const [sent] = store.completions;

			expect(sent).toBeTruthy();

			const system = systemTexts(JSON.parse(sent.body)).join('\n');

			expect(occurrences(system, PRINCIPLES)).toBe(1);
			expect(occurrences(system, ME_NOTES)).toBe(1);
		});
	});
});

describe('the warm-up the app really sends is the next send (C-441)', () => {
	// `preEncodeBranch` is what the store runs after a reply: this drives it itself, and compares its body with the body of the send that follows
	for (const name of ['attachments-text-only-model', 'reasoning-left-out']) {
		it(`${name}: preEncodeBranch's prompt fields are the agentic send's`, async () => {
			const scenario = SCENARIOS.find((s) => s.name === name);

			if (!scenario) throw new Error(`${name} scenario missing`);

			await inScenario(scenario, async ({ agenticStore, branch, chatStore, sliced, store }) => {
				const { conversationsStore } = await import('#lib/stores/conversations/index.svelte.ts');
				const model = scenario.options?.model;
				const options = { ...chatStore.getApiOptions(), ...(model ? { model } : {}) };
				const leaf = branch[branch.length - 1];

				vi.spyOn(conversationsStore, 'getConversationMessages').mockResolvedValue(branch);

				const run = await agenticStore.runAgenticFlow({
					callbacks: {},
					conversationId: scenario.conv,
					messages: sliced,
					options,
					toolPolicy: chatStore['toolPolicy']()
				});

				expect(run.handled).toBe(true);

				await chatStore['preEncodeBranch'](
					scenario.conv,
					leaf.id,
					model,
					new AbortController().signal
				);

				expect(store.completions).toHaveLength(1);
				expect(store.preEncodes).toHaveLength(1);

				const sent: Body = JSON.parse(store.completions[0].body);
				const warmed: Body = JSON.parse(store.preEncodes[0].body);

				expect((sent.tools ?? []).length).toBeGreaterThan(0);
				expect(promptFields(warmed)).toBe(promptFields(sent));
			});
		});
	}
});
