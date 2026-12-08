// Runs every real-app spec (desktop/test/*.mjs that launches Electron) one after the other, each in its own process with a
// time limit, and prints one line per spec plus totals. Windows stay off screen (helpers/launch.mjs).
//   node test/helpers/run-all.mjs [--only name,name] [--timeout seconds] [--log folder]
// A spec in SKIP is not run; the reason is printed. Exit 1 if any spec that ran failed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const testDir = path.resolve(import.meta.dirname, '..');
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const timeoutMs = Number(arg('--timeout') ?? 300) * 1000;
const only = arg('--only')?.split(',');
const logDir = arg('--log') ?? fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'margin-specs-'));

/** Specs that cannot run unattended here, and why. */
export const SKIP = {};

const specs = fs.readdirSync(testDir).filter((f) => f.endsWith('.mjs') && /helpers\/launch\.mjs/.test(fs.readFileSync(path.join(testDir, f), 'utf8'))).filter((f) => !only || only.includes(f.replace(/\.mjs$/, ''))).sort();
const rows = [];

for (const f of specs) {
	if (SKIP[f]) { rows.push({ f, status: 'skip', note: SKIP[f], s: 0 }); console.log(`SKIP ${f}: ${SKIP[f]}`); continue; }
	const t0 = Date.now();
	const out = fs.createWriteStream(path.join(logDir, `${f}.log`));
	const child = spawn('node', [path.join(testDir, f)], { cwd: path.resolve(testDir, '..'), stdio: ['ignore', 'pipe', 'pipe'] });

	child.stdout.pipe(out, { end: false });
	child.stderr.pipe(out, { end: false });
	const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
	const code = await new Promise((r) => child.on('exit', (c, sig) => r(sig ? `killed ${sig}` : c)));

	clearTimeout(timer);
	out.end();
	const s = Math.round((Date.now() - t0) / 1000);
	const log = fs.readFileSync(path.join(logDir, `${f}.log`), 'utf8');
	const ok = (log.match(/^ok /gm) ?? []).length;
	const fail = (log.match(/^FAIL /gm) ?? []).length;
	const status = code === 0 ? 'pass' : 'FAIL';

	rows.push({ f, status, ok, fail, s, code });
	console.log(`${status.padEnd(4)} ${f.padEnd(28)} ok=${ok} fail=${fail} exit=${code} ${s}s`);
}
const failed = rows.filter((r) => r.status === 'FAIL');

console.log(`\n${rows.filter((r) => r.status === 'pass').length} passed, ${failed.length} failed, ${rows.filter((r) => r.status === 'skip').length} skipped of ${rows.length}; logs in ${logDir}`);
process.exit(failed.length ? 1 : 0);
