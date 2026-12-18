// C-440 and C-441: a request is built ONCE. The notes (the default principles, me/ and the chat's own notes, pins, connector lines) are in the system
// message one time, whichever path the request took (the plain send, the agentic flow, the compaction frame), and the cache warm-up (pre-encode) carries
// the very prefix the real send carries: the same messages, the same tools, the same template fields.
import { inScenario, recordScenario } from './request-golden/record';
import { ME_NOTES, PRINCIPLES } from './request-golden/scenario-types';
import { SCENARIOS } from './request-golden/scenarios';
import { describe, expect, it } from 'vitest';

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

/** The fields that decide what the server renders and caches as the prompt: the messages, the tools and the template choices. */
function promptFields(body: Body): string {
	const { chat_template_kwargs, messages, model, reasoning_effort, reasoning_format, tools } = body;

	return JSON.stringify({
		chat_template_kwargs,
		messages,
		model,
		reasoning_effort,
		reasoning_format,
		tools
	});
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
