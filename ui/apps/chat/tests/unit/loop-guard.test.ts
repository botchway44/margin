import { BLOCKS_BEFORE_STOP, LoopGuard, callKey } from '#lib/utils/loop-guard.ts';
import { describe, expect, it } from 'vitest';

const run = (g: LoopGuard, tool: string, args: object, result: string) => {
	const json = JSON.stringify(args);
	const verdict = g.check(tool, json);

	if (verdict.action === 'run') g.record(tool, json, result);

	return verdict;
};

describe('LoopGuard', () => {
	it('lets different calls and the first two identical calls run', () => {
		const g = new LoopGuard();

		expect(run(g, 'read_file', { path: 'a' }, 'A').action).toBe('run');
		expect(run(g, 'read_file', { path: 'b' }, 'B').action).toBe('run');
		expect(run(g, 'read_file', { path: 'a' }, 'A').action).toBe('run'); // the second a is fine
		expect(run(g, 'read_file', { path: 'a' }, 'A').action).toBe('block'); // the third is not
	});

	it('blocks the third identical call that keeps giving the same result', () => {
		const g = new LoopGuard();

		run(g, 'grep_search', { pattern: 'x' }, 'No matches');
		run(g, 'grep_search', { pattern: 'x' }, 'No matches');

		expect(g.check('grep_search', JSON.stringify({ pattern: 'x' }))).toEqual({ action: 'block', times: 2 });
	});

	it('does not call it a loop when the result changed (a build, git status after an edit)', () => {
		const g = new LoopGuard();

		run(g, 'exec_shell_command', { command: 'git status' }, 'clean');
		run(g, 'exec_shell_command', { command: 'git status' }, '1 file changed');

		expect(run(g, 'exec_shell_command', { command: 'git status' }, '2 files changed').action).toBe('run');
		expect(run(g, 'exec_shell_command', { command: 'git status' }, '2 files changed').action).toBe('run');
	});

	it('treats the same arguments in another key order as the same call', () => {
		expect(callKey('t', '{"a":1,"b":{"y":2,"x":1}}')).toBe(callKey('t', '{"b":{"x":1,"y":2},"a":1}'));
		expect(callKey('t', '{"a":1}')).not.toBe(callKey('u', '{"a":1}'));
	});

	it('stops the run after three blocked calls in a row', () => {
		const g = new LoopGuard();

		run(g, 'read_file', { path: 'a' }, 'A');
		run(g, 'read_file', { path: 'a' }, 'A');
		const verdicts = Array.from({ length: BLOCKS_BEFORE_STOP }, () => g.check('read_file', JSON.stringify({ path: 'a' })).action);

		expect(verdicts).toEqual(['block', 'block', 'stop']);
	});

	it('a different call in between resets the count of blocks in a row', () => {
		const g = new LoopGuard();

		run(g, 'read_file', { path: 'a' }, 'A');
		run(g, 'read_file', { path: 'a' }, 'A');
		expect(g.check('read_file', JSON.stringify({ path: 'a' })).action).toBe('block');
		expect(g.check('read_file', JSON.stringify({ path: 'a' })).action).toBe('block');
		expect(run(g, 'read_file', { path: 'other' }, 'O').action).toBe('run');
		expect(g.check('read_file', JSON.stringify({ path: 'a' })).action).toBe('block'); // counting starts again
	});

	it('never counts a tool that is meant to be polled', () => {
		const g = new LoopGuard();

		for (let i = 0; i < 10; i++) expect(run(g, 'background_task', { action: 'status', task_id: '1' }, 'running').action).toBe('run');
	});

	it('forgets old calls: only the last dozen count', () => {
		const g = new LoopGuard();

		run(g, 'read_file', { path: 'a' }, 'A');
		run(g, 'read_file', { path: 'a' }, 'A');
		for (let i = 0; i < 12; i++) run(g, 'read_file', { path: `f${i}` }, `F${i}`);

		expect(run(g, 'read_file', { path: 'a' }, 'A').action).toBe('run');
	});
});
