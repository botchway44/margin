import { SETTINGS_KEYS, SETTINGS_REGISTRY } from '#lib/constants/index.ts';
import {
	FENCE_ALWAYS_LABEL,
	FENCE_NOTE,
	FENCE_ONCE_LABEL,
	FENCE_REJECT_LABEL,
	FENCE_UNFENCED_LABELS,
	FENCE_UNFENCED_QUESTION,
	fenceModelText,
	fenceNoteFor,
	fenceOutsideQuestion,
	fenceSettingsLine} from '#lib/utils/fence-words.ts';
import { describe, expect, it } from 'vitest';

describe('fence words', () => {
	it('asks one question about the folder', () => {
		expect(fenceOutsideQuestion('~/Projects/site')).toBe(
			'Let this command change files in ~/Projects/site?'
		);
		expect([FENCE_ONCE_LABEL, FENCE_ALWAYS_LABEL, FENCE_REJECT_LABEL]).toEqual([
			'Allow once',
			'Always allow for this project',
			'Reject'
		]);
	});

	it('gives the model the refused path and tells it not to work around the fence', () => {
		const text = fenceModelText('/Users/me/x.txt');

		expect(text).toContain(
			"Margin's fence refused part of this command (Operation not permitted outside this chat's folders: /Users/me/x.txt)."
		);
		expect(text).toContain('Do not try another way around it.');
		expect(text).toContain('Ask the person to attach the folder if it is needed.');
		// no file named: the hint about the setting appears here, and never for a refused file (D1: a switch would weaken the fence for a file)
		expect(fenceModelText(undefined)).toContain('Settings > Tools > This is my own Mac');
		expect(fenceModelText(undefined)).toContain('no file was named');
		expect(fenceModelText('/Users/me/x.txt')).not.toContain('This is my own Mac');
		expect(fenceModelText('/Users/me/x.txt')).toContain('attach the folder');
	});

	it('shows the note only for a result the fence refused', () => {
		expect(fenceNoteFor(fenceModelText(undefined))).toBe(FENCE_NOTE);
		expect(fenceNoteFor('hello\n[exit code 0]')).toBeUndefined();
		expect(FENCE_NOTE).toBe(
			"Stopped by Margin's fence: this command tried to change or read something outside this chat's folders."
		);
	});

	it('words the not-fenced prompt and the settings line for both cases', () => {
		expect(FENCE_UNFENCED_QUESTION).toBe('Run this command? It is not fenced on this Mac.');
		expect(FENCE_UNFENCED_LABELS).toEqual(['Run once', 'Reject']);
		expect(fenceSettingsLine(true)).toBe(
			"Shell commands run inside a fence: they can change only this chat's folders."
		);
		expect(fenceSettingsLine(false)).toBe(
			'Shell commands are not fenced on this Mac, so Margin asks before each one.'
		);
	});

	it('leaves the fence line out of the fixed help of Approve tool calls (it is added live, see fence-state-line.test.ts)', () => {
		const help = SETTINGS_REGISTRY.flatMap((section) => section.settings).find(
			(entry) => entry.key === SETTINGS_KEYS.TOOL_APPROVAL
		);

		expect(help && 'help' in help ? help.help : '').not.toContain(fenceSettingsLine(true));
	});

	it('uses no jargon', () => {
		const all = [
			FENCE_NOTE,
			fenceModelText('/a'),
			fenceSettingsLine(true),
			fenceSettingsLine(false),
			FENCE_UNFENCED_QUESTION
		].join(' ');

		expect(all).not.toMatch(/sandbox|sbpl|seatbelt/i);
	});
});
