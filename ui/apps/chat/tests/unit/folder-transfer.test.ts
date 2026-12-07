import { describeTransfer, filesWrittenBy, parseTransferArgument } from '#lib/utils/folder-transfer.ts';
import { describe, expect, it } from 'vitest';

const call = (name: string, args: object) => JSON.stringify([{ function: { arguments: JSON.stringify(args), name }, id: 'c', type: 'function' }]);

describe('filesWrittenBy', () => {
	it('lists the files write_file and edit_file wrote inside the folder, once each, in order', () => {
		const messages = [
			{ toolCalls: call('write_file', { content: 'x', path: '/w/old/a.py' }) },
			{ toolCalls: call('edit_file', { edits: [], path: 'b.py' }) }, // relative: in the folder
			{ toolCalls: call('write_file', { content: 'y', path: '/w/old/a.py' }) }, // again: still once
			{ toolCalls: call('write_file', { content: 'z', path: '/w/old/sub/c.txt' }) }
		];

		expect(filesWrittenBy(messages, '/w/old')).toEqual(['/w/old/a.py', '/w/old/b.py', '/w/old/sub/c.txt']);
	});

	it('leaves out files written elsewhere, reads, shell commands and broken calls', () => {
		const messages = [
			{ toolCalls: call('write_file', { content: 'x', path: '/etc/passwd' }) },
			{ toolCalls: call('write_file', { content: 'x', path: '/w/other/z.py' }) },
			{ toolCalls: call('write_file', { content: 'x', path: '/w/old/../other/z.py' }) },
			{ toolCalls: call('read_file', { path: '/w/old/a.py' }) },
			{ toolCalls: call('exec_shell_command', { command: 'echo hi > /w/old/made.txt' }) },
			{ toolCalls: 'not json' },
			{ toolCalls: JSON.stringify([{ function: { arguments: 'not json', name: 'write_file' } }]) },
			{ toolCalls: call('write_file', { content: 'x' }) },
			{}
		];

		expect(filesWrittenBy(messages, '/w/old')).toEqual([]);
	});

	it('does not count a folder that only starts with the same letters', () => {
		expect(filesWrittenBy([{ toolCalls: call('write_file', { content: '', path: '/w/old-stuff/a.py' }) }], '/w/old')).toEqual([]);
	});
});

describe('parseTransferArgument', () => {
	it('reads the name and a trailing all', () => {
		expect(parseTransferArgument('Github/my-project')).toEqual({ all: false, text: 'Github/my-project' });
		expect(parseTransferArgument('  Github/my-project  all ')).toEqual({ all: true, text: 'Github/my-project' });
		expect(parseTransferArgument('~/My Folder/all')).toEqual({ all: false, text: '~/My Folder/all' }); // a folder called all is not the keyword
		expect(parseTransferArgument('')).toEqual({ all: false, text: '' });
	});
});

describe('describeTransfer', () => {
	it('says what was done and what was left alone', () => {
		expect(describeTransfer('move', '/t', ['a.py', 'b.py'], [])).toBe('Moved 2 files to /t: a.py, b.py.');
		expect(describeTransfer('copy', '/t', ['a.py'], [{ file: 'b.py', reason: 'already exists in the new folder' }])).toBe(
			'Copied 1 file to /t: a.py. Left alone: b.py (already exists in the new folder).'
		);
		expect(describeTransfer('move', '/t', [], [])).toBe('Switched to /t. No files to move.');
		expect(describeTransfer('copy', '/t', Array.from({ length: 9 }, (_, i) => `f${i}`), [])).toContain('and 3 more');
	});
});
