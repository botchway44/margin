/**
 * Vitest globalSetup for the `client` project: a REAL chat store (SQLite, FTS) on a free port with a temp data dir,
 * started for the run and killed after it (C-138).
 *
 * Why: DatabaseService, the groups, the import and search_chats tests talk to the store's HTTP API, and `afterEach` in
 * them deletes every chat. Before this they went to whatever answered on :8124 (the person's live store, or nothing,
 * which is why they failed on a clean checkout). Now they never reach :8124: vitest-setup-client.ts rewrites the
 * store URL to same-origin `/__store`, and the Vite server of the client project proxies it to this store.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const STORE_DIR = resolve(import.meta.dirname, '../../../../../../store');

function freePort(): Promise<number> {
	return new Promise((done, fail) => {
		const probe = createServer();

		probe.once('error', fail);
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();

			probe.close(() => (address && typeof address === 'object' ? done(address.port) : fail(new Error('no port'))));
		});
	});
}

async function waitUntilUp(port: number, child: ChildProcess): Promise<void> {
	for (let attempt = 0; attempt < 240; attempt++) {
		if (child.exitCode !== null) throw new Error(`the throwaway chat store exited with ${child.exitCode}`);

		try {
			if ((await fetch(`http://127.0.0.1:${port}/api/groups`)).ok) return;
		} catch {
			// not listening yet
		}

		await new Promise((wait) => setTimeout(wait, 250));
	}

	throw new Error('the throwaway chat store did not come up in 60s');
}

export default async function setup(): Promise<() => void> {
	const dir = mkdtempSync(join(tmpdir(), 'margin-client-store-'));
	const port = await freePort();
	const at = (name: string) => join(dir, name);
	const child = spawn(
		'uv',
		['run', '-q', 'chatstore', '--port', String(port), '--db', at('chats.db'), '--schedule-dir', at('schedule'), '--no-sandbox', '--prefs-file', at('prefs.json'), '--log-dir', at('logs'), '--notebook-dir', at('notebooks'), '--chats-dir', at('chats'), '--notes-dir', at('notes'), '--episodes-dir', at('episodes'), '--summarizer-file', at('summarizer.json'), '--workspace-file', at('workspace.json'), '--memory-dir', at('memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:1'],
		{ cwd: STORE_DIR, detached: true, stdio: 'ignore' }
	);

	try {
		await waitUntilUp(port, child);
	} catch (error) {
		stop(child, dir);

		throw error;
	}

	process.env.MARGIN_TEST_STORE_PORT = String(port);

	return () => stop(child, dir);
}

/** Kills the store's process group (uv and the python it runs), by the pid this file started: never by name. */
function stop(child: ChildProcess, dir: string): void {
	delete process.env.MARGIN_TEST_STORE_PORT;

	if (child.pid !== undefined) {
		try {
			process.kill(-child.pid);
		} catch {
			// already gone
		}
	}

	rmSync(dir, { force: true, recursive: true });
}
