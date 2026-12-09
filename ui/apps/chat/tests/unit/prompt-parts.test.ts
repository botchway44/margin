import { joinNoteParts, promptNoteParts } from '#lib/utils/prompt-parts.ts';
import { describe, expect, it } from 'vitest';

const base = { fallback: 'PRINCIPLES', folder: 'FOLDER', google: 'SOURCES', jobConnectors: 'JOBS', learning: 'MEMORY', ownSystem: false, pinned: 'PINNED' };

describe('the notes of the system message, as labelled parts', () => {
	it('come in the order the request has always had, and join to the same text', () => {
		const parts = promptNoteParts(base);

		expect(parts.map((p) => p.key)).toEqual(['principles', 'memory', 'folder', 'sources', 'pinned', 'jobs']);
		// the old code: [own ? '' : fallback, learning, workspaceText(), google, pinned, jobConnectors].filter(Boolean).join('\n\n')
		expect(joinNoteParts(parts)).toBe(['PRINCIPLES', 'MEMORY', 'FOLDER', 'SOURCES', 'PINNED', 'JOBS'].join('\n\n'));
	});

	it('leave the default principles out when the person wrote their own system message', () => {
		expect(promptNoteParts({ ...base, ownSystem: true }).map((p) => p.key)).not.toContain('principles');
	});

	it('leave out empty parts, so the join has no stray blank lines', () => {
		const parts = promptNoteParts({ ...base, folder: '', google: '', jobConnectors: '' });

		expect(parts.map((p) => p.key)).toEqual(['principles', 'memory', 'pinned']);
		expect(joinNoteParts(parts)).toBe('PRINCIPLES\n\nMEMORY\n\nPINNED');
	});

	it('are empty, and join to nothing, when there is nothing', () => {
		const none = { fallback: '', folder: '', google: '', jobConnectors: '', learning: '', ownSystem: false, pinned: '' };

		expect(promptNoteParts(none)).toEqual([]);
		expect(joinNoteParts([])).toBe('');
	});
});
