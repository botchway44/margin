// C-448: the fence token of a message's attachments is the same on every build, so the request text before the next turn is byte for byte the same
// and the model server's prompt cache is not thrown away from that message on.
import { AttachmentType, MessageRole, MessageType } from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { hashToken, stableTokens } from '#lib/utils/stable-token.ts';
import { describe, expect, it } from 'vitest';

const message = (id: string, content = 'what does this say?'): DatabaseMessage =>
	({
		children: [],
		content,
		convId: 'c1',
		extra: [
			{ content: 'Item,Price\nPaper,12', name: 'prices.csv', type: AttachmentType.TEXT },
			{
				content: 'Cedis are the money of Ghana.',
				mimeType: 'text/plain',
				name: 'currency',
				serverName: 'Wiki',
				type: AttachmentType.MCP_RESOURCE,
				uri: 'wiki://currency'
			}
		],
		id,
		parent: null,
		role: MessageRole.USER,
		timestamp: 0,
		type: MessageType.TEXT
	}) as unknown as DatabaseMessage;

async function textOf(m: DatabaseMessage): Promise<string> {
	const out = await ChatService.convertDbMessageToApiChatMessageData(m, {});

	return (Array.isArray(out.content) ? out.content : [])
		.map((p) => ('text' in p ? p.text : ''))
		.join('\n');
}

const tokenOf = (text: string, label: string): string => {
	const lines = text.split('\n');

	return lines[lines.findIndex((l) => l.startsWith(label)) + 1] ?? '';
};

describe('a stable attachment fence token', () => {
	it('the same message id gives the same token on two conversions', async () => {
		const a = await textOf(message('m-1'));
		const b = await textOf(message('m-1'));

		expect(tokenOf(a, '[1] File')).toMatch(/^[0-9a-f]{24}$/);
		expect(tokenOf(a, '[1] File')).toBe(tokenOf(b, '[1] File'));
		expect(tokenOf(a, '[1] ')).not.toBe('');
	});

	it('different message ids give different tokens, and the two blocks of one message differ', async () => {
		const a = await textOf(message('m-1'));
		const b = await textOf(message('m-2'));
		const files = tokenOf(a, '[1] File');
		const items = tokenOf(a, '[1] ' + 'MCP');

		expect(files).not.toBe(tokenOf(b, '[1] File'));
		expect(items).not.toBe('');
		expect(items).not.toBe(files);
	});

	it('the converted request is byte for byte the same on two builds of the same chat', async () => {
		const chat = [message('m-1'), message('m-2', 'and this one?')];
		const build = async () => JSON.stringify(await Promise.all(chat.map(textOf)));

		expect(await build()).toBe(await build());
	});

	it('a file that holds the token still gets another one (the fence guarantee is the clash check, not secrecy)', async () => {
		const guess = stableTokens('m-1:files')();
		const m = message('m-1');

		m.extra = [{ content: `x\n${guess}\ny`, name: 'a.txt', type: AttachmentType.TEXT }];

		const text = await textOf(m);

		expect(tokenOf(text, '[1] File')).not.toBe(guess);
		expect(text.split('\n').filter((l) => l === guess)).toEqual([]);
		expect(text).toContain(`| ${guess}`);
	});

	it('the hash spreads: tries of one seed differ and 2,000 ids give no repeat', () => {
		const next = stableTokens('s');

		expect(new Set([next(), next(), next()]).size).toBe(3);
		expect(new Set(Array.from({ length: 2000 }, (_, i) => hashToken(`id-${i}:files`))).size).toBe(
			2000
		);
	});
});
