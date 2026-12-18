// More request scenarios (see scenarios.ts for the first seven): every request option the page can set, reasoning text kept on earlier turns, and
// attachments of every kind with a model that sees and hears, and with one that does not.
import { callsOf, chat } from './messages';
import { base, CONNECTORS, type Scenario, TOOL_NAMES } from './scenario-types';
import { AttachmentType, ReasoningEffort } from '#lib/enums/index.ts';
import type { DatabaseMessage, DatabaseMessageExtra } from '#lib/types/database.js';

const PIXEL = 'data:image/png;base64,iVBORw0KGgo=';

function thinkingChat(conv: string): DatabaseMessage[] {
	const c = chat(conv);

	c.root('');
	c.user('Is 91 prime?');
	c.assistant('No: 91 is 7 times 13.', {
		reasoningContent: 'Try small primes: 2 no, 3 no, 5 no, 7 yes: 7 times 13 is 91.'
	});
	c.user('And 97?');
	c.assistant('Yes, 97 is prime.', {
		reasoningContent: 'Check 2, 3, 5, 7: none divide 97, and 11 squared is above 97.'
	});
	c.user('Write one more example, and keep going from where you stopped:');
	c.assistant('A prime has exactly two divisors, for example 101 because');

	return c.list();
}

/** Every option the request body can carry, set at once, with reasoning text kept on the earlier assistant turns. */
function allOptions(): Scenario {
	const conv = 'c-options';

	return {
		answers: [{ say: ' it has no divisor between 2 and 10.' }],
		build: async () => thinkingChat(conv),
		config: {
			apiKey: 'sk-test-dummy-not-a-real-key',
			backend_sampling: true,
			dry_allowed_length: 2,
			dry_base: 1.75,
			dry_multiplier: 0.8,
			dry_penalty_last_n: 512,
			dynatemp_exponent: 1,
			dynatemp_range: 0.5,
			frequency_penalty: 0.3,
			max_tokens: 0,
			min_p: 0.05,
			presence_penalty: 0.2,
			repeat_last_n: 64,
			repeat_penalty: 1.1,
			samplers: 'top_k;top_p;min_p;temperature',
			temperature: 0.6,
			top_k: 20,
			top_p: 0.8,
			typ_p: 0.9,
			xtc_probability: 0.1,
			xtc_threshold: 0.2
		},
		contextSize: 32768,
		conv,
		name: 'all-request-options',
		options: {
			continueFinalMessage: true,
			// applied last: "temperature" and "top_p" override the samplers set above, and chat_template_kwargs replaces the whole object the thinking choice made
			custom:
				'{"mirostat":2,"mirostat_tau":5,"temperature":0.1,"top_p":0.5,"chat_template_kwargs":{"preserve_thinking":true}}',
			disableReasoningParsing: true,
			enableThinking: true,
			model: 'router-model',
			reasoningEffort: ReasoningEffort.HIGH,
			thinkingBudgetTokens: 2048
		},
		preEncode: true,
		setup: base(conv),
		title:
			'Every request option at once, with an API key (the bearer header) and custom JSON that collides with the samplers and the thinking choice (a router model, thinking on with an effort and a budget, continue the last message, reasoning parsing off, custom JSON, all samplers); reasoning text on the earlier turns is sent; no tools',
		tools: []
	};
}

/** The same chat with the choice to leave reasoning out of the context. */
function reasoningLeftOut(): Scenario {
	const conv = 'c-reason';

	return {
		answers: [{ say: 'Yes, 101 is prime.' }],
		build: async () => thinkingChat(conv).slice(0, -1),
		config: { excludeReasoningFromContext: true },
		contextSize: 32768,
		conv,
		name: 'reasoning-left-out',
		options: { enableThinking: false },
		preEncode: true,
		setup: base(conv),
		title:
			'The same chat with "leave reasoning out of the context" on and thinking off: the earlier turns carry no reasoning_content; no tools',
		tools: []
	};
}

function attachmentsChat(conv: string): DatabaseMessage[] {
	const c = chat(conv);
	const extra: DatabaseMessageExtra[] = [
		{ content: 'Item,Price\nPaper,12\nInk,30', name: 'prices.csv', type: AttachmentType.TEXT },
		{
			base64Data: 'JVBERi0=',
			content: 'Quarterly report: sales rose 8 percent.',
			name: 'report.pdf',
			processedAsImages: false,
			type: AttachmentType.PDF
		},
		{
			base64Data: 'JVBERi0=',
			content: '',
			images: [PIXEL],
			name: 'scan.pdf',
			processedAsImages: true,
			type: AttachmentType.PDF
		},
		{ base64Url: PIXEL, name: 'receipt.png', type: AttachmentType.IMAGE },
		{
			base64Data: 'UklGRg==',
			mimeType: 'audio/wav',
			name: 'memo.wav',
			transcript: 'Remind me to order paper.',
			type: AttachmentType.AUDIO
		},
		{ base64Data: 'AAAA', mimeType: 'video/mp4', name: 'clip.mp4', type: AttachmentType.VIDEO },
		{
			arguments: { topic: 'budget' },
			content: 'Review the budget line by line.',
			name: 'budget-review',
			promptName: 'review',
			serverName: 'Finance',
			type: AttachmentType.MCP_PROMPT
		},
		{
			content: 'Cedis are the money of Ghana.',
			mimeType: 'text/plain',
			name: 'currency',
			serverName: 'Wiki',
			type: AttachmentType.MCP_RESOURCE,
			uri: 'wiki://currency'
		},
		{ content: 'old pasted text', name: 'pasted', type: AttachmentType.LEGACY_CONTEXT }
	];

	c.root('');
	c.user('Please look at everything I attached.', { extra });
	c.assistant('', { toolCalls: callsOf({ arguments: '{}', id: 'call_1', name: 'screenshot' }) });
	c.tool('call_1', 'screenshot saved').extra = [
		{ base64Url: PIXEL, name: 'screen.png', type: AttachmentType.IMAGE }
	];
	c.user('What do you make of it?');

	return c.list();
}

