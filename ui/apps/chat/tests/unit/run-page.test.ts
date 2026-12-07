import { describe, expect, it } from 'vitest';
import { runPageRef } from '#lib/utils/run-page.ts';
import type { ScheduledRunRef } from '#lib/types/database.d.ts';

const ref: ScheduledRunRef = { at: 1, job: 'j1', manual: false, run: 'r1', status: 'ok' };
const runChat = { id: 'c1', scheduledRun: ref };
const plainChat = { id: 'c2' };

describe('runPageRef: is the page on screen a scheduled run chat', () => {
	it('is the run when the chat route shows the run chat', () => {
		expect(runPageRef('/(chat)/chat/[id]', 'c1', runChat)).toEqual(ref);
	});
	it('is null on Home even though the run chat is still the active conversation', () => {
		expect(runPageRef('/home', undefined, runChat)).toBeNull();
	});
	it('is null on /scheduled and its job page', () => {
		expect(runPageRef('/scheduled', undefined, runChat)).toBeNull();
		expect(runPageRef('/scheduled/[id]', 'j1', runChat)).toBeNull();
	});
	it('is null on a normal chat', () => {
		expect(runPageRef('/(chat)/chat/[id]', 'c2', plainChat)).toBeNull();
	});
	it('is null when the chat route shows a different chat than the stale active one', () => {
		expect(runPageRef('/(chat)/chat/[id]', 'c2', runChat)).toBeNull();
	});
	it('is null with no conversation', () => {
		expect(runPageRef('/(chat)/chat/[id]', 'c1', undefined)).toBeNull();
	});
});
