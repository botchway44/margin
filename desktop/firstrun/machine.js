// The first-run state machine: a PURE function. What this Mac can handle (probe), what the store says about the downloads (store), and what the
// person and the app have done so far (ui) go in; the screen to show, its numbers and the actions that are allowed come out.
// No Electron, no network, no clock, no files: docs/plans/zero-setup-first-run.md sections 4 and 9 (step 3), C-90.
//
// Screens: move, unsupported, unreadable, too-small, no-space, preparing, suggest (plan screen A), choose (B), progress (C, step 1 or 2),
// checking, low-disk, failed (kind: offline | line-cut | checksum | disk | gone | other), summary-failed, starting, model-failed, ready.
// Decisions made here that the plan leaves open:
//   - The model is started when the chat model is `done` AND the summary helper has settled (done, or the person pressed Continue after it
//     failed or was skipped), so the first start already uses both files (run.sh reads SUMMARY_FILE at start). Skip and Pause on the summary step
//     never block the chat for long: Skip for now settles it at once.
//   - `autoResume` is true once, on the first look after the app opened, when an item is paused (the store gives a killed download back as paused).
'use strict';

const choose = require('./choose');

const { CATALOG, MARGIN, wantsSummary } = choose;

const LOW_DISK_WORDS = 'almost out of space'; // the store's own sentence for a download it paused for room (downloads_items.py WORDS["low-disk"])
const ACTIVE = ['queued', 'downloading', 'paused', 'checking'];

const rowsFor = (probe) =>
	CATALOG.filter((e) => e.role === 'chat').map((e) => {
		const room = choose.hasRoom(e, probe.freeDiskBytes);
		const band = choose.fitBand(e, probe.ramBytes);
		const note = band === 'too-big' ? 'Needs more memory than this Mac has.' : !room ? 'Not enough free space for this one.' : band === 'tight' ? choose.TIGHT_WORDS : '';

		return { id: e.id, label: e.label, shown: e.shown, tier: e.tier, band, enabled: band !== 'too-big' && room, note };
	});

/** What screen A offers when a given chat model is picked on screen B (the summary helper follows the same rules as the default). */
function suggestionFor(entry, probe) {
	const helper = CATALOG.find((e) => e.role === 'summary') || null;
	const offered = helper !== null && wantsSummary(probe.ramBytes, entry, helper);
	const both = offered && probe.freeDiskBytes >= entry.bytes + helper.bytes + MARGIN;

	return { chat: entry, summary: both ? helper : null, summarySkipped: offered && !both };
}

const suggestData = (s, probe) => ({
	band: choose.fitBand(s.chat, probe.ramBytes),
	fitNote: choose.fitBand(s.chat, probe.ramBytes) === 'tight' ? choose.TIGHT_WORDS : '',
	chatId: s.chat.id,
	chatLabel: s.chat.label,
	chatShown: s.chat.shown,
	summaryId: s.summary ? s.summary.id : null,
	summarySkipped: s.summarySkipped,
	chatBytes: s.chat.bytes,
	summaryBytes: s.summary ? s.summary.bytes : 0,
	totalBytes: s.chat.bytes + (s.summary ? s.summary.bytes : 0),
	freeDiskBytes: probe.freeDiskBytes,
	ramBytes: probe.ramBytes
});

/** Why a failed chat download failed, from the store's own plain words. */
function failureKind(message) {
	const text = String(message || '');
	if (/internet connection/i.test(text)) return 'offline';
	if (/incomplete|connection dropped/i.test(text)) return 'line-cut';
	if (/did not match|larger than expected/i.test(text)) return 'checksum';
	if (/free space|room on this computer/i.test(text)) return 'disk';
	if (/model file is gone/i.test(text)) return 'gone'; // a finished download whose file was deleted or moved (the store's own sentence, downloads_items.py WORDS["gone"])

	return 'other';
}

const FAILED_ACTIONS = { offline: ['start', 'pickFile'], 'line-cut': ['resume'], checksum: ['start'], disk: ['start'], other: ['start', 'pickFile'], gone: ['start', 'chooseAnother'] };

const result = (screen, extra = {}) => ({ screen, data: {}, actions: [], wantsModel: false, autoResume: false, ...extra });

/** The numbers screen C shows for an item. */
function progressData(item, role, steps) {
	const entry = CATALOG.find((e) => e.id === item.id);

	return { step: role === 'summary' ? 2 : 1, steps, role, id: item.id, label: entry ? entry.label : '', doneBytes: item.doneBytes, totalBytes: item.totalBytes, bytesPerSecond: item.bytesPerSecond, secondsLeft: item.secondsLeft };
}

/** Screen C for the chat or the summary item, whichever is the one in progress. `item` is the store's status object for it. */
function progressScreen(item, role, steps) {
	const data = progressData(item, role, steps);
	const lowDisk = item.state === 'paused' && String(item.message).includes(LOW_DISK_WORDS);
	const paused = item.state === 'paused';

	if (item.state === 'checking') return result('checking', { data, actions: role === 'summary' ? ['skip'] : [] });
	if (lowDisk) return result('low-disk', { data, actions: role === 'summary' ? ['resume', 'skip'] : ['resume', 'cancel'] });
	if (paused) return result('progress', { data: { ...data, paused: true }, actions: role === 'summary' ? ['resume', 'skip'] : ['resume', 'cancel'] });

	return result('progress', { data: { ...data, paused: false }, actions: role === 'summary' ? ['pause', 'skip'] : ['pause', 'cancel'] });
}

