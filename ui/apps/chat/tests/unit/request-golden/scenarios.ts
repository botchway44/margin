// The six chats the request goldens are recorded from (the agent-core-cli plan (not in this repo) section 3, S0). Each is a stored chat plus what the store holds
// for it (notes, pins, tools) plus the settings in force. Only inputs live here: what the app builds from them is what the goldens pin down.
import { callsOf, chat, filler } from './messages';
import { base, type Scenario, TOOL_NAMES } from './scenario-types';
import { moreScenarios } from './scenarios-more';
import type { DatabaseMessage } from '#lib/types/database.js';

function newChat(): Scenario {
	const conv = 'c-new';

	return {
		answers: [{ say: 'A heat pump moves heat instead of making it.' }],
		build: async () => {
			const c = chat(conv);

			c.root('');
			c.user('Explain how a heat pump works.');

			return c.list();
		},
		config: {},
		contextSize: 32768,
		conv,
		name: 'new-chat-default-principles',
		preEncode: true,
		setup: base(conv),
		title:
			'A new chat: empty system message, so the default principles go in; me/ notes held for the chat; no tools',
		tools: []
	};
}

function ownSystem(): Scenario {
	const conv = 'c-own';
	const system = 'You are a patient maths tutor. Answer in short steps.';

	return {
		answers: [{ say: 'Half of 3/4 is 3/8.' }],
		build: async () => {
			const c = chat(conv);

			c.root(system);
			c.user('What is half of 3/4?');
			c.assistant('Half of 3/4 is 3/8.');
			c.user('And a third of it?');

			return c.list();
		},
		config: { max_tokens: 1024, systemMessage: system, temperature: 0.7, top_p: 0.9 },
		contextSize: 32768,
		conv,
		name: 'own-system-message',
		setup: base(conv),
		title:
			"The person's own system message wins: the default principles stay out, the notes go in front of it; sampling settings set (temperature, top_p, max_tokens); no tools",
		tools: []
	};
}

function pins(): Scenario {
	const conv = 'c-pins';

	return {
		answers: [{ say: 'Noted: the budget is still 48,500 cedis.' }],
		build: async (env) => {
			const c = chat(conv);

			c.root('');
			c.user('Plan the launch party.');
			c.assistant('Sure: what is the budget?');

			// the store's pins change after the block was held: one added, one removed, and the next user message carries the change
			env.setup.pins[conv] = [
				{ id: 'p1', kind: 'hand', text: 'the budget is 48,500 cedis' },
				{ id: 'p3', kind: 'hand', text: 'the venue is the rooftop' }
			];

			const note = await env.pinDelta(conv, c.list());

			c.user('Remind me of the budget.', note ?? {});

			return c.list();
		},
		config: {},
		contextSize: 32768,
		conv,
		name: 'pins-block-and-delta',
		setup: base(conv, {
			pins: {
				[conv]: [
					{ id: 'p1', kind: 'hand', text: 'the budget is 48,500 cedis' },
					{ id: 'p2', kind: 'auto', text: 'the party is on Friday' }
				]
			}
		}),
		title:
			'Pins: the held block in the system message (two pins), then one pin added and one removed, told once on the next user message; no tools',
		tools: []
	};
}

function afterCompaction(): Scenario {
	const conv = 'c-compact';

	return {
		answers: [{ say: 'The invoice total is 1,240 cedis.' }],
		build: async () => {
			const c = chat(conv);

			c.root('');
			c.user('Start a trip plan for Kumasi.');
			c.assistant('Day one: arrive, check in, walk the market.');
			c.user('Add the museum.', {
				pinDelta:
					'<pin-update-0123456789abcdef01234567>\nadded [you pinned]: "the trip is in June"\n</pin-update-0123456789abcdef01234567>',
				pinSeen: '[]'
			});
			c.assistant('Day two: the museum in the morning.');
			c.user('Book the hotel for three nights.');
			c.assistant('Booked: three nights at the Hill Hotel.');
			c.compaction(
				'The person plans a June trip to Kumasi: day one market, day two museum, hotel booked for three nights.',
				{
					kept: 4,
					ledger: 'tool read_file ok /plans/kumasi.md\ntool notebook_search ok "hotel"',
					manifest:
						'Notes saved from this chat (open with read_file):\n- {dir}/trip-plan.md: the day-by-day plan'
				}
			);
			c.user('What was the invoice total again?');

			return c.list();
		},
		config: {},
		contextSize: 32768,
		conv,
		name: 'after-compaction',
		setup: base(conv),
		title:
			'After a compaction: the summary framed with its ledger and manifest, the last four steps kept as written (the first of them carried a pin note: it is folded away once the rebuilt block holds it), then the new message; tools: the v1 subset',
		tools: TOOL_NAMES
	};
}

