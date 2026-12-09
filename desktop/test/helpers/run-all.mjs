// Runs every real-app spec (desktop/test/*.mjs that starts Electron through helpers/launch.mjs or support/rig.mjs) one after
// the other, each in its own process GROUP with a time limit, and prints one line per spec plus totals. Windows stay off screen
// (helpers/launch.mjs) and nothing touches the live app (helpers/guard.mjs). Each spec runs under ~/.margin-tools/heavy.sh
// (when present) so it takes a heavy-step slot, and when it ends (pass, fail, timeout, ^C) its whole process group is killed by
// PID and checked: no Electron, store or llama-server is left behind.
//   node test/helpers/run-all.mjs [--only name,name] [--timeout seconds] [--log folder] [--list]
// A spec in SKIP is not run; the reason is printed. Exit 1 if any spec that ran failed.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const testDir = path.resolve(import.meta.dirname, '..');
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const timeoutMs = Number(arg('--timeout') ?? 420) * 1000;
const only = arg('--only')?.split(',');
const logDir = arg('--log') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'margin-specs-'));
const heavy = path.join(os.homedir(), '.margin-tools/heavy.sh');

const NEEDS_MODEL = 'needs the real llama-server model loaded (the throwaway stack runs the router with no model)';

/** Specs that cannot run unattended here, and why. */
export const SKIP = {
	'autocompact.mjs': NEEDS_MODEL,
	'browser-model.mjs': NEEDS_MODEL,
	'confine.mjs': NEEDS_MODEL,
	'cycles.mjs': NEEDS_MODEL,
	'e2e.mjs': NEEDS_MODEL,
	'episodes.mjs': NEEDS_MODEL,
	'google-job-model.mjs': NEEDS_MODEL,
	'google-model.mjs': `${NEEDS_MODEL}, and a connected Google account`,
	'home-model.mjs': NEEDS_MODEL,
	'limits.mjs': NEEDS_MODEL,
	'loopguard.mjs': NEEDS_MODEL,
	'notebook-model.mjs': NEEDS_MODEL,
	'pins.mjs': NEEDS_MODEL,
	'privacy.mjs': NEEDS_MODEL,
	'recover.mjs': NEEDS_MODEL,
	'sandbox-model.mjs': `${NEEDS_MODEL}, and the sandbox machine`,
	'schedule-model.mjs': NEEDS_MODEL,
	'toolong.mjs': NEEDS_MODEL,
	'worknotes.mjs': NEEDS_MODEL,
	'summarizer-settings.mjs': 'runs the real Claude CLI (spends Claude usage) and needs the small local summary model downloaded',
	'sandbox-settings.mjs': 'needs the sandbox machine (docker / Lima); the throwaway store runs with --no-sandbox',
	'connectors.mjs': 'written against the LIVE store (:8124) and its Google client; the launcher refuses it by design (owner decision: port to a throwaway store or delete)'
};

/** Specs that legitimately take longer than the default limit (seconds). */
const LONG = { 'skeletons.mjs': 1200 };

const startsApp = (f) => /helpers\/launch\.mjs|support\/rig\.mjs/.test(fs.readFileSync(path.join(testDir, f), 'utf8'));
const specs = fs.readdirSync(testDir).filter((f) => f.endsWith('.mjs') && startsApp(f)).filter((f) => !only || only.includes(f.replace(/\.mjs$/, ''))).sort();

if (process.argv.includes('--list')) {
	for (const f of specs) console.log(SKIP[f] ? `skip ${f}: ${SKIP[f]}` : `run  ${f}`);
	process.exit(0);
}

let current = null;
let currentSeen = new Set();
let stopping = false;
const killGroup = (pid, sig) => { try { process.kill(-pid, sig); } catch { /* already gone */ } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const table = () => execFileSync('ps', ['-axo', 'pid=,ppid=,pgid=']).toString().split('\n').filter(Boolean).map((l) => l.trim().split(/\s+/).map(Number));

/** Every process that belongs to a spec: its process group plus every descendant (Playwright starts Electron in a group of its own). */
function family(root) {
	const rows = table();
	const found = new Set(rows.filter(([, , pg]) => pg === root).map(([p]) => p));

	found.add(root);
	for (let grew = true; grew;) {
		grew = false;
		for (const [p, pp] of rows) if (found.has(pp) && !found.has(p)) { found.add(p); grew = true; }
	}

	return [...found];
}

/** Ends a spec's whole family by PID (never by name), then proves none of it is left. Returns the PIDs that needed a SIGKILL. */
async function reap(root, seen = new Set()) {
	const pids = [...new Set([...family(root), ...seen])].filter((p) => p !== process.pid);
	const signal = (sig) => { killGroup(root, sig); for (const p of pids) try { process.kill(p, sig); } catch { /* gone */ } };

	signal('SIGTERM');
	for (let i = 0; i < 20 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 250));
	const stubborn = pids.filter(alive);

	if (stubborn.length) { signal('SIGKILL'); await new Promise((r) => setTimeout(r, 500)); }

	return stubborn;
}

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { stopping = true; if (current) await reap(current, currentSeen); console.log(`\nstopped by ${sig}`); process.exit(130); });

const rows = [];

for (const f of specs) {
	if (stopping) break;
	if (SKIP[f]) { rows.push({ f, status: 'skip' }); console.log(`SKIP ${f}: ${SKIP[f]}`); continue; }
	const t0 = Date.now();
	const out = fs.openSync(path.join(logDir, `${f}.log`), 'w');
	const cmd = fs.existsSync(heavy) ? [heavy, 'node', path.join(testDir, f)] : ['node', path.join(testDir, f)];
	const child = spawn(cmd[0], cmd.slice(1), { cwd: path.resolve(testDir, '..'), stdio: ['ignore', out, out], detached: true });

	current = child.pid;
	currentSeen = new Set([child.pid]);
	const poll = setInterval(() => { try { for (const p of family(child.pid)) currentSeen.add(p); } catch { /* ps hiccup */ } }, 1000); // remember Electron, the store and the model server by PID while they run
	let timedOut = false;
	const timer = setTimeout(() => { timedOut = true; killGroup(child.pid, 'SIGTERM'); }, arg('--timeout') ? timeoutMs : (LONG[f] ?? 0) * 1000 || timeoutMs);
	const code = await new Promise((r) => child.on('exit', (c, sig) => r(sig ? `killed ${sig}` : c)));

	clearTimeout(timer);
	clearInterval(poll);
	const left = await reap(child.pid, currentSeen);

	current = null;
	fs.closeSync(out);
	const s = Math.round((Date.now() - t0) / 1000);
	const log = fs.readFileSync(path.join(logDir, `${f}.log`), 'utf8');
	const ok = (log.match(/^ok /gm) ?? []).length;
	const fail = (log.match(/^FAIL /gm) ?? []).length;
	const status = code === 0 && !timedOut ? 'pass' : 'FAIL';

	rows.push({ f, status, ok, fail, s, code, left: left.length });
	console.log(`${status.padEnd(4)} ${f.padEnd(28)} ok=${ok} fail=${fail} exit=${timedOut ? 'timeout' : code} ${s}s${left.length ? ` LEFTOVER ${left.length} killed` : ''}`);
}
const failed = rows.filter((r) => r.status === 'FAIL');

console.log(`\n${rows.filter((r) => r.status === 'pass').length} passed, ${failed.length} failed, ${rows.filter((r) => r.status === 'skip').length} skipped of ${rows.length}; logs in ${logDir}`);
process.exit(failed.length ? 1 : 0);
