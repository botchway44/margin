// The folder a dropped file came from (`origin`) is for the Files panel only: the request the model gets never carries it (C-498).
import { MessageRole, MessageType } from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import type { DatabaseMessage, DatabaseMessageExtra } from '#lib/types/index.ts';
import { describe, expect, it } from 'vitest';

const ORIGIN = '/Users/someone/Documents/School/essay.txt';
const extra = [{ content: 'the essay text', name: 'essay.txt', origin: ORIGIN, type: 'TEXT' }] as unknown as DatabaseMessageExtra[];
const message = { children: [], content: 'read this', convId: 'c', extra, id: 'm', parent: null, role: MessageRole.USER, timestamp: 0, type: MessageType.TEXT } as DatabaseMessage;

describe('a message with a dropped file, as the request carries it', () => {
	it('has the file text but never the folder it came from', async () => {
		const api = await ChatService.convertDbMessageToApiChatMessageData(message, {});
		const sent = JSON.stringify(api);

		expect(sent).toContain('the essay text');
		expect(sent).not.toContain('/Users/someone');
		expect(sent).not.toContain('origin');
	});
});
