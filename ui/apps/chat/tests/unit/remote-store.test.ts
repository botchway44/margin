/**
 * End-to-end: the real DatabaseService against the real chatstore server (SQLite on disk).
 * Starts `chatstore` from ../../../store on a free port. Needs `uv` on PATH.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const STORE_DIR = resolve(__dirname, '../../../../../store');
const dataDir = mkdtempSync(join(tmpdir(), 'chatstore-'));
const dbFile = join(dataDir, 'chats.db');

let server: ChildProcess | null = null;
let port = 0;

function freePort(): Promise<number> {
	return new Promise((done) => {
		const probe = createServer().listen(0, '127.0.0.1', () => {
			const { port: chosen } = probe.address() as { port: number };
			probe.close(() => done(chosen));
		});
	});
}

async function startStore(): Promise<void> {
	const child = server;
	if (!child) return;

	let exited = false;
	let exitOutput = '';
	child.stdout?.setEncoding('utf8');
	child.stderr?.setEncoding('utf8');
	child.stdout?.on('data', (chunk: string) => { exitOutput += chunk; });
	child.stderr?.on('data', (chunk: string) => { exitOutput += chunk; });
	child.once('exit', (code) => {
		exited = true;
		exitOutput += `\nProcess exited with code ${code}`;
	});

	for (let i = 0; i < 200; i++) {
		if (exited) {
			throw new Error(`chatstore exited before becoming healthy:\n${exitOutput}`);
		}
		try {
			if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return;
		} catch {
			/* not up yet */
		}
		await new Promise((wait) => setTimeout(wait, 100));
	}
	throw new Error('chatstore did not start');
}

async function stopStore(): Promise<void> {
	const child = server;
	server = null;
	if (!child) return;
	await new Promise<void>((done) => {
		child.once('exit', () => done());
		child.kill();
	});
}

beforeAll(async () => {
	for (let attempt = 0; attempt < 3; attempt++) {
		port = await freePort();
		vi.stubEnv('VITE_STORE_URL', `http://127.0.0.1:${port}`);
		server = spawn(
			'uv',
			['run', '-q', 'chatstore', '--port', String(port), '--db', dbFile, '--allow-origin', 'http://localhost'],
			{
				cwd: STORE_DIR,
				// a throwaway data folder: every default folder (chats, me, notebooks, episodes, memory, prefs) is inside it, never the real ~/.margin
				env: { ...process.env, MARGIN_DATA_DIR: dataDir, MARGIN_NO_MIGRATE: '1' },
				stdio: 'pipe'
			}
		);
		try {
			await startStore();
			return;
		} catch (err) {
			await stopStore();
			if (attempt === 2) throw err;
			// retry with a new free port
		}
	}
}, 30000);

afterAll(stopStore);

describe('DatabaseService over the chatstore server', () => {
	it('stores a branching conversation and reads it back in order', async () => {
		const { DatabaseService } = await import('#lib/services/database.service.ts');
		const conv = await DatabaseService.createConversation('Learning temperature');
		const root = await DatabaseService.createRootMessage(conv.id);
		const later = Date.now() + 1000; // after the root message, like real chat turns
		const first = await DatabaseService.createMessageBranch(
			{ convId: conv.id, role: 'user', content: 'hello', type: 'text', timestamp: later + 100, parent: root, children: [] } as never,
			root
		);
		const answer = await DatabaseService.createMessageBranch(
			{ convId: conv.id, role: 'assistant', content: 'hi', type: 'text', timestamp: later + 200, parent: first.id, children: [] } as never,
			first.id
		);
		const alternative = await DatabaseService.createMessageBranch(
			{ convId: conv.id, role: 'assistant', content: 'hey', type: 'text', timestamp: later + 300, parent: first.id, children: [] } as never,
			first.id
		);

		const messages = await DatabaseService.getConversationMessages(conv.id);
		expect(messages.map((m) => m.content)).toEqual(['', 'hello', 'hi', 'hey']);
		const parent = await DatabaseService.getConversationMessages(conv.id).then((all) => all.find((m) => m.id === first.id));
		expect(parent?.children).toEqual([answer.id, alternative.id]);

		const all = await DatabaseService.getAllConversations();
		expect(all.some((c) => c.id === conv.id)).toBe(true);
	}, 30000);

	it('keeps everything after the store is stopped and started again', async () => {
		const { DatabaseService } = await import('#lib/services/database.service.ts');
		const conv = await DatabaseService.createConversation('Survives a restart');
		await stopStore();
		await expect(DatabaseService.getConversation(conv.id)).rejects.toThrow(/reach the chat store/);
		await startStore();
		expect((await DatabaseService.getConversation(conv.id))?.name).toBe('Survives a restart');
	}, 30000);

	it('deletes a conversation together with its messages', async () => {
		const { DatabaseService } = await import('#lib/services/database.service.ts');
		const conv = await DatabaseService.createConversation('Delete me');
		await DatabaseService.createRootMessage(conv.id);
		await DatabaseService.deleteConversation(conv.id);
		expect(await DatabaseService.getConversation(conv.id)).toBeUndefined();
		expect(await DatabaseService.getConversationMessages(conv.id)).toEqual([]);
	});
});