/** The screen for "nothing is downloading": A (the suggestion), B (the list), or why there is no suggestion. */
/** @param {{ ramBytes: number, freeDiskBytes: number, arch: string }} probe @param {{ view: string, picked?: string | null }} ui */
function choosing(probe, ui) {
	const picked = ui.picked ? CATALOG.find((e) => e.id === ui.picked && e.role === 'chat') : null;
	const picks = choose.choose({ ramBytes: probe.ramBytes, freeDiskBytes: probe.freeDiskBytes, arch: probe.arch });

	if (ui.view === 'choose' && (picks.pick || picks.reason === 'no-room' || picks.reason === 'too-small')) {
		return result('choose', { data: { rows: rowsFor(probe), pickedId: picked ? picked.id : null }, actions: ['pick', 'pickFile', 'back'] });
	}
	if (picked) {
		const room = choose.hasRoom(picked, probe.freeDiskBytes);

		if (choose.fitBand(picked, probe.ramBytes) !== 'too-big' && room) {
			return result('suggest', { data: suggestData(suggestionFor(picked, probe), probe), actions: ['start', 'chooseAnother'] });
		}
	}
	if (picks.reason === 'unreadable') return result('unreadable', { data: { message: picks.message }, actions: ['checkAgain'] });
	if (picks.reason === 'unsupported') return result('unsupported', { data: { message: picks.message } });
	if (picks.reason === 'too-small') return result('too-small', { data: { ramBytes: probe.ramBytes }, actions: ['pickFile', 'checkAgain'] });
	if (picks.reason === 'no-room') return result('no-space', { data: { needMoreBytes: picks.needMore, freeDiskBytes: probe.freeDiskBytes }, actions: ['checkAgain', 'chooseAnother'] });

	return result('suggest', { data: suggestData({ chat: picks.pick, summary: picks.summary, summarySkipped: picks.summarySkipped }, probe), actions: ['start', 'chooseAnother'] });
}

/** The screen once the chat model is on disk: wait out the summary step, then the model starts and the chat opens. */
function afterChat(store, ui) {
	const summary = store.summary || null;
	const steps = summary && summary.state !== 'cancelled' ? 2 : 1;

	if (summary && ACTIVE.includes(summary.state)) return progressScreen(summary, 'summary', 2);
	if (summary && ['failed', 'skipped'].includes(summary.state) && !ui.summaryAck) {
		return result('summary-failed', { data: { role: 'summary', state: summary.state, message: summary.message, steps }, actions: ['continue', 'resume'] });
	}
	if (ui.modelHealth === 'up') return result('ready', { data: { steps } });
	if (ui.modelFailed) return result('model-failed', { data: { waitedSeconds: ui.modelWaitedSeconds || 0, timeoutSeconds: ui.modelTimeoutSeconds || 0, reason: ui.modelReason || '' }, actions: ['tryAgain', 'chooseSmaller', 'openLog'] });

	return result('starting', { data: { waitedSeconds: ui.modelWaitedSeconds || 0, steps }, wantsModel: true });
}

/**
 * describe({ probe, store, ui }) -> { screen, data, actions, wantsModel, autoResume }
 *  probe  { ramBytes, freeDiskBytes, arch, chip }
 *  store  the body of GET /api/downloads/status, or null when the store does not answer
 *  ui     { inApplications = true, view = 'suggest' | 'choose', picked, summaryAck, modelHealth = 'up' | 'alive' | 'down',
 *           modelFailed, modelReason (why the model could not be started, in words), modelWaitedSeconds, modelTimeoutSeconds, launchResumed }
 */
function describe({ probe, store, ui = {} }) {
	/** @type {{ inApplications: boolean, view: string, picked?: string | null, summaryAck?: boolean, modelHealth?: string, modelFailed?: boolean, modelReason?: string, modelWaitedSeconds?: number, modelTimeoutSeconds?: number, launchResumed?: boolean }} */
	const state = { inApplications: true, view: 'suggest', ...ui };

	if (!state.inApplications) return result('move', { actions: ['moveToApplications'] });
	const verdict = choose.choose({ ramBytes: probe.ramBytes, freeDiskBytes: probe.freeDiskBytes, arch: probe.arch });

	if (verdict.reason === 'unsupported') return result('unsupported', { data: { message: verdict.message } });
	if (!store) return result('preparing');

	const chat = store;
	const hasSummaryItem = Boolean(store.summary);
	const steps = hasSummaryItem && store.summary.state !== 'cancelled' ? 2 : 1;
	const auto = (screen) => ({ ...screen, autoResume: !state.launchResumed && (store.state === 'paused' || (store.state === 'done' && store.summary && store.summary.state === 'paused')) && screen.screen !== 'low-disk' });

	if (chat.state === 'done') {
		// "Choose a smaller model" after the model did not start: the list, then a suggestion for the picked one, while the old file stays
		if (state.view === 'choose' || (state.picked && state.picked !== chat.id)) return choosing(probe, state);

		return auto(afterChat(store, state));
	}
	if (['queued', 'downloading', 'paused', 'checking'].includes(chat.state)) return auto(progressScreen(chat, 'chat', steps));
	if (chat.state === 'failed') {
		const kind = failureKind(chat.message);

		// "Choose another model" after the file was found gone: the list, then a suggestion for the picked one (like "Choose a smaller model" after a model that did not start)
		if (kind === 'gone' && (state.view === 'choose' || state.picked)) return choosing(probe, state);

		return result('failed', { data: { kind, message: chat.message, doneBytes: chat.doneBytes, totalBytes: chat.totalBytes, id: chat.id, summaryId: hasSummaryItem ? store.summary.id : null }, actions: FAILED_ACTIONS[kind] });
	}

	// idle or cancelled: nothing is downloading, so the person chooses
	return choosing(probe, state);
}

module.exports = { describe, failureKind, suggestionFor, rowsFor, LOW_DISK_WORDS };
