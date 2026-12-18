// A model that cannot see never gets the pictures. The request builder keeps the run's history as it is and strips per request; the app drops the
// pictures from the run's own history after the call (as it always did), so the run's size estimates count what was sent (C-436 S3).
import { type ApiChatMessageData,COMPACTION, estimateRequestTokens } from '@margin/agent-core';
import { ContentPartType, MessageRole } from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { modelsStore } from '#lib/stores/models/index.svelte.ts';
import { dropSentImages } from '#lib/utils/blind-history.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

const image = { image_url: { url: 'data:image/png;base64,AAAA' }, type: ContentPartType.IMAGE_URL };
const history = (): ApiChatMessageData[] => [
	{ content: 'Be brief.', role: MessageRole.SYSTEM },
	{ content: [{ text: 'what is this?', type: ContentPartType.TEXT }, image], role: MessageRole.USER },
	{ content: [{ text: 'a screenshot', type: ContentPartType.TEXT }, image], role: MessageRole.TOOL, tool_call_id: 't1' }
];

afterEach(() => vi.restoreAllMocks());

describe('the run history of a model that cannot see', () => {
	it('the estimate leaves out the 1300 tokens of each picture once the call has been made', () => {
		const messages = history();
		const before = estimateRequestTokens(messages);

		dropSentImages(messages);

		// two pictures in the history: 2 x 1300 tokens fewer, the words are the same
		expect(before - estimateRequestTokens(messages)).toBe(2 * COMPACTION.TOKENS_PER_IMAGE);
		expect(messages[1].content).toBe('what is this?');
		expect(messages[2].content).toBe('a screenshot');
	});

	it('a history with no pictures is left as it is', () => {
		const messages: ApiChatMessageData[] = [{ content: 'hi', role: MessageRole.USER }];
		const first = messages[0];

		dropSentImages(messages);
		expect(messages[0]).toBe(first);
		expect(messages[0].content).toBe('hi');
	});

	it('two calls with the same history send the same body, and each call says once that it skipped the picture', async () => {
		vi.spyOn(modelsStore.props, 'modelSupportsVision').mockReturnValue(false);
		vi.spyOn(modelsStore.props, 'getModelModalities').mockReturnValue({ audio: false, vision: false });

		const bodies: string[] = [];

		vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
			bodies.push(String(init?.body));

			return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
				headers: { 'content-type': 'application/json' },
				status: 200
			});
		});

		const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
		const messages = [history()[0], { content: [{ text: 'q', type: ContentPartType.TEXT }, image], role: MessageRole.USER }];

		await ChatService.sendMessage(messages, { model: 'blind', stream: false });
		await ChatService.sendMessage(messages, { model: 'blind', stream: false });

		const skips = info.mock.calls.filter((call) => String(call[0]).includes('Skipping image'));

		expect(bodies).toHaveLength(2);
		expect(bodies[0]).toBe(bodies[1]);
		expect(bodies[0]).not.toContain('image_url');
		expect(skips).toHaveLength(2);
		// the history itself was not changed by the builder: the app drops the pictures only after the call
		expect(Array.isArray(messages[1].content)).toBe(true);
	});
});
