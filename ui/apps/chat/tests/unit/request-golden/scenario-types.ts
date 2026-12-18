// What every request scenario is made of, and the setup each one starts from (see scenarios.ts and scenarios-more.ts).
import type { FakeStoreSetup } from './fake-store';
import type { ReasoningEffort } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/database.js';
import type { SettingsChatServiceOptions } from '#lib/types/settings.d.ts';

/** The built-in default principles as the store serves them (a fixture: the real text lives in store/src/chatstore/principles.py). */
export const PRINCIPLES =
	'Default principles (fixture): explain from first principles, check understanding with one question, say when you are not sure.';
export const ME_NOTES =
	'ME/rules.md: the person likes worked examples first.\nME/progress.md: finished fractions last week.';
/** The connectors the store lists (GET /api/connectors): two without accounts, so the notes name them without any account. */
export const CONNECTORS = [
	{
		accounts: [],
		approvesInResult: [],
		chatOnly: [],
		default: true,
		description: 'Read web pages and search the web.',
		excludes: [],
		hasAccounts: false,
		hint: '',
		id: 'web',
		keywords: [],
		label: 'The web',
		maxAccounts: 0,
		noAllow: [],
		readOnly: true,
		setupNeeded: null,
		tag: 'web',
		tools: ['web_search', 'web_read']
	},
	{
		accounts: [],
		approvesInResult: [],
		chatOnly: [],
		default: false,
		description: 'Run commands on the sandbox machine.',
		excludes: [],
		hasAccounts: false,
		hint: '',
		id: 'sandbox',
		keywords: [],
		label: 'The sandbox machine',
		maxAccounts: 0,
		noAllow: [],
		readOnly: false,
		setupNeeded: null,
		tag: 'sandbox',
		tools: ['sandbox_run']
	}
];

export const TOOL_NAMES = ['read_file', 'notebook_search', 'search_chats'];

/** The request options a scenario sets directly: the real option names (`custom` is read by sendMessage from the page's options, beside the typed ones). */
export type ScenarioOptions = Pick<
	SettingsChatServiceOptions,
	| 'continueFinalMessage'
	| 'disableReasoningParsing'
	| 'enableThinking'
	| 'excludeReasoningFromContext'
	| 'model'
	| 'reasoningEffort'
	| 'thinkingBudgetTokens'
> & { custom?: string };

/** What a scenario may use while it builds its chat (the pins service as the page holds it, and the fake store to change what the store answers). */
export interface BuildEnv {
	pinDelta: (
		conv: string,
		path: DatabaseMessage[]
	) => Promise<{ pinDelta: string; pinSeen: string } | null>;
	setup: FakeStoreSetup;
}

export interface Scenario {
	/** the golden's file name (without .json) */
	name: string;
	title: string;
	conv: string;
	build: (env: BuildEnv) => Promise<DatabaseMessage[]>;
	/** settings in force, over the defaults */
	config: Record<string, string | number | boolean>;
	contextSize: number;
	/** only these tools are offered (the "v1 subset" policy of the CLI parity test); none: the plain request with no tools */
	tools: string[];
	/** extra store answers over the base set */
	setup: Partial<FakeStoreSetup>;
	/** what the model answers, call by call (the base answer is one short line) */
	answers: FakeStoreSetup['answers'];
	/** request options the page derives from stores a unit run does not drive (the chosen model, the reasoning choice), over `getApiOptions()`: a misspelled name does not compile */
	options?: ScenarioOptions;
	/** the reasoning choice the page resolves from the chat's preference and the model's template (stores a unit run does not drive): the effort, and the levels the template honors itself */
	reasoningChoice?: { effort: ReasoningEffort; templateLevels: ReasoningEffort[] };
	/** also pre-encode the chat after the reply, as the app does with the setting on, and record that request */
	preEncode?: boolean;
	/** what the chosen model can take in: pictures and sound (the model's props, which a unit run does not load) */
	modalities?: { audio: boolean; vision: boolean };
}

export const base = (
	conv: string,
	over: Partial<FakeStoreSetup> = {}
): Partial<FakeStoreSetup> => ({
	memory: { [conv]: { episodesDir: `/data/chats/${conv}/episodes`, text: ME_NOTES } },
	...over
});

/** The setup every scenario starts from. */
export function baseSetup(): FakeStoreSetup {
	return {
		answers: [],
		chats: [],
		connectors: CONNECTORS,
		googleAccounts: [],
		me: { text: ME_NOTES },
		memory: {},
		notebook: {},
		pins: {},
		principles: PRINCIPLES,
		searchHits: [],
		serverToolResults: {},
		serverTools: [
			{
				description: 'Read a file from disk (fixture).',
				name: 'read_file',
				parameters: { properties: { path: { type: 'string' } }, required: ['path'], type: 'object' }
			}
		],
		summary:
			'Summary fixture: the person asked which ledger is wrong; the first ledgers were read and checked.'
	};
}
