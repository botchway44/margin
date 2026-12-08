// Proof for C-73: runs ONE spec while sampling every 100 ms which windows of the test Electron are on an active display and
// which app is frontmost, then prints the numbers. Exit 1 if a test window was ever on a display or the frontmost app changed.
//   node test/helpers/prove-quiet.mjs <spec.mjs> [--visible]    (--visible is the positive control: it MUST fail)
// A test window counts only if it is the spec's own process tree, so the owner's apps and other builders' runs never count.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const spec = process.argv[2];
const visible = process.argv.includes('--visible');
const dir = path.resolve(import.meta.dirname, '../..');
const bin = '/tmp/margin-watch-windows';

if (!fs.existsSync(bin)) {
	const r = spawnSync('swiftc', ['-O', path.join(import.meta.dirname, 'watch-windows.swift'), '-o', bin], { stdio: 'inherit' });

	if (r.status !== 0) process.exit(2);
}
const run = spawn('node', [path.join(dir, 'test', spec)], { cwd: dir, stdio: 'inherit', env: { ...process.env, ...(visible ? { MARGIN_TEST_VISIBLE: '1' } : {}) } });
const watcher = spawn(bin, [String(run.pid), '100'], { stdio: ['ignore', 'pipe', 'inherit'] });
const samples = [];
let buf = '';

watcher.stdout.on('data', (d) => {
	buf += d;
	const lines = buf.split('\n');

	buf = lines.pop();
	for (const l of lines) try { samples.push(JSON.parse(l)); } catch { /* partial */ }
});
const code = await new Promise((r) => run.on('exit', r));

await new Promise((r) => setTimeout(r, 400));
watcher.kill();
const during = samples.filter((s) => s.windows > 0);
const maxOn = Math.max(0, ...samples.map((s) => s.onDisplay));
const frontSamples = samples.filter((s) => s.frontIsTest).length;
const fronts = [...new Set(samples.map((s) => s.front))];
const frames = [...new Set(during.flatMap((s) => s.frames.map((f) => f.join(','))))].slice(0, 6);

console.log(`\nprove-quiet ${spec}${visible ? ' (VISIBLE control)' : ''}: spec exit ${code}; ${samples.length} samples, ${during.length} with a test window`);
console.log(`  most test windows on an active display at once: ${maxOn}`);
console.log(`  samples where the test app was the frontmost app: ${frontSamples} (frontmost apps seen: ${fronts.join(' | ')})`);
console.log(`  test window frames seen (x,y,w,h): ${frames.join('  ')}`);
const quiet = maxOn === 0 && frontSamples === 0;

console.log(`  RESULT: ${quiet ? 'QUIET (no test window on a display, never frontmost)' : 'NOT QUIET'}`);
process.exit(quiet ? 0 : 1);
