#!/usr/bin/env node

/**
 * Splits client test files into batches and runs them sequentially with fresh browser instances.
 * 
 * Usage:
 *   node scripts/client-batches.mjs --list    Print batches without running tests
 *   node scripts/client-batches.mjs           Run tests in batches
 */

import { readdirSync, statSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const appRoot = join(scriptDir, '..');

/**
 * Splits an array of files into batches of at most 'size' files each.
 * Returns arrays in stable sorted order.
 * 
 * @param {string[]} files - Array of file paths
 * @param {number} size - Maximum number of files per batch (default: 20)
 * @returns {string[][]} Array of batches, each containing up to 'size' file paths
 * @throws {Error} If size is less than 1
 */
export function splitIntoBatches(files, size = 20) {
	if (size < 1) {
		throw new Error('Batch size must be at least 1');
	}

	if (files.length === 0) {
		return [];
	}

	// Sort files to ensure stable order
	const sorted = [...files].sort();
	const batches = [];

	for (let i = 0; i < sorted.length; i += size) {
		batches.push(sorted.slice(i, i + size));
	}

	return batches;
}

/**
 * Recursively lists all test files in a directory matching *.svelte.test.ts or *.spec.ts
 *
 * @param {string} dir - Directory to search, relative to the app root (ui/apps/chat)
 * @returns {string[]} Sorted array of paths relative to the app root
 */
export function listClientTests(dir) {
	const root = join(appRoot, dir);
	/** @type {string[]} */
	const results = [];

	/** @param {string} currentDir */
	function walk(currentDir) {
		const entries = readdirSync(currentDir);

		for (const entry of entries) {
			const fullPath = join(currentDir, entry);
			const stats = statSync(fullPath);

			if (stats.isDirectory()) {
				walk(fullPath);
			} else if (entry.endsWith('.svelte.test.ts') || entry.endsWith('.spec.ts')) {
				results.push(relative(appRoot, fullPath).split(sep).join('/'));
			}
		}
	}

	walk(root);
	return results.sort();
}

/**
 * Runs a single batch of tests
 * 
 * @param {string[]} files - Array of file paths to test
 * @returns {Promise<number>} Exit code from vitest
 */
function runBatch(files) {
	return new Promise((resolve, reject) => {
		const child = spawn('npx', ['vitest', 'run', '--project=client', ...files], {
			stdio: 'inherit',
			cwd: appRoot
		});

		child.on('close', (code) => {
			resolve(code ?? 1);
		});

		child.on('error', (error) => {
			reject(error);
		});
	});
}

/**
 * Main execution
 */
async function main() {
	const args = process.argv.slice(2);
	const listOnly = args.includes('--list');

	// List test files
	const testDir = 'tests/client';
	const files = listClientTests(testDir);

	if (files.length === 0) {
		console.error(`No test files found in ${testDir}`);
		process.exit(1);
	}

	// Split into batches
	const batches = splitIntoBatches(files, 20);

	if (listOnly) {
		// Print batches without running
		for (let i = 0; i < batches.length; i++) {
			const batch = batches[i];
			console.log(batch.join(' '));
		}
		process.exit(0);
	}

	// Run batches sequentially
	console.log(`Running ${files.length} test files in ${batches.length} batches\n`);

	for (let i = 0; i < batches.length; i++) {
		const batch = batches[i];
		console.log(`batch ${i + 1} of ${batches.length}`);

		const exitCode = await runBatch(batch);

		if (exitCode !== 0) {
			console.error(`\nBatch ${i + 1} failed with exit code ${exitCode}`);
			process.exit(exitCode);
		}
	}

	console.log(`\n✓ All ${batches.length} batches completed successfully`);
}

// Run main if this is the entry point
function isMainModule() {
	if (!process.argv[1]) return false;

	try {
		const invoked = realpathSync(process.argv[1]);
		const self = realpathSync(fileURLToPath(import.meta.url));
		return invoked === self;
	} catch {
		return false;
	}
}

if (isMainModule()) {
	main().catch((error) => {
		console.error('Error:', error);
		process.exit(1);
	});
}