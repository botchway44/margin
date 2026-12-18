// Drives one scenario through the real request code (the page's modules, with only the store and the model replaced by fake-store.ts) and returns
// what the model was sent. The steps are the ones a send takes: the branch cut at the last compaction, `normalizeMessagesForApi`, `requestFor`, then
// either the plain `sendMessage` (no tools) or the agentic flow (tools), which calls `sendMessage` once per model call.
import { type FakeStoreSetup, installFakeStore, type RecordedCall } from './fake-store';
import { asObject, type Json, parseJson } from './json';
import type { Scenario } from './scenario-types';
import { baseSetup } from './scenario-types';
import { MessageRole, MessageType } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/api.js';
import type { AgenticToolPolicy } from '#lib/types/agentic.d.ts';
import type { DatabaseMessage } from '#lib/types/database.js';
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
	/** every body sent to POST /api/summarize: what the summary model is asked */
	summaries: Json[];
	/** every pre-encode request (n_predict 0), in order */
	preEncodes: RecordedRequest[];
	/** every word search the store was asked (its query pairs) */
	searches: string[][][];
	/** URLs the fake store was asked for and does not answer: must stay empty */
	unanswered: string[];
}

/**
 * The fence tokens are random in the app. Here every draw gives different bytes (a counter), so two tokens drawn in one chat differ, as they do
 * for real, and the same chat still renders the same bytes every run (the draws come in the same order).
 */
function stubRandom(): void {
	let draws = 0;

	vi.stubGlobal('crypto', {
		getRandomValues: (bytes: Uint8Array) => {
			draws++;

			for (let i = 0; i < bytes.length; i++) bytes[i] = (draws * 37 + i * 11) % 256;

			return bytes;
		},
		randomUUID: () => '00000000-0000-4000-8000-000000000000'
	});
}

function parsed(call: RecordedCall): RecordedRequest {
	const body = asObject(parseJson(call.body)) ?? {};

	return { body, headers: call.headers };
}

/** What a scenario's steps run against: the page's own modules (loaded fresh), the fake store, and the chat's branch and tool policy. */
export interface ScenarioRun {
	agenticStore: typeof import('#lib/stores/agentic/index.svelte.ts').agenticStore;
	branch: DatabaseMessage[];
	chatStore: typeof import('#lib/stores/chat/index.svelte.ts').chatStore;
	ChatService: typeof import('#lib/services/chat.service.ts').ChatService;
	policy: AgenticToolPolicy;
	sliceAtLastCompaction: typeof import('#lib/utils/compaction.ts').sliceAtLastCompaction;
	sliced: DatabaseMessage[];
	store: ReturnType<typeof installFakeStore>['store'];
}

