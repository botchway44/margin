// The shell tool's definition and result words, shared by the app and margin-cli. The definition must be the bytes the app's own goldens hold.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildShellToolDefinition, shellDeclinedText, fenceModelText, firstRefusedPath, shellResultText, shellStartedText, withNotRun } from '../src/index.js';

const GOLDENS = join(import.meta.dirname, '../../../../desktop/test/golden/requests');

function goldenShell(name: string): string {
	const file: { requests: { body: { tools: { function: { name: string } }[] } }[] } = JSON.parse(
		readFileSync(join(GOLDENS, `${name}.json`), 'utf8')
	);
	const entry = file.requests[0].body.tools.find((t) => t.function.name === 'exec_shell_command');

	return JSON.stringify(entry);
}

describe('buildShellToolDefinition', () => {
	for (const name of ['new-chat', 'tool-round']) {
		it(`is byte for byte the exec_shell_command entry of the ${name} golden`, () => {
			expect(JSON.stringify(buildShellToolDefinition())).toBe(goldenShell(name));
		});
	}
});

describe('shellResultText', () => {
	it('a command that worked: its output and the exit code', () => {
		expect(shellResultText({ exit_code: 0, output: 'hi\n' })).toEqual({ content: 'hi\n\n[exit code 0]', isError: false });
	});

	it('a failed command: the exit code, an error', () => {
		const result = shellResultText({ exit_code: 2, output: 'nope' });

		expect(result).toEqual({ content: 'nope\n[exit code 2]', isError: true });
	});

	it('a timeout says so and is an error', () => {
		const result = shellResultText({ exit_code: 124, output: 'x', timed_out: true });

		expect(result.content).toContain('[The command timed out and was stopped.]');
		expect(result.isError).toBe(true);
	});

	it('a fence refusal names the first refused path', () => {
		const result = shellResultText({ exit_code: 1, fence_refused: true, output: 'touch: /Users/me/x.txt: Operation not permitted' });

		expect(result.content).toContain("outside this chat's folders: /Users/me/x.txt)");
		expect(result.content).toContain('Ask the person to attach the folder if it is needed.');
		expect(result.isError).toBe(true);
	});

	it('a fence refusal with no path gives the network hint', () => {
		expect(fenceModelText(undefined)).toContain('Settings > Tools > This is my own Mac');
		expect(firstRefusedPath('nothing here')).toBeUndefined();
	});

	it('a command moved to the background', () => {
		const result = shellResultText({ detached: true, job: 7, output: 'so far' });

		expect(result.content).toContain('Moved to the background as task 7');
		expect(result.isError).toBe(false);
	});

	it('a background start, running or already ended', () => {
		expect(shellStartedText({ job: 3, output: '', running: true }).content).toBe(
			'[Started in the background as task 3. It is still running. The person can see it under the chat form and stop it there.]'
		);
		expect(shellStartedText({ exit_code: 1, job: 3, running: false }).content).toContain('It had already ended (exit code 1).');
	});

	it('withNotRun adds the words once', () => {
		expect(withNotRun('Too many.')).toBe('Too many. The command was not run.');
		expect(withNotRun('It was not run.')).toBe('It was not run.');
	});
});

describe('shellDeclinedText', () => {
	it('says the person did not approve, that nothing ran, and not to work around it', () => {
		expect(shellDeclinedText()).toBe('The person did not approve this command. The command was not run. Do not try another way around it.');
	});
});
