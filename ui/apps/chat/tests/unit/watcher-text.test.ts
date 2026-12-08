import { describe, expect, it } from 'vitest';
import { parseWatcher, type WatcherInfo } from '../../src/lib/services/watcher.service';
import { ago, eventWords, watcherLine, watcherNote, watcherPill } from '../../src/lib/utils/watcher-text';

const NOW = 1_000_000;
const info = (over: Partial<WatcherInfo> = {}): WatcherInfo => ({ events: [], installed: true, label: 'x', lastStart: null, logs: '', plist: '', restartCount: 0, running: true, supported: true, ...over });

describe('the background watcher card words', () => {
	it('says how long ago in plain words', () => {
		expect(ago(NOW - 5, NOW)).toBe('just now');
		expect(ago(NOW - 120, NOW)).toBe('2 min ago');
		expect(ago(NOW - 7200, NOW)).toBe('2 h ago');
		expect(ago(NOW - 86_400, NOW)).toBe('yesterday');
		expect(ago(NOW - 3 * 86_400, NOW)).toBe('3 days ago');
	});

	it('shows Off, On, and Restarted N min ago for ten minutes after a crash', () => {
		expect(watcherPill(null, NOW).text).toBe('Checking...');
		expect(watcherPill(info({ installed: false }), NOW)).toEqual({ text: 'Off', tone: 'quiet' });
		expect(watcherPill(info(), NOW)).toEqual({ text: 'On', tone: 'good' });
		const crashed = { build: 'b', pid: 1, previousExit: 'crash' as const, reason: 'restarted-after-crash' as const, t: NOW - 120 };
		expect(watcherPill(info({ lastStart: crashed }), NOW)).toEqual({ text: 'Restarted 2 min ago', tone: 'attention' });
		expect(watcherPill(info({ lastStart: { ...crashed, t: NOW - 3600 } }), NOW).text).toBe('On');
		expect(watcherPill(info({ supported: false }), NOW).text).toBe('Not available');
	});

	it('describes every start in words a person understands, no jargon', () => {
		const words = (['first', 'restarted-after-crash', 'clean-restart', 'login'] as const).map((reason) => eventWords({ build: '', pid: 1, previousExit: null, reason, t: 1 }));

		expect(words.join(' ')).not.toMatch(/pid|exit|launchd|SIGKILL/i);
		expect(new Set(words).size).toBe(4);
	});

	it('counts restarts in one line', () => {
		expect(watcherLine(info({ restartCount: 0 }))).toContain('no restarts');
		expect(watcherLine(info({ restartCount: 1 }))).toContain('1 restart ');
		expect(watcherLine(info({ restartCount: 3 }))).toContain('3 restarts');
		expect(watcherLine(info({ installed: false }))).toMatch(/^Off:/);
	});

	it('reads the store reply and drops anything it does not recognise', () => {
		const parsed = parseWatcher({ events: [{ build: 'b', pid: 4, previousExit: 'crash', reason: 'restarted-after-crash', t: 5 }, { reason: 'nonsense', t: 6 }, 'x'], installed: true, label: 'app.margin.store', lastStart: null, logs: '/l', plist: '/p', restartCount: 2, running: true, supported: true });

		expect(parsed?.events).toHaveLength(1);
		expect(parsed?.restartCount).toBe(2);
		expect(parseWatcher({ error: 'nope' })).toBeNull();
		expect(parseWatcher(null)).toBeNull();
	});
});

describe('watcherNote', () => {
	it('says the store stopped only when the watcher had started it, and tells the person how to bring it back', () => {
		expect(watcherNote(false, true)).toMatch(/stopped with it.*press Start on Chat store/);
		expect(watcherNote(false, false)).toBe('Off. The login item is removed.');
		expect(watcherNote(false, false)).not.toMatch(/stopped/);
		expect(watcherNote(true, false)).toMatch(/^On\./);
	});
});