/** Sets a scenario up (fake store, stores, the chat built) and runs `use` on it; everything is put back afterwards. */
export async function inScenario<T>(
	scenario: Scenario,
	use: (run: ScenarioRun) => Promise<T>
): Promise<T> {
	vi.resetModules();
	process.env.TZ = 'UTC'; // times in the text (a chat's updated time) read the same on every machine
	stubRandom();

	const setup: FakeStoreSetup = { ...baseSetup(), ...scenario.setup, answers: scenario.answers };
	const { restore, store } = installFakeStore(setup);

	// the size cap of a picture draws on a canvas, which a unit run does not have: the picture goes through as it is (the cap itself is the browser's)
	vi.doMock('#lib/utils/cap-img-size.ts', () => ({
		capImageDataURLSize: async (url: string) => url
	}));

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
		const { connectorsStore } = await import('#lib/stores/connectors.svelte.ts');
		const { modelsStore } = await import('#lib/stores/models/index.svelte.ts');

		vi.spyOn(console, 'log').mockImplementation(() => undefined);
		vi.spyOn(serverStore, 'contextSize', 'get').mockReturnValue(scenario.contextSize);

		if (scenario.modalities) {
			const { audio, vision } = scenario.modalities;

			vi.spyOn(modelsStore.props, 'getModelModalities').mockReturnValue({ audio, vision });
			vi.spyOn(modelsStore.props, 'modelSupportsVision').mockReturnValue(vision);
			vi.spyOn(modelsStore.props, 'modelSupportsAudio').mockReturnValue(audio);
		}

		if (scenario.reasoningChoice) {
			const { effort, templateLevels } = scenario.reasoningChoice;
			const { conversationsStore } = await import('#lib/stores/conversations/index.svelte.ts');

			vi.spyOn(conversationsStore.preferences, 'getReasoningEffort').mockReturnValue(effort);
			vi.spyOn(modelsStore.props, 'resolveReasoningEffort').mockReturnValue(effort);
			vi.spyOn(modelsStore.props, 'getReasoningEfforts').mockReturnValue(templateLevels);
		}

		Object.assign(settingsStore.config, scenario.config);
		await toolsStore.fetchServerTools();
		await toolsStore.refreshGoogleAccounts(); // as the page does at start: the Google tools are offered only with an account
		await connectorsStore.refresh();

		await ensureLearningMemory(scenario.conv);

		const branch = await scenario.build({ pinDelta: takePinDelta, setup });
		const sliced = sliceAtLastCompaction(branch);
		const disabledTools = toolsStore.allTools
			.filter((t) => !scenario.tools.includes(t.definition.function.name))
			.map((t) => t.key);
		const policy =
			scenario.tools.length > 0
				? { disabledToolCategories: [], disabledTools }
				: { disabledToolCategories: [], disabledTools: toolsStore.allTools.map((t) => t.key) };

		return await use({
			agenticStore,
			branch,
			chatStore,
			ChatService,
			policy,
			sliceAtLastCompaction,
			sliced,
			store
		});
	} finally {
		// work a send left running (the episode saved after a compaction, the notebook sync) finishes against THIS fake store, not the next scenario's or the real fetch
		await new Promise((resolve) => setTimeout(resolve, 50));
		restore();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	}
}

export async function recordScenario(scenario: Scenario): Promise<Recorded> {
	return inScenario(
		scenario,
		async ({
			agenticStore,
			branch,
			chatStore,
			ChatService,
			policy,
			sliceAtLastCompaction,
			sliced,
			store
		}) => {
			const normalized = await ChatService.normalizeMessagesForApi(sliced, scenario.options?.model);
			const request = await agenticStore.requestFor(normalized, policy, scenario.conv);
			const options = { ...chatStore.getApiOptions(), ...scenario.options };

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
					throw new Error(
						`the agentic flow did not run: ${errors.map((e) => e.message).join('; ')}`
					);
			}

			if (scenario.preEncode) {
				// what the app does after the reply with the setting on (stores/chat preEncodeBranch): the branch with the reply, built again, sent with n_predict 0
				const last = branch[branch.length - 1];
				const answer = scenario.answers[scenario.answers.length - 1];
				const reply: DatabaseMessage = {
					...last,
					children: [],
					content: 'say' in answer ? answer.say : '',
					id: `${last.id}-reply`,
					parent: last.id,
					role: MessageRole.ASSISTANT,
					timestamp: last.timestamp + 60_000,
					type: MessageType.TEXT
				};
				const again = await ChatService.normalizeMessagesForApi(
					sliceAtLastCompaction([...branch, reply]),
					scenario.options?.model
				);
				const next = await agenticStore.requestFor(again, policy, scenario.conv);

				// the options the way `preEncodeBranch` builds them: the page's own, and the model: never the scenario's own (continue, thinking), which the next turn does not carry
				const model = scenario.options?.model;

				await ChatService.preEncode(
					next.messages,
					{ ...chatStore.getApiOptions(), ...(model ? { model } : {}) },
					undefined,
					next.tools
				);
			}

			return {
				normalized,
				preEncodes: store.preEncodes.map(parsed),
				requestFor: request,
				requests: store.completions.map(parsed),
				searches: store.searches,
				summaries: store.summaries,
				unanswered: store.unanswered
			};
		}
	);
}
