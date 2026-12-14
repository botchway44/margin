// Stop drops the message queued while the run was going: the next message starts a new flow, and the old one is not re-sent.

import { FakeChatDb } from './helpers/fake-chat-db';
import { describe, expect, it, vi } from 'vitest';

const db = new FakeChatDb();

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: new Proxy(
		{},
		{ get: (_t, name: string) => (db.service as Record<string, unknown>)[name] }
	)
}));

import { ChatService } from '#lib/services/chat.service.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';

describe('Stop', () => {
	it('clears the steering message queued during the run', async () => {
		vi.spyOn(ChatService, 'cancelServerStream').mockResolvedValue();
		agenticStore.injectSteeringMessage('conv-stop', 'wait, do this instead');
		expect(agenticStore.hasPendingSteeringMessage('conv-stop')).toBe(true);

		await chatStore.stopGenerationForChat('conv-stop');

		expect(agenticStore.hasPendingSteeringMessage('conv-stop')).toBe(false);
	});
});
