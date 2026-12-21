import {
	NOT_RECORDED,
	parseAttachments,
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