function toolChat(conv: string): DatabaseMessage[] {
	const c = chat(conv);

	c.root('');
	c.user('What did we decide about the invoice, and what is in notes.txt?');

	return c.list();
}

function oldInvoices(): DatabaseMessage[] {
	const c = chat('c-old');

	c.root('');
	c.user('Please note: the invoice total for the stationery order is 1,240 cedis.');
	c.assistant('Noted: the invoice total is 1,240 cedis, paid on the 4th.');

	return c.list();
}

function toolRound(): Scenario {
	const conv = 'c-tools';

	return {
		answers: [
			{
				calls: [
					{ arguments: '{"query":"invoice"}', name: 'notebook_search' },
					{
						arguments: '{"by_matches":["invoice total"]}',
						name: 'search_chats'
					},
					{ arguments: '{"path":"/work/notes.txt"}', name: 'read_file' }
				]
			},
			{ say: 'The invoice total was 1,240 cedis; notes.txt lists three items.' }
		],
		build: async () => toolChat(conv),
		config: {},
		contextSize: 32768,
		conv,
		name: 'tool-round',
		preEncode: true,
		setup: base(conv, {
			chats: [
				{ id: conv, messages: toolChat(conv), name: 'Stationery order', workspaceId: 'w-1' },
				{ id: 'c-old', messages: oldInvoices(), name: 'Invoices', workspaceId: 'w-1' }
			],
			notebook: {
				search: {
					found: [{ page: 3, score: 2, snippet: 'invoice total 1,240 cedis, paid on the 4th' }]
				}
			},
			searchHits: [{ convId: 'c-old', id: 'c-old-m1', kind: 'message', score: 2 }],
			serverToolResults: { read_file: '1. paper\n2. ink\n3. stamps' }
		}),
		title:
			'A tool round: three calls in one turn (notebook_search, search_chats over a second stored chat with the real formatting, read_file), their results, then the second request; tools: the v1 subset',
		tools: TOOL_NAMES
	};
}

/** The same long chat twice: `overWindow` (no tools: the request itself is trimmed) and `midRun` (tools on: the run summarizes its older part first). */
function longChat(conv: string, name: string, title: string, tools: string[]): Scenario {
	return {
		answers: [{ say: 'The last file said the figures were checked.' }],
		build: async () => {
			const c = chat(conv);

			c.root('');
			c.user('Read the four ledgers and tell me which one is wrong.');

			for (let n = 1; n <= 4; n++) {
				c.assistant('', {
					toolCalls: callsOf({
						arguments: `{"path":"/work/ledger-${n}.txt"}`,
						id: `call_${n}`,
						name: 'read_file'
					})
				});
				c.tool(
					`call_${n}`,
					n === 4 ? 'ledger 4: all lines add up.' : filler(`ledger ${n}`, 14_000)
				);
			}

			c.user('So which one is it?');

			return c.list();
		},
		config: { top_k: 40 },
		contextSize: 6000,
		conv,
		name,
		setup: base(conv),
		title,
		tools
	};
}

const overWindow = (): Scenario =>
	longChat(
		'c-window',
		'over-window-trim',
		'Over the window: three 14,000-character tool results in a 6,000-token window, so the request is trimmed (old results stubbed, the newest kept); no tools',
		[]
	);
const midRun = (): Scenario =>
	longChat(
		'c-midrun',
		'over-window-midrun',
		'The same long chat with tools on: the run summarizes its older part before the model call (scripted summary model); tools: the v1 subset',
		TOOL_NAMES
	);

export const SCENARIOS: Scenario[] = [
	newChat(),
	ownSystem(),
	pins(),
	afterCompaction(),
	toolRound(),
	overWindow(),
	midRun(),
	...moreScenarios()
];
