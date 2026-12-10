// Pure helpers for the first-run model chooser: no Electron, no fs, no network, no clock.
'use strict';

const GB = 1024 ** 3;

const CATALOG = [
	{ id: 'small', label: 'Qwen3 4B', bytes: 2497280256, shown: '2.5 GB', context: 8192 },
	{ id: 'medium', label: 'Qwen3 8B', bytes: 5027783488, shown: '5.0 GB', context: 16384 },
	{ id: 'large', label: 'Qwen3 14B', bytes: 9001752960, shown: '9.0 GB', context: 32768 },
	{ id: 'xl', label: 'Qwen3 30B A3B', bytes: 18556685824, shown: '18.6 GB', context: 32768 },
];

/** True when the model fits in 55% of the available RAM. */
function fits(entry, ramBytes) {
	return entry.bytes <= 0.55 * ramBytes;
}

/** True when there is room for the model plus 2 GB of headroom, accounting for bytes already downloaded. */
function hasRoom(entry, freeDiskBytes, alreadyHaveBytes = 0) {
	return freeDiskBytes >= (entry.bytes - alreadyHaveBytes) + 2 * GB;
}

/** Context window to use for a given amount of RAM. */
function contextFor(ramBytes) {
	if (ramBytes < 12 * GB) return 8192;
	if (ramBytes < 20 * GB) return 16384;
	return 32768;
}

/**
 * Choose the best model for this machine.
 * Returns { pick, reason, needMore } where pick is a catalog entry or null,
 * reason is 'ok' | 'disk' | 'no-room' | 'too-small', and needMore is bytes to free (only for 'no-room').
 */
function choose({ ramBytes, freeDiskBytes, haveBytes = {} }) {
	const candidates = CATALOG.filter(e => fits(e, ramBytes));
	const memoryPick = candidates.length ? candidates[candidates.length - 1] : null;
	const roomy = candidates.filter(e => hasRoom(e, freeDiskBytes, haveBytes[e.id] || 0));
	const pick = roomy.length ? roomy[roomy.length - 1] : null;

	if (!candidates.length) {
		return { pick: null, reason: 'too-small', needMore: 0 };
	}

	if (!roomy.length) {
		const smallest = candidates[0];
		const have = haveBytes[smallest.id] || 0;
		const needMore = Math.max(0, (smallest.bytes - have) + 2 * GB - freeDiskBytes);
		return { pick: null, reason: 'no-room', needMore };
	}

	if (pick === memoryPick) {
		return { pick, reason: 'ok', needMore: 0 };
	}

	return { pick, reason: 'disk', needMore: 0 };
}

module.exports = { CATALOG, GB, fits, hasRoom, contextFor, choose };