/**
 * The sandbox machine's tools: a disposable Linux machine (see store/src/chatstore/sandbox.py) where the
 * model can install and run anything. It has no access to the user's files or to their Mac, so its tools run
 * without the folder checks the file tools get.
 *
 * Built to spare the context: a run returns only the start and end of its output (the full output is kept in
 * a log file in the machine), and long work runs in the background and is checked on from time to time.
 */
import { JsonSchemaType, ToolCallType } from '#lib/enums/index.ts';
import type { OpenAIToolDefinition } from '#lib/types/index.ts';

export const SANDBOX_RUN = 'sandbox_run';
export const SANDBOX_CHECK = 'sandbox_check';
export const SANDBOX_RESET = 'sandbox_reset';
export const SANDBOX_MACHINE_TOOLS = [SANDBOX_RUN, SANDBOX_CHECK, SANDBOX_RESET];

/** What one result may show the model, in characters. The rest is in the log file. */
export const SANDBOX_RESULT_CHARS = 3000;

export function buildSandboxMachineToolDefinitions(): OpenAIToolDefinition[] {
	return [
		{
			function: {
				description:
					"Run a shell command in a disposable Linux sandbox (Debian, Python 3.12). You can pip/apt install and run anything there. It cannot see the user's files or folders; /work is its only shared folder and keeps files between runs. Internet is limited to package sites (pypi, npm, github, debian). Output is cut to its start and end and the full output is saved to a log file: print summaries, not everything. For slow or noisy work set background=true: it returns a job number at once, and you check it later with sandbox_check instead of waiting. Use this for experiments and scratch code, not to change the user's project.",
				name: SANDBOX_RUN,
				parameters: {
					properties: {
						background: {
							description: 'Return a job number at once and keep running (use sandbox_check)',
							type: JsonSchemaType.BOOLEAN
						},
						command: { description: 'Shell command to run, in /work', type: JsonSchemaType.STRING },
						timeout_seconds: {
							description: 'Stop the command after this long. Default 120, max 900',
							type: JsonSchemaType.NUMBER
						}
					},
					required: ['command'],
					type: JsonSchemaType.OBJECT
				}
			},
			type: ToolCallType.FUNCTION
		},
		{
			function: {
				description:
					'How a background sandbox job is doing: running or finished, its exit code, and the last lines of its output. Leave out job to list your recent jobs (number, what was run, state), for when you no longer remember a number.',
				name: SANDBOX_CHECK,
				parameters: {
					properties: {
						job: {
							description: 'The job number sandbox_run returned. Leave out to list recent jobs',
							type: JsonSchemaType.NUMBER
						},
						tail_lines: { description: 'How many last lines to show, default 40', type: JsonSchemaType.NUMBER }
					},
					required: [],
					type: JsonSchemaType.OBJECT
				}
			},
			type: ToolCallType.FUNCTION
		},
		{
			function: {
				description: 'Throw the sandbox machine away and start a fresh one. Files in /work stay.',
				name: SANDBOX_RESET,
				parameters: { properties: {}, type: JsonSchemaType.OBJECT }
			},
			type: ToolCallType.FUNCTION
		}
	];
}

interface JobRow {
	job: number;
	status: string;
	exitCode: number | null;
	command: string;
	ageSeconds: number;
	logFile: string;
}

interface RunReply {
	jobs?: JobRow[];
	job?: number;
	background?: boolean;
	exitCode?: number | null;
	timedOut?: boolean;
	output?: string;
	seconds?: number;
	logFile?: string;
	totalChars?: number;
	status?: string;
	timeoutSeconds?: number;
}

/** Keep the start and the end of a text, the way a person skims a long log. */
export function shorten(text: string, limit = SANDBOX_RESULT_CHARS): string {
	if (text.length <= limit) return text;

	const head = Math.floor(limit * 0.35);
	const tail = limit - head;

	return `${text.slice(0, head)}\n[... ${text.length - limit} characters left out ...]\n${text.slice(-tail)}`;
}

export function formatRunResult(reply: RunReply): string {
	if (reply.background) {
		return `Started job ${reply.job} in the background (up to ${reply.timeoutSeconds} s). Check it later with sandbox_check (job ${reply.job}); the output is being written to ${reply.logFile}.`;
	}

	const state = reply.timedOut ? 'stopped at the time limit' : `exit code ${reply.exitCode}`;
	const lines = [`${state}, ${reply.seconds} s`, shorten(reply.output ?? '')];

	if ((reply.totalChars ?? 0) > SANDBOX_RESULT_CHARS) {
		lines.push(
			`[${reply.totalChars} characters in all, shown cut. The full output is in ${reply.logFile}: read parts of it with sandbox_run, e.g. tail -n 50 ${reply.logFile} or grep.]`
		);
	}

	return lines.join('\n');
}

export function formatCheckResult(reply: RunReply): string {
	if (reply.jobs) {
		if (!reply.jobs.length) return 'No sandbox jobs yet.';

		return reply.jobs
			.map((j) => `job ${j.job}: ${j.status}${j.exitCode == null ? '' : `, exit ${j.exitCode}`}, ${j.ageSeconds} s ago: ${j.command}`)
			.join('\n');
	}

	const lines = [`job ${reply.job}: ${reply.status}${reply.exitCode == null ? '' : `, exit code ${reply.exitCode}`}`, shorten(reply.output ?? '')];

	if ((reply.totalChars ?? 0) > SANDBOX_RESULT_CHARS) lines.push(`[full output: ${reply.logFile}, ${reply.totalChars} characters]`);

	return lines.join('\n');
}
