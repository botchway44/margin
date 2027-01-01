import {
	dropId,
	dropRow,
	fetchDropFile,
	isDropId,
	locateDropFile,
	NOT_RECORDED,
	parseAttachments,
	parseDropId,
	whereText
} from '#lib/services/chat-attachments.service.ts';
import type { ChatUploadedFile } from '#lib/types/index.ts';
import { originOf } from '#lib/utils/attachment-origin.ts';
import { parseFilesToMessageExtras } from '#lib/utils/convert-files-to-extra.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllGlobals();
});

const file = new File(['abc'], 'a.txt', { type: 'text/plain' });

describe('originOf', () => {
	it('is undefined in a plain browser: no bridge, no path', () => {
		vi.stubGlobal('window', {});
		expect(originOf(file)).toBeUndefined();
	});

	it('is the path the desktop bridge gives', () => {
		vi.stubGlobal('window', { desktop: { files: { pathOf: () => '/Users/me/Documents/a.txt' } } });
		expect(originOf(file)).toBe('/Users/me/Documents/a.txt');
	});

	it('is undefined for an empty answer, a relative path, a too long path, a non-string or a bridge that throws', () => {
		for (const answer of ['', 'a.txt', `/${'x'.repeat(1001)}`, 5, null]) {
			vi.stubGlobal('window', { desktop: { files: { pathOf: () => answer } } });
			expect(originOf(file), String(answer)).toBeUndefined();
		}

		vi.stubGlobal('window', {
			desktop: {
				files: {
					pathOf: () => {
						throw new Error('no');
					}
				}
			}
		});
		expect(originOf(file)).toBeUndefined();
	});
});

describe('parseAttachments', () => {
	it('reads rows, keeps a recorded origin and folder, and says null when there is none', () => {
		const rows = parseAttachments({
			files: [
				{
					folder: 'School',
					index: 0,
					messageId: 'm1',
					name: 'a.txt',
					origin: '~/School/a.txt',
					size: 3,
					type: 'TEXT',
					when: 5
				},
				{
					folder: 'stale',
					index: 1,
					messageId: 'm1',
					name: 'b.png',
					origin: null,
					size: 9,
					type: 'IMAGE',
					when: 5
				}
			]
		});

		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({ folder: 'School', origin: '~/School/a.txt' });
		expect(rows[1]).toMatchObject({ folder: null, origin: null });
		expect(whereText(rows[0])).toBe('~/School/a.txt');
		expect(whereText(rows[1])).toBe(NOT_RECORDED);
	});

	it('drops rows that are not rows and answers nothing for a body with no list', () => {
		expect(
			parseAttachments({
				files: [
					null,
					4,
					'x',
					{},
					{ name: 'a', type: 'TEXT' },
					{ messageId: 'm', name: 'ok', type: 'TEXT' }
				]
			}).map((r) => r.name)
		).toEqual(['ok']);
		expect(parseAttachments(null)).toEqual([]);
		expect(parseAttachments({ files: 'x' })).toEqual([]);
	});
});

describe('the origin kept with an attachment', () => {
	it('is added to the attachment when the file had one, and left out when it had none', async () => {
		const base: ChatUploadedFile = {
			file,
			id: '1',
			name: 'a.png',
			preview: 'data:image/png;base64,AAAA',
			size: 3,
			type: 'image/png'
		};
		const kept = await parseFilesToMessageExtras([
			{ ...base, origin: '/Users/me/a.png' },
			{ ...base, id: '2', name: 'b.png' }
		]);

		expect(kept.extras).toHaveLength(2);
		expect(kept.extras[0]).toMatchObject({ name: 'a.png', origin: '/Users/me/a.png' });
		expect('origin' in kept.extras[1]).toBe(false);
	});
});

describe('the tab of a dropped file', () => {
	const row = { folder: 'School', index: 1, messageId: 'm-1', name: 'Notes.MD', origin: '~/School/Notes.MD', size: 5, type: 'TEXT', when: 7 };

	it('is built and taken apart strictly', () => {
		expect(dropId('c1', 'm-1', 1)).toBe('@drop/c1/m-1/1');
		expect(parseDropId('@drop/c1/m-1/1')).toEqual({ chat: 'c1', index: 1, messageId: 'm-1' });
		expect(isDropId('@drop/c1/m-1/1')).toBe(true);
		expect(isDropId('@root/c1/m-1/1')).toBe(false);

		for (const bad of ['@drop/c1/m-1/', '@drop/c1/m.1/1', '@drop/c1/m-1/1/', '@drop/c1/m-1/+1', '@drop/c1/m-1/1e2', `@drop/c1/${'m'.repeat(101)}/1`, `@drop/${'c'.repeat(81)}/m/1`, '@drop/c1/m%2F1/1', '@drop/c1/m-1/12345'])
			expect(parseDropId(bad), bad).toBeNull();
	});

	it('gives the viewer a row: the kind from the name (a picture by its type), the shown path as its label, never as a place to read', () => {
		expect(dropRow('c1', row)).toMatchObject({ kind: 'document', name: 'Notes.MD', path: '@drop/c1/m-1/1', rel: '~/School/Notes.MD', size: 5 });
		expect(dropRow('c1', { ...row, name: 'x.py' }).kind).toBe('code');
		expect(dropRow('c1', { ...row, name: 'photo', type: 'IMAGE' }).kind).toBe('image');
		expect(dropRow('c1', { ...row, name: 'blob.bin', origin: null }).rel).toBe('blob.bin');
		expect(dropRow('c1', { ...row, name: 'blob.bin' }).kind).toBe('other');
	});

	it('is read through the store route with the page token in a header only, and refuses an id of another shape without a call', async () => {
		const seen: { url: string; token: string | null }[] = [];

		vi.stubGlobal('fetch', async (input: string, init?: { headers?: Record<string, string> }) => {
			if (new URL(input).pathname === '/api/ui-token') return new Response(JSON.stringify({ token: 'tok' }));

			seen.push({ token: init?.headers?.['x-margin-ui'] ?? null, url: input });

			return new Response('x');
		});

		await fetchDropFile('@drop/c1/m-1/1', AbortSignal.timeout(2000));
		expect(seen).toHaveLength(1);
		expect(new URL(seen[0].url).pathname).toBe('/api/chats/c1/attachments/m-1/1');
		expect(new URL(seen[0].url).search).toBe('');
		expect(seen[0].token).toBe('tok');
		await expect(fetchDropFile('@drop/c1/../1', AbortSignal.timeout(2000))).rejects.toThrow();
		expect(seen).toHaveLength(1);
	});

	it('is found in the chat list: a missing message is null, a store that did not answer is undefined', async () => {
		let answer = () => new Response(JSON.stringify({ files: [row] }));

		vi.stubGlobal('fetch', async (input: string) => (new URL(input).pathname === '/api/ui-token' ? new Response(JSON.stringify({ token: 't' })) : answer()));
		expect((await locateDropFile('@drop/c1/m-1/1'))?.name).toBe('Notes.MD');
		expect(await locateDropFile('@drop/c1/m-1/2')).toBeNull();
		expect(await locateDropFile('@drop/c1/other/1')).toBeNull();
		answer = () => new Response('{}', { status: 500 });
		expect(await locateDropFile('@drop/c1/m-1/1')).toBeUndefined();
	});
});
