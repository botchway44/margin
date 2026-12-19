// The modules the CLI reuses must load in plain Node, with no UI toolchain (C-436, the agent-core-cli plan (not in this repo) section 1b).
// Each module is bundled by esbuild with every package left external, so the bundle's import list is exactly what a
// plain Node process would need: only `node:` built-ins are allowed (no .svelte file, no UI library, no SvelteKit).
// Then the bundle is loaded by a real `node` child process.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const APP_ROOT = resolve(__dirname, '../..');
const LIB = resolve(APP_ROOT, 'src/lib');
/** The 17 modules of section 1b that must stay Node-importable (by their app paths), plus the core's index and the harness. */
const MODULES: string[] = [
	'utils/prompt-parts.ts',
	'utils/pins-block.ts',
	'utils/loop-guard.ts',
	'utils/token-scale.ts',
	'utils/tool-approval.ts',
	'utils/connector-permissions.ts',
	'utils/compaction-setting.ts',
	'utils/pin-auto.ts',
	'utils/midrun-record.ts',
	'utils/compaction.ts',
	'utils/context-fit.ts',
	'utils/midrun-compaction.ts',
	'utils/memory-budget.ts',
	'utils/search-chats.ts',
	'utils/notebook-tool.ts',
	'utils/request-shape.ts',
	'utils/incomplete-tool-calls.ts'
].map((p) => join(LIB, p));
const HARNESS = resolve(APP_ROOT, '../../lib/harness/src/index.ts');
/** The agent core (ui/lib/agent-core): most of the 17 now live here and their old paths re-export it. The app reaches it by this alias. */
const AGENT_CORE = resolve(APP_ROOT, '../../lib/agent-core/src/index.ts');
const outDir = mkdtempSync(join(tmpdir(), 'agent-core-import-'));

afterAll(() => rmSync(outDir, { force: true, recursive: true }));

async function bundle(entry: string, name: string): Promise<{ file: string; externals: string[] }> {
	const file = join(outDir, `${name}.mjs`);
	const result = await build({
		absWorkingDir: APP_ROOT,
		// the app reaches the core by this name (vite.config.ts, tsconfig.json); everything else bare stays external and is reported
		alias: { '@margin/agent-core': AGENT_CORE },
		bundle: true,
		entryPoints: [entry],
		format: 'esm',
		logLevel: 'silent',
		metafile: true,
		outfile: file,
		packages: 'external',
		platform: 'node'
	});
	const externals: string[] = [];

	for (const output of Object.values(result.metafile.outputs)) {
		for (const imp of output.imports) {
			if (imp.external) externals.push(imp.path);
		}
	}

	return { externals, file };
}

describe('Node-importable modules', () => {
	const entries: [string, string][] = [...MODULES, AGENT_CORE, HARNESS].map((p) => [
		p.replace(`${resolve(APP_ROOT, '../..')}/`, ''),
		p
	]);

	it.each(entries)('%s imports nothing but node built-ins', async (label, entry) => {
		const { externals } = await bundle(entry, label.replace(/[^a-z0-9]+/gi, '_'));

		expect(externals.filter((p) => !p.startsWith('node:'))).toEqual([]);
	});

	it.each(entries)('%s loads in a plain node process', async (label, entry) => {
		const { file } = await bundle(entry, `run_${label.replace(/[^a-z0-9]+/gi, '_')}`);

		// a throw at load time (a missing global, `$state is not defined`, ...) makes node exit non-zero
		expect(() =>
			execFileSync(
				process.execPath,
				['--input-type=module', '-e', `await import(${JSON.stringify(`file://${file}`)})`],
				{ stdio: 'pipe' }
			)
		).not.toThrow();
	});

	it('the guard can fail: a bare package import is reported by name', async () => {
		const probe = join(outDir, 'probe-package.ts');

		writeFileSync(probe, "import 'svelte';\nexport const probe = 1;\n");

		const { externals } = await bundle(probe, 'positive_control_package');

		expect(externals).toContain('svelte');
	});

	it('the guard can fail: a module that reaches a barrel dies on the .svelte files behind it', async () => {
		// formatters.ts imports the constants barrel and re-exports the UI library: it must not pass, and for that reason
		await expect(
			bundle(join(LIB, 'utils/formatters.ts'), 'positive_control_barrel')
		).rejects.toThrow(/No loader is configured for "\.svelte" files/);
	});
});
