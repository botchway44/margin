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
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

/**
 * The store's environment: everything that could reach outside the temp folder is pointed inside it or turned off.
 * - MARGIN_DATA_DIR: data_dir() can never be ~/.margin
 * - MARGIN_KEYCHAIN=memory: the Google tokens live in memory, never the person's macOS Keychain
 * - MARGIN_WATCHER_*: the LaunchAgent (login item) routes write a plist in the temp folder and call a fake launchctl
 * - MARGIN_NO_NOTIFY: no desktop notification
 */
function throwawayEnv(dir: string, port: number): NodeJS.ProcessEnv {
	const agents = join(dir, 'LaunchAgents');
	const launchctl = join(dir, 'fake-launchctl.sh');

	mkdirSync(agents);
	writeFileSync(launchctl, '#!/bin/sh\nexit 3\n'); // 3: "no such service", which is what launchctl says for a job that is not loaded
	chmodSync(launchctl, 0o755);

	return {
		...process.env,
		MARGIN_DATA_DIR: dir,
		MARGIN_KEYCHAIN: 'memory',
		MARGIN_NO_NOTIFY: '1',
		MARGIN_WATCHER_DIR: agents,
		MARGIN_WATCHER_LABEL: `app.margin.test.${port}`,
		MARGIN_WATCHER_LAUNCHCTL: launchctl
	};
}

export default async function setup(): Promise<() => Promise<void>> {
	const dir = mkdtempSync(join(tmpdir(), 'margin-client-store-'));
	const port = await freePort();
	const at = (name: string) => join(dir, name);
	const child = spawn(
		'uv',
		['run', '-q', 'chatstore', '--port', String(port), '--db', at('chats.db'), '--schedule-dir', at('schedule'), '--no-sandbox', '--no-schedule', '--prefs-file', at('prefs.json'), '--log-dir', at('logs'), '--notebook-dir', at('notebooks'), '--chats-dir', at('chats'), '--notes-dir', at('notes'), '--episodes-dir', at('episodes'), '--summarizer-file', at('summarizer.json'), '--workspace-file', at('workspace.json'), '--memory-dir', at('memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:1'],
		{ cwd: STORE_DIR, detached: true, env: throwawayEnv(dir, port), stdio: 'ignore' }
	);

	try {
		await waitUntilUp(port, child);
	} catch (error) {
		await stop(child, dir);

		throw error;
	}

	process.env.MARGIN_TEST_STORE_PORT = String(port);

	return () => stop(child, dir);
}

/** Kills the store's process group (uv and the python it runs), by the pid this file started: never by name. Waits for the exit before the folder goes. */
async function stop(child: ChildProcess, dir: string): Promise<void> {
	delete process.env.MARGIN_TEST_STORE_PORT;

	if (child.pid !== undefined && child.exitCode === null) {
		const exited = new Promise<void>((done) => child.once('exit', () => done()));

		try {
			process.kill(-child.pid);
		} catch {
			// already gone
		}

		const timer = setTimeout(() => {
			try {
				if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
			} catch {
				// gone
			}
		}, 5000);

		await exited;
		clearTimeout(timer);
	}

	rmSync(dir, { force: true, recursive: true });
}
