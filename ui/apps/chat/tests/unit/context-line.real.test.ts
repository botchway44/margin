// REAL MODEL: does the "Connected sources: ..." line make the model call the right tool on the FIRST turn?
// Deselected by default (skipped unless REAL_MODEL=1). Read-only inference through the OpenAI-compatible chat endpoint of a
// running llama-server (default http://127.0.0.1:8123): no files, no store, no accounts. Fake accounts and a fake Figma source.
//   cd ui/apps/chat && REAL_MODEL=1 npx vitest run --project=unit tests/unit/context-line.real.test.ts
// Env: REAL_MODEL_URL (default http://127.0.0.1:8123), SAMPLES (default 3), VARIANTS (comma list, default all).
import { appendFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { buildGoogleToolDefinitions } from '#lib/utils/google-tool.ts';
import { connectedSourcesHint } from '#lib/utils/connected-hint.ts';
import type { ConnectorInfo } from '#lib/utils/connectors.ts';

import { STORE_CONNECTORS } from './connectors-fixture';

const URL_BASE = process.env.REAL_MODEL_URL ?? 'http://127.0.0.1:8123';
const SAMPLES = Number(process.env.SAMPLES ?? 3);
const ACCOUNT = 'sam@example.com';

const FIGMA: ConnectorInfo = {
	accounts: [{ description: 'Design files', id: 'sam-figma', label: 'Sam', note: '', ok: true }],
	default: false, description: 'Reads Figma files.', excludes: [], hasAccounts: true, hint: '', id: 'figma', keywords: ['figma'],
	label: 'Figma', maxAccounts: 1, readOnly: true, setupNeeded: null, tag: 'design', tools: ['figma_get_file']
};
const google = STORE_CONNECTORS.find((c) => c.id === 'google');

if (!google) throw new Error('the store registry has no google connector');

const GOOGLE: ConnectorInfo = { ...google, accounts: [{ description: 'Gmail, Calendar, Drive, Contacts, Tasks', id: ACCOUNT, label: 'Sam', note: '', ok: true }] };

const fn = (name: string, description: string, properties: Record<string, object>, required: string[]) => ({
	function: { description, name, parameters: { properties, required, type: 'object' } }, type: 'function'
});
const str = { type: 'string' };
const TOOLS = [
	...buildGoogleToolDefinitions(),
	fn('figma_get_file', 'Read one Figma design file by its name or key: pages, frames, colours and text styles. Read-only.', { account: str, file: str }, ['file']),
	fn('browser_open', 'Open a web page in the browser and return what is on it.', { url: str }, ['url']),
	fn('web_search', 'Search the public web.', { query: str }, ['query']),
	fn('sandbox_run', 'Run a shell command in the sandbox machine.', { command: str }, ['command'])
];
const takesAccount = (name: string): boolean => Object.keys(TOOLS.find((t) => t.function.name === name)?.function.parameters.properties ?? {}).includes('account');
const OFFERED = new Set(TOOLS.map((t) => t.function.name));
const HINT = connectedSourcesHint([GOOGLE, FIGMA], OFFERED);

const BASE = 'You are Margin, a helpful assistant on the person\'s computer. Use a tool when it can answer; otherwise answer directly. Be brief.';

const GOOGLE_ASKS = new Set(['calendar_list', 'gmail_search', 'drive_search', 'tasks_list', 'contacts_search']);
const ASKS: { ask: string; tool: string }[] = [
	{ ask: "what's in my calendar tomorrow", tool: 'calendar_list' },
	{ ask: 'open my Figma file Brand Guidelines', tool: 'figma_get_file' },
	{ ask: 'is there any unread mail from the bank?', tool: 'gmail_search' },
	{ ask: 'find the budget spreadsheet in my Drive', tool: 'drive_search' },
	{ ask: 'what tasks do I have due?', tool: 'tasks_list' },
	{ ask: "what is Sam Boateng's phone number in my contacts?", tool: 'contacts_search' },
	{ ask: "show me the colours used in the Figma design 'Poga app'", tool: 'figma_get_file' },
	{ ask: 'summarise the last email from my landlord', tool: 'gmail_search' },
	{ ask: 'do I have any meetings this week?', tool: 'calendar_list' },
	{ ask: 'which Google accounts are connected?', tool: 'google_accounts' }
];

// Variants of the context. "none" is the baseline; "current" is what the app sends today; the others are candidate rewordings.
const VARIANT_TEXT: Record<string, string> = {
	none: '',
	current: HINT,
	// one line per source: tool name beside what it is for, with the account to pass
	mapped: [
		'Connected sources (the person signed in; use these tools for them, not the browser, web or disk):',
		`- Google (account ${ACCOUNT}, read-only): calendar_list = events and meetings; gmail_search / gmail_read = email; drive_search / drive_read = Drive files; sheets_info / sheets_read / sheets_search = spreadsheets: tabs, ranges, find a row; contacts_search = people and phone numbers; tasks_list = to-dos; google_accounts = which accounts are connected. Pass account="${ACCOUNT}".`,
		'- Figma (account sam-figma, read-only): figma_get_file = open or read a Figma file.'
	].join('\n')
};
const VARIANTS = (process.env.VARIANTS ?? 'none,current,mapped').split(',');

interface Pick { tool: string | null; account: string | null; text: string }

async function firstTurn(context: string, ask: string): Promise<Pick> {
	const system = context ? `${context}\n\n${BASE}` : BASE;
	const response = await fetch(`${URL_BASE}/v1/chat/completions`, {
		body: JSON.stringify({
			max_tokens: 1200, messages: [{ content: system, role: 'system' }, { content: ask, role: 'user' }],
			temperature: 0.3, tool_choice: 'auto', tools: TOOLS
		}),
		headers: { 'content-type': 'application/json' }, method: 'POST', signal: AbortSignal.timeout(240000)
	});

	if (!response.ok) throw new Error(`model said ${response.status}`);
	const body = (await response.json()) as { choices: { message: { content?: string; tool_calls?: { function: { name: string; arguments: string } }[] } }[] };
	const message = body.choices[0].message;
	const call = message.tool_calls?.[0];
	let account: string | null = null;

	if (call) {
		try { const args: unknown = JSON.parse(call.function.arguments); if (typeof args === 'object' && args !== null && 'account' in args && typeof args.account === 'string') account = args.account; } catch { /* leave null */ }
	}

	return { account, text: (message.content ?? '').slice(0, 80), tool: call?.function.name ?? null };
}

const reachable = await fetch(`${URL_BASE}/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);

describe.skipIf(!process.env.REAL_MODEL)('REAL MODEL: connected-sources context line', () => {
	it('counts first-turn correct tool picks per variant', async () => {
		expect(reachable, `no llama-server at ${URL_BASE}`).toBe(true);
		const models = (await (await fetch(`${URL_BASE}/v1/models`)).json()) as { data: { id: string }[] };
		const lines: string[] = [`model: ${models.data[0].id.split('/').pop()}`, `samples per ask: ${SAMPLES}, asks: ${ASKS.length}`];

		for (const variant of VARIANTS) {
			let right = 0;
			let account = 0;
			let noTool = 0;
			let discovery = 0;
			let total = 0;
			const wrong: string[] = [];

			for (const { ask, tool } of ASKS) {
				for (let i = 0; i < SAMPLES; i += 1) {
					const pick = await firstTurn(VARIANT_TEXT[variant], ask);

					total += 1;
					if (pick.tool === tool) right += 1;
					else if (pick.tool === 'google_accounts' && GOOGLE_ASKS.has(tool)) discovery += 1; // a sensible first step: ask which account, then call the tool
					else { if (!pick.tool) noTool += 1; wrong.push(`"${ask}" -> ${pick.tool ?? 'no tool: ' + pick.text}`); }
					if (pick.tool === tool && (pick.account === ACCOUNT || pick.account === 'sam-figma' || !takesAccount(tool))) account += 1;
				}
			}
			lines.push(`${variant.padEnd(8)} right tool first try: ${right}/${total}  (or google_accounts first, a fair first step: +${discovery} => ${right + discovery}/${total}; right account in the call: ${account}/${total}; answered without a tool: ${noTool})`);
			for (const w of wrong.slice(0, 6)) lines.push(`    miss: ${w}`);
		}
		const report = `\n${lines.join('\n')}\n`;

		console.log(report);
		if (process.env.REAL_OUT) appendFileSync(process.env.REAL_OUT, report);
	}, 3_600_000);
});
