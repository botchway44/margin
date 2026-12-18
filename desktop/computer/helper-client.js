// Starts Margin Computer (the Swift helper), and talks to it over its Unix socket: one JSON line out, one back.
// The helper is built once by helper/build.sh into ~/.margin/ and is only rebuilt when its source changes
// (a rebuild would make macOS ask for the permissions again).
const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { dataDir } = require('../datadir');

const HOME = process.env.MARGIN_COMPUTER_DIR || dataDir();
const BUILD = path.join(__dirname, 'helper', 'build.sh');

/** What a callback that is not given does: nothing, typed with what the real one is called with. */
/** @type {(message: string) => void} */
const noLog = () => {};

function createHelper({ allowPeers = [process.execPath], allowPid = process.pid, deny = [], denyPrefixes = [], onLog = noLog } = {}) {
	const socketPath = path.join(HOME, 'computer.sock');
	const tokenFile = path.join(HOME, 'computer.token');
	let token = null;
	let child = null;
	let starting = null;

	function build() {
		return new Promise((resolve, reject) => {
			execFile('bash', [BUILD], { env: { ...process.env, MARGIN_COMPUTER_DIR: HOME }, timeout: 300_000 }, (error, stdout, stderr) => {
				if (error) reject(new Error(`could not build the computer-control helper (is Xcode's swiftc installed?): ${String(stderr || error.message).split('\n').slice(-3).join(' ')}`));
				else resolve(stdout.trim().split('\n').pop());
			});
		});
	}

	function request(cmd, args = {}, timeoutMs = 60_000) {
		return new Promise((resolve, reject) => {
			const sock = net.connect(socketPath);
			let data = '';
			const timer = setTimeout(() => {
				sock.destroy();
				reject(new Error(`the helper did not answer ${cmd} in ${timeoutMs / 1000} seconds`));
			}, timeoutMs);

			sock.on('connect', () => sock.write(`${JSON.stringify({ token, cmd, args })}\n`));
			sock.on('data', (chunk) => (data += chunk));
			sock.on('error', (error) => {
				clearTimeout(timer);
				reject(error);
			});
			sock.on('close', () => {
				clearTimeout(timer);
				try {
					resolve(JSON.parse(data));
				} catch {
					reject(new Error('the helper gave no answer'));
				}
			});
		});
	}

	async function alive() {
		if (!token) return false;
		try {
			return (await request('status', {}, 3000)).ok === true;
		} catch {
			return false;
		}
	}

	async function start(extraDeny = deny) {
		if (await alive()) return;
		if (starting) return starting;
		starting = (async () => {
			const app = await build();

			fs.mkdirSync(HOME, { recursive: true });
			token = crypto.randomBytes(24).toString('hex');
			fs.writeFileSync(tokenFile, token, { mode: 0o600 });
			const exe = path.join(app, 'Contents', 'MacOS', 'MarginComputer');
			// The helper's own copy of the process, not `open`: we need its pid to stop it, and it still has its own
			// bundle identity (app.margin.computer), which is what macOS gives the permissions to.
			// `open -g -a` makes macOS treat it as responsible for itself instead of Terminal (see README).
			child = spawn('open', ['-g', '-n', '-W', '-a', app, '--args', '--socket', socketPath, '--token-file', tokenFile, ...allowPeers.flatMap((p) => ['--allow-peer', p]), '--allow-pid', String(allowPid), ...extraDeny.flatMap((b) => ['--deny', b]), ...denyPrefixes.flatMap((b) => ['--deny-prefix', b])], { stdio: 'ignore' });
			child.on('exit', () => (child = null));
			void exe;
			for (let i = 0; i < 60; i++) {
				if (await alive()) {
					fs.rmSync(tokenFile, { force: true }); // the helper has it in memory: nothing else needs to read it from disk
					return;
				}
				await new Promise((r) => setTimeout(r, 250));
			}
			throw new Error('the computer-control helper did not start in 15 seconds');
		})().finally(() => (starting = null));

		return starting;
	}

	/** The helper is launched through `open`, so killing `child` only kills `open`. Its own process is found by the socket it was given and ended. */
	function killProcessBySocket() {
		try {
			const { execFileSync } = require('node:child_process');
			const out = execFileSync('pgrep', ['-f', `--socket ${socketPath}`], { encoding: 'utf8' });

			for (const pid of out.split('\n').map(Number).filter((n) => n > 1 && n !== process.pid)) {
				try {
					process.kill(pid, 'SIGKILL');
				} catch {
					/* gone */
				}
			}
		} catch {
			/* none running (pgrep exits 1 when it finds nothing) */
		}
	}

	async function stop() {
		try {
			if (token) await request('quit', {}, 2000);
		} catch {
			/* already gone */
		}
		killProcessBySocket(); // a helper that refused us never got the quit: end it anyway
		if (child) child.kill();
		child = null;
		token = null;
		fs.rmSync(socketPath, { force: true });
		fs.rmSync(tokenFile, { force: true });
	}

	/** Stops the helper NOW, even in the middle of an action: kills the process itself, not just the wrapper around it. */
	async function kill() {
		try {
			if (token) {
				const { pid } = await request('status', {}, 1500).catch(() => ({}));

				if (pid) process.kill(pid, 'SIGKILL');
			}
		} catch {
			/* already gone */
		}
		killProcessBySocket();
		if (child) child.kill('SIGKILL');
		child = null;
		token = null;
		fs.rmSync(socketPath, { force: true });
		fs.rmSync(tokenFile, { force: true });
	}

	return { kill, request: async (cmd, args, timeoutMs) => (await start(), request(cmd, args, timeoutMs)), start, stop, alive, onLog };
}

module.exports = { createHelper };
