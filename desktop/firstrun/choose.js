// Pure helpers for the first-run model chooser: no Electron, no network, no clock.
// The catalog is ONE file (store/src/chatstore/model_catalog.json) that the store's model_catalog.py reads too,
// so both languages answer the same for the same Mac (a test runs both against a table of machines).
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const GB = 1024 ** 3;
const MARGIN = 2e9; // decimal 2 GB kept free on top of what is downloaded, so the numbers equal the plan's examples
const LADDER = ['small', 'medium', 'large', 'xl']; // tiers that can be the default chat model, smallest first
const SUMMARY_MIN_RAM = 16 * GB;
// Under this much memory the chat weights, the summary weights and the two context caches must all fit in the 55% the chat model is held to
// (macOS lets the GPU wire only about two thirds of a small Mac's memory). From here up the GPU limit leaves room, so the plain rule applies.
const SUMMARY_TIGHT_RAM = 20 * GB;
const CACHE_ALLOWANCE = 2e9; // decimal bytes for the two context caches; file sizes are decimal bytes, memory is GiB bytes, both compared as plain bytes
const TIGHT_SHARE = 0.7; // a model plus its cache allowance may use up to this share of memory and still be chosen, with a warning (docs/plans/change-model.md 3.4)
const TIGHT_WORDS = 'Tight: replies may be slow';
const UNREADABLE = "Margin could not read this Mac's memory, disk or chip, so it cannot suggest a model.";
const UNSUPPORTED = 'Margin needs a Mac with Apple silicon (M1 or newer). Intel Macs are not supported.';

/** Where the catalog file lives: beside the store source in a checkout, under the app's resources when packaged. */
function catalogPath() {
	const candidates = [path.join(__dirname, '..', '..', 'store', 'src', 'chatstore', 'model_catalog.json')];
	if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'margin', 'store', 'src', 'chatstore', 'model_catalog.json'));
	return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function load() {
	const data = JSON.parse(fs.readFileSync(catalogPath(), 'utf8'));
	return data.entries.map((r) => {
		const bytes = r.files.reduce((sum, f) => sum + f.bytes, 0);
		// the model's own drafter and vision file are downloaded and checked WITH it: they count in the download and in the disk check, never in the fit rule (which is about the model)
		const downloadBytes = bytes + (r.drafter ? r.drafter.bytes : 0) + (r.vision ? r.vision.bytes : 0);

		return { ...r, bytes, downloadBytes, shown: `${(bytes / 1e9).toFixed(1)} GB` };
	});
}

const CATALOG = load();

function entryById(id) {
	return CATALOG.find((e) => e.id === id) || null;
}

/** True when the model fits in 55% of the available RAM. */
function fits(entry, ramBytes) {
	return entry.bytes <= 0.55 * ramBytes;
}

/**
 * 'good' (at most 55% of memory: the only band that can be suggested), 'tight' (with the cache allowance at most 70%: can be chosen, replies may be slow) or 'too-big'.
 * The Python twin is fit_band in store/src/chatstore/model_catalog.py; a test runs both against one table of machines.
 */
function fitBand(entry, ramBytes) {
	if (fits(entry, ramBytes)) return 'good';

	return entry.bytes + CACHE_ALLOWANCE <= TIGHT_SHARE * ramBytes ? 'tight' : 'too-big';
}

/** The band of a size in bytes (the switch knows the file's bytes, not a catalog entry). */
function bandOf(sizeBytes, ramBytes) {
	return fitBand({ bytes: sizeBytes }, ramBytes);
}

/** True when there is room for what is still to download plus the 2 GB margin, accounting for bytes already downloaded. */
function hasRoom(entry, freeDiskBytes, alreadyHaveBytes = 0) {
	return freeDiskBytes >= ((entry.downloadBytes ?? entry.bytes) - alreadyHaveBytes) + MARGIN;
}

/** Context window to use for a given amount of RAM. */
function contextFor(ramBytes) {
	if (ramBytes < 12 * GB) return 8192;
	if (ramBytes < 20 * GB) return 16384;
	return 32768;
}

/**
 * The summary helper is offered from 16 GB, and not when the chat model is the small one (two models would not fit).
 * Under 20 GB it is offered only when chat weights + summary weights + a 2 GB cache allowance fit in 55% of memory: a 16 GB Mac keeps the chat model alone.
 */
function wantsSummary(ramBytes, pick, helper) {
	if (ramBytes < SUMMARY_MIN_RAM || pick.tier === 'small') return false;
	if (ramBytes >= SUMMARY_TIGHT_RAM) return true;
	return Boolean(helper) && pick.bytes + helper.bytes + CACHE_ALLOWANCE <= 0.55 * ramBytes;
}

/** A usable measurement: a finite number, above zero for memory, zero or more for free disk. Never guessed. */
function reading(value, allowZero) {
	return typeof value === 'number' && Number.isFinite(value) && (allowZero ? value >= 0 : value > 0);
}

/**
 * Choose the best model for this machine.
 * Returns { pick, summary, summarySkipped, reason, needMore, message }:
 * pick is a catalog entry or null; summary is the helper model or null; summarySkipped is true when the helper would
 * be offered but there is no disk for it; reason is 'ok' | 'disk' | 'no-room' | 'too-small' | 'unsupported' | 'unreadable';
 * needMore is bytes to free (only for 'no-room'): the suggested model plus the helper plus the margin, less the free disk.
 * A missing, NaN or negative memory or disk reading, or an unknown arch, is refused ('unreadable'), never guessed.
 * @param {{ ramBytes?: number, freeDiskBytes?: number, haveBytes?: Record<string, number>, arch?: string }} [input]
 */
function choose({ ramBytes, freeDiskBytes, haveBytes = {}, arch } = {}) {
	const none = { pick: null, summary: null, summarySkipped: false, needMore: 0, message: '' };
	if (!reading(ramBytes, false) || !reading(freeDiskBytes, true) || typeof arch !== 'string' || arch === '') {
		return { ...none, reason: 'unreadable', message: UNREADABLE };
	}
	if (arch !== 'arm64') return { ...none, reason: 'unsupported', message: UNSUPPORTED };

	const ladder = LADDER.flatMap((tier) => CATALOG.filter((e) => e.tier === tier));
	const candidates = ladder.filter((e) => fits(e, ramBytes));
	if (!candidates.length) return { ...none, reason: 'too-small' };

	const helper = CATALOG.find((e) => e.role === 'summary') || null;
	const remaining = (e) => (e.downloadBytes ?? e.bytes) - (haveBytes[e.id] || 0);
	const roomy = candidates.filter((e) => hasRoom(e, freeDiskBytes, haveBytes[e.id] || 0));
	if (!roomy.length) {
		const want = candidates[candidates.length - 1];
		const total = remaining(want) + (helper && wantsSummary(ramBytes, want, helper) ? remaining(helper) : 0) + MARGIN;
		return { ...none, reason: 'no-room', needMore: Math.max(0, Math.round(total - freeDiskBytes)) };
	}

	const pick = roomy[roomy.length - 1];
	const offered = helper !== null && wantsSummary(ramBytes, pick, helper);
	const both = offered && freeDiskBytes >= remaining(pick) + remaining(helper) + MARGIN;
	return {
		pick,
		summary: both ? helper : null,
		summarySkipped: offered && !both,
		reason: pick === candidates[candidates.length - 1] ? 'ok' : 'disk',
		needMore: 0,
		message: '',
	};
}

module.exports = { CATALOG, GB, MARGIN, TIGHT_WORDS, bandOf, entryById, fits, fitBand, hasRoom, contextFor, wantsSummary, choose };
