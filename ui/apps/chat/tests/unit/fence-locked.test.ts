import { parseGuardAnswer } from '#lib/services/folder-guard.ts';
import { fenceCard } from '#lib/utils/fence-words.ts';
import { describe, expect, it } from 'vitest';

const answer = (paths: object[]) => parseGuardAnswer({ paths, verdict: 'ask' });

describe('a folder the fence never opens', () => {
	it('the mark from the store is kept', () => {
		expect(
			answer([{ dir: '/Users/a', locked: true, path: '/Users/a/n.txt' }])?.paths[0].locked
		).toBe(true);
		expect(answer([{ dir: '/tmp/x', path: '/tmp/x/n.txt' }])?.paths[0]).not.toHaveProperty(
			'locked'
		);
	});

	it('is not offered as a change: the card says a command can only read there', () => {
		const card = fenceCard({ dirs: ['/Users/a'], lockedDirs: ['/Users/a'] });

		expect(card.question).toBe('Run this command? It can only read in /Users/a.');
		expect(card.note).toContain('Margin never lets a command change files there');
		expect(card.once).toBe('Run, read only');
		expect(card.remember).toBe(false); // the store refuses to keep such a folder
	});

	it('asks about the other folder when there is one, and still names the locked one', () => {
		const card = fenceCard({ dirs: ['/Users/a', '/tmp/x'], lockedDirs: ['/Users/a'] });

		expect(card.question).toBe('Let this command change files in /tmp/x?');
		expect(card.note).toContain('/Users/a');
		expect(card.once).toBe('Allow once');
		expect(card.remember).toBe(true);
	});

	it('an ordinary folder is asked as before', () => {
		expect(fenceCard({ dirs: ['/tmp/x'] })).toEqual({
			note: '',
			once: 'Allow once',
			question: 'Let this command change files in /tmp/x?',
			remember: true
		});
	});
});
