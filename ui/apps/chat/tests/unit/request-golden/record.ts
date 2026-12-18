// Drives one scenario through the real request code (the page's modules, with only the store and the model replaced by fake-store.ts) and returns
// what the model was sent. The steps are the ones a send takes: the branch cut at the last compaction, `normalizeMessagesForApi`, `requestFor`, then
// either the plain `sendMessage` (no tools) or the agentic flow (tools), which calls `sendMessage` once per model call.
import { type FakeStoreSetup, installFakeStore, type RecordedCall } from './fake-store';
import { baseSetup, type Scenario } from './scenarios';
import type { ApiChatMessageData } from '#lib/types/api.js';
import { vi } from 'vitest';

export interface RecordedRequest {
	/** the headers of the call to the model (the page's own: content type and the conversation id) */
	headers: Record<string, string>;
	/** the JSON body as the model server receives it */
	body: object;
}

export interface Recorded {
	/** `ChatService.normalizeMessagesForApi` of the branch cut at the last compaction */
	normalized: ApiChatMessageData[];
	/** what `agenticStore.requestFor` makes of it, with the tools the policy offers */
	requestFor: { messages: ApiChatMessageData[]; tools: object[] };
	/** every call to /v1/chat/completions, in order */
	requests: RecordedRequest[];
	/** URLs the fake store was asked for and does not answer: must stay empty */
	unanswered: string[];
}

/** The fence tokens are random in the app; here every random byte is 0x2a, so the same chat always renders the same bytes. */
function stubRandom(): void {
	vi.stubGlobal('crypto', {
		getRandomValues: (bytes: Uint8Array) => bytes.fill(0x2a),
		randomUUID: () => '00000000-0000-4000-8000-000000000000'
	});
}

function parsed(call: RecordedCall): RecordedRequest {
	const body: object = JSON.parse(call.body);

	return { body, headers: call.headers };
}

export async function recordScenario(scenario: Scenario): Promise<Recorded> {
	vi.resetModules();
	stubRandom();

	const setup: FakeStoreSetup = { ...baseSetup(), ...scenario.setup, answers: scenario.answers };
	const { restore, store } = installFakeStore(setup);

	try {
		const { sliceAtLastCompaction } = await import('#lib/utils/compaction.ts');
		const { ChatService } = await import('#lib/services/chat.service.ts');
		const { ensureLearningMemory } = await import('#lib/services/learning-memory.ts');
		const { takePinDelta } = await import('#lib/services/pins.service.ts');
		const { agenticStore } = await import('#lib/stores/agentic/index.svelte.ts');
		const { chatStore } = await import('#lib/stores/chat/index.svelte.ts');
		const { serverStore } = await import('#lib/stores/llama-server.svelte.ts');
		const { settingsStore } = await import('#lib/stores/settings/index.svelte.ts');
		const { toolsStore } = await import('#lib/stores/tools.svelte.ts');
		const { SearchChatsService } = await import('#lib/services/search-chats.service.ts');

		vi.spyOn(console, 'log').mockImplementation(() => undefined);
		vi.spyOn(serverStore, 'contextSize', 'get').mockReturnValue(scenario.contextSize);
		vi.spyOn(SearchChatsService, 'executeTool').mockResolvedValue({
			content: 'Found 1 chat: "Invoices" (c-old), 2 messages: the total was 1,240 cedis.',
			isError: false
		});
		Object.assign(settingsStore.config, scenario.config);
		await toolsStore.fetchServerTools();

		await ensureLearningMemory(scenario.conv);

		const branch = await scenario.build({ pinDelta: takePinDelta, setup });
		const sliced = sliceAtLastCompaction(branch);
		const normalized = await ChatService.normalizeMessagesForApi(sliced);
		const disabledTools = toolsStore.allTools
			.filter((t) => !scenario.tools.includes(t.definition.function.name))
			.map((t) => t.key);
		const policy =
			scenario.tools.length > 0
				? { disabledToolCategories: [], disabledTools }
				: { disabledToolCategories: [], disabledTools: toolsStore.allTools.map((t) => t.key) };
		const request = await agenticStore.requestFor(normalized, policy, scenario.conv);
		const options = chatStore.getApiOptions();

		if (scenario.tools.length === 0) {
			// a chat with no tools sends the classic request
			await ChatService.sendMessage(sliced, { ...options, waitKind: 'send' }, scenario.conv);
		} else {
			const errors: Error[] = [];
			const result = await agenticStore.runAgenticFlow({
				callbacks: { onError: (error) => errors.push(error) },
				conversationId: scenario.conv,
				messages: sliced,
				options,
				toolPolicy: policy
			});

			if (!result.handled || errors.length > 0)
				throw new Error(`the agentic flow did not run: ${errors.map((e) => e.message).join('; ')}`);
		}

		return {
			normalized,
			requestFor: request,
			requests: store.completions.map(parsed),
			unanswered: store.unanswered
		};
	} finally {
		restore();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	}
}