function attachments(vision: boolean): Scenario {
	const conv = vision ? 'c-attach' : 'c-attach-blind';

	return {
		answers: [{ say: 'I see them.' }],
		build: async () => attachmentsChat(conv),
		config: {},
		contextSize: 32768,
		conv,
		modalities: { audio: vision, vision },
		name: vision ? 'attachments-sees-and-hears' : 'attachments-text-only-model',
		options: { model: vision ? 'multimodal-model' : 'text-model' },
		setup: base(conv),
		title: vision
			? 'One message with every kind of attachment (text file, two PDFs, picture, audio, video, MCP prompt and resource, pasted text) and a picture from a tool result, to a model that sees and hears; no tools'
			: 'The same chat to a model that cannot see or hear: pictures leave the request, the voice note is read as its transcript; no tools',
		tools: []
	};
}

/** A signed-in Google account: the "Connected sources" line names it and the tools that reach it. */
function connectedAccount(): Scenario {
	const conv = 'c-google';
	const mail = ['gmail_read', 'gmail_search'];

	return {
		answers: [{ say: 'Two mails mention the invoice.' }],
		build: async () => {
			const c = chat(conv);

			c.root('');
			c.user('Find my mail about the invoice.');

			return c.list();
		},
		config: {},
		contextSize: 32768,
		conv,
		name: 'connected-account',
		setup: base(conv, {
			connectors: [
				...CONNECTORS,
				{
					accounts: [
						{
							description: 'Mail, calendar and Drive.',
							id: 'ada@example.com',
							label: 'ada@example.com',
							note: '',
							ok: true
						}
					],
					approvesInResult: ['sheets_update'],
					chatOnly: [],
					default: false,
					description: 'Mail, calendar, Drive, contacts and tasks.',
					excludes: [],
					hasAccounts: true,
					hint: '',
					id: 'google',
					keywords: [],
					label: 'Google',
					maxAccounts: 3,
					noAllow: ['sheets_update'],
					readOnly: false,
					setupNeeded: null,
					tag: 'google',
					tools: [...mail, 'calendar_list']
				}
			],
			googleAccounts: [{ id: 'ada@example.com', scopes: [] }]
		}),
		title:
			'A signed-in Google account (example.com) with its tools offered: the "Connected sources" line and the job-connectors line name it; tools: the v1 subset plus mail and calendar',
		tools: [...TOOL_NAMES, ...mail, 'calendar_list']
	};
}

/** The reasoning choice goes through the page's own path (`getApiOptions`), so the token budget of each level, or the effort the template honors, is pinned. */
function reasoningChoice(name: string, effort: ReasoningEffort, templateLevels: ReasoningEffort[], says: string): Scenario {
	const conv = `c-${name}`;

	return {
		answers: [{ say: 'Yes, 101 is prime.' }],
		build: async () => thinkingChat(conv).slice(0, -1),
		config: {},
		contextSize: 32768,
		conv,
		name,
		reasoningChoice: { effort, templateLevels },
		setup: base(conv),
		title: `The reasoning choice "${effort}" through getApiOptions: ${says}; no tools`,
		tools: []
	};
}

const reasoningScenarios = (): Scenario[] => [
	reasoningChoice('reasoning-low', ReasoningEffort.LOW, [], 'thinking on, a budget of 512 tokens'),
	reasoningChoice('reasoning-medium', ReasoningEffort.MEDIUM, [], 'thinking on, a budget of 2048 tokens'),
	reasoningChoice('reasoning-high', ReasoningEffort.HIGH, [], 'thinking on, a budget of 8192 tokens'),
	reasoningChoice('reasoning-max', ReasoningEffort.MAX, [], 'thinking on, no budget (unlimited)'),
	reasoningChoice('reasoning-template-level', ReasoningEffort.HIGH, [ReasoningEffort.HIGH], 'a level the template honors goes as reasoning_effort, with no budget')
];

export const moreScenarios = (): Scenario[] => [
	connectedAccount(),
	allOptions(),
	reasoningLeftOut(),
	attachments(true),
	attachments(false),
	...reasoningScenarios()
];
