// What the first-run screens SAY and OFFER, as plain data: view(machineState) -> { title, card?, lines, buttons, rows }.
// Pure (no DOM, no Electron), so a node test can read every word and count every button. firstrun.js only draws it.
// Plain words (docs/plans/zero-setup-first-run.md section 4). Screens 0, A and B are step 4; screen C (progress) and every failure are step 5.
// view(state, { confirmCancel }) also draws the one question the page asks itself: "Stop and delete ...?" (page-local, not a machine state).
'use strict';

(function () {
	const GB = 1024 ** 3;

	/** Decimal gigabytes: "7.2 GB". A big free disk reads as a whole number ("212 GB") when `whole` is set. */
	function gb(bytes, whole = false) {
		const n = bytes / 1e9;

		return whole && n >= 100 ? `${Math.round(n)} GB` : `${n.toFixed(1)} GB`;
	}

	// One true, short line per model, from the catalog (size, memory); never a claim about speed the file sizes do not back.
	const MODEL_LINE = {
		small: 'faster, simpler answers',
		medium: 'a good balance of speed and quality',
		large: 'stronger answers, needs more memory',
		xl: 'the strongest answers, needs a big Mac',
		'qwen3-4b': 'the smallest, for Macs short on memory',
		'qwen3-8b': 'a small step up, still light on memory',
		'qwen3-14b': 'better answers, needs more memory',
		'qwen3-30b': 'strong answers, needs a lot of memory'
	};

	const line = (text, tone = '') => ({ text, tone });
	const button = (label, act, extra = {}) => ({ label, act, primary: false, disabled: false, ...extra });
	const make = (title, over = {}) => ({ title, card: null, lines: [], buttons: [], rows: [], bar: null, dot: '', dotLabel: '', ...over });

	/** What the model brings besides chat (its own files, downloaded and checked with it), or '' when it brings none. */
	function extrasWords(d) {
		const kinds = (d.extras || []).map((x) => x.kind);
		const bytes = (d.extras || []).reduce((sum, x) => sum + x.bytes, 0);
		const parts = [kinds.includes('drafter') ? 'a drafter for faster replies' : '', kinds.includes('vision') ? 'picture reading' : ''].filter(Boolean);

		return parts.length ? `Also brings ${parts.join(' and ')} (${gb(bytes)}, downloaded with it).` : '';
	}

	function suggest(state) {
		const d = state.data;
		const memory = Math.round(d.ramBytes / GB);
		const second = d.summaryId
			? `Plus a ${gb(d.summaryBytes)} helper that writes chat summaries. ${gb(d.totalBytes)} in all; you have ${gb(d.freeDiskBytes, true)} free.`
			: `${d.summarySkipped ? 'The summary model is skipped for now. ' : ''}You have ${gb(d.freeDiskBytes, true)} free.`;

		const brings = extrasWords(d);

		return make('Margin will set up a model for you', {
			card: { label: d.chatLabel, line: d.fitNote ? `${d.chatShown}. ${d.fitNote}` : `${d.chatShown}, a good fit for this Mac's ${memory} GB of memory` },
			lines: [line(second), ...(state.mode === 'change' && brings ? [line(brings)] : [])],
			buttons: [button(`Download ${gb(d.totalBytes)}`, 'start', { primary: true }), button('Choose another', 'chooseAnother')]
		});
	}

	function choose(state) {
		const rows = state.data.rows.map((r) => ({
			label: r.label,
			line: r.enabled && r.band !== 'tight' ? `${r.shown}, ${MODEL_LINE[r.id] || 'a model Margin can run'}` : `${r.shown}. ${r.note}`,
			act: 'pick',
			arg: r.id,
			disabled: !r.enabled
		}));

		rows.push({ label: 'Use a model file I already have', line: 'Pick a file from this Mac.', act: 'pickFile', arg: undefined, disabled: false });

		return make('Choose a model', { rows, buttons: [button('Back', 'back')] });
	}

	function noSpace(state) {
		const d = state.data;
		const need = d.freeDiskBytes + d.needMoreBytes;

		return make('Margin will set up a model for you', {
			lines: [line(`Not enough space. This needs ${gb(need, true)} free and you have ${gb(d.freeDiskBytes, true)}. Free up ${gb(d.needMoreBytes)}, then press Check again.`, 'danger')],
			buttons: [button('Check again', 'checkAgain', { primary: true }), button('Choose another', 'chooseAnother')]
		});
	}

	const BUILDERS = {
		move: () => make('Move Margin to Applications first.', { lines: [line('Margin needs to be in Applications to set itself up.')], buttons: [button('Move to Applications', 'moveToApplications', { primary: true })] }),
		suggest,
		choose,
		'no-space': noSpace,
		unsupported: (s) => make('This Mac is not supported', { lines: [line(s.data.message)] }),
		unreadable: (s) => make('Margin could not read this Mac', { lines: [line(s.data.message)], buttons: [button('Check again', 'checkAgain', { primary: true })] }),
		'too-small': (s) => make('This Mac does not have enough memory', {
			lines: [line(`Margin's models need more than the ${Math.round(s.data.ramBytes / GB)} GB this Mac has. You can still use a model file you already have.`)],
			buttons: [button('Use a model file I already have', 'pickFile', { primary: true }), button('Check again', 'checkAgain')]
		}),
		preparing: () => make('Getting ready', { lines: [line('This takes a moment.')] })
	};

	// ---- step 5: screen C and every failure -------------------------------------------------------------------------------------------

	/** A size a person can read: "7.2 GB", "850 MB". */
	function size(bytes) {
		// 999.6 MB rounds to 1000 MB: say it in the next unit up instead
		if (bytes >= 1e9 || Math.round(bytes / 1e6) >= 1000) return `${(bytes / 1e9).toFixed(1)} GB`;
		if (bytes >= 1e6 || Math.round(bytes / 1e3) >= 1000) return `${Math.round(bytes / 1e6)} MB`;

		return `${Math.round(bytes / 1e3)} KB`;
	}

	const rate = (bytesPerSecond) => `${size(bytesPerSecond)}/s`;

	function timeLeft(seconds) {
		if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '';
		if (seconds < 60) return 'less than a minute left';
		const minutes = Math.round(seconds / 60);

		if (minutes < 90) return `about ${minutes} minute${minutes === 1 ? '' : 's'} left`;

		return `about ${Math.round(minutes / 60)} hours left`;
	}

	/** The bar: a 0..1 value (clamped) and the words a screen reader says for it. */
	function bar(d) {
		const value = d.totalBytes > 0 ? Math.min(1, Math.max(0, d.doneBytes / d.totalBytes)) : 0;

		return { value, text: `${Math.round(value * 100)} percent, ${size(d.doneBytes)} of ${size(d.totalBytes)}` };
	}
	const stepOf = (d, what) => (d.steps === 2 ? `Step ${d.step} of 2: ${what}` : what);
	const what = (d) => (d.role === 'summary' ? 'Downloading the summary helper' : `Downloading ${d.label || 'your model'}`);
	/** The button that leaves a download: the chat model is cancelled (after a question), the summary helper is skipped. */
	const leave = (d) => (d.role === 'summary' ? button('Skip for now', 'skip') : button('Cancel', 'cancel', { confirm: true }));

	function progress(state) {
		const d = state.data;

		if (d.paused) {
			return make('Download paused', {
				lines: [line(`${size(d.doneBytes)} of ${size(d.totalBytes)} saved. It carries on where it stopped.`)],
				bar: bar(d),
				buttons: [button('Resume', 'resume', { primary: true }), leave(d)]
			});
		}
		const detail = [`${size(d.doneBytes)} of ${size(d.totalBytes)}`, d.bytesPerSecond > 0 ? rate(d.bytesPerSecond) : '', timeLeft(d.secondsLeft)].filter(Boolean).join(', ');

		return make(stepOf(d, what(d)), { lines: [line(detail)], bar: bar(d), buttons: [button('Pause', 'pause'), leave(d)] });
	}

	const checking = (state) => make('Checking the download', { lines: [line('Making sure the file is complete and unchanged.')], bar: bar(state.data) });

	function lowDisk(state) {
		const d = state.data;

		return make('Download paused', {
			lines: [line(`${size(d.doneBytes)} of ${size(d.totalBytes)} saved. Your Mac ran low on space. Free up 2 GB, then resume.`, 'danger')],
			bar: bar(d),
			dot: 'paused',
			dotLabel: 'Download paused',
			buttons: [button('Resume', 'resume', { primary: true }), leave(d)]
		});
	}

	const TRY_OR_FILE = [button('Try again', 'start', { primary: true }), button('Use a model file I already have', 'pickFile')];
	const FAILED = {
		offline: () => make('No internet connection', { lines: [line("Margin can't reach the internet to download the model.", 'danger')], dot: 'failed', buttons: TRY_OR_FILE }),
		'line-cut': (d) => make('The download stopped', { lines: [line(`The download stopped at ${size(d.doneBytes)}. Nothing is lost.`, 'danger')], dot: 'failed', buttons: [button('Resume', 'resume', { primary: true })] }),
		checksum: () => make('The download did not match', { lines: [line('The downloaded file did not match, so it was thrown away.', 'danger')], dot: 'failed', buttons: [button('Download again', 'start', { primary: true })] }),
		disk: () => make('Not enough space', { lines: [line('Your Mac ran low on space. Free up 2 GB, then try again.', 'danger')], dot: 'failed', buttons: [button('Try again', 'start', { primary: true })] }),
		other: () => make('The download did not finish', { lines: [line('Something went wrong with the download. Please try again.', 'danger')], dot: 'failed', buttons: TRY_OR_FILE })
	};

	FAILED.gone = () => make('The model file is gone', { lines: [line('Margin could not find the model file it set up. Download it again, or choose another model.', 'danger')], dot: 'failed', buttons: [button('Download again', 'start', { primary: true }), button('Choose another model', 'chooseAnother')] });

	const failed = (state) => (FAILED[state.data.kind] || FAILED.other)(state.data);

	const summaryFailed = () => make('The summary helper did not download', { lines: [line('Margin will use the chat model for summaries.')], buttons: [button('Continue', 'continue', { primary: true })] });

	const starting = (state) => make('Starting the model', {
		lines: [line('Loading it into memory. This can take a minute.'), line(`${state.data.waitedSeconds} second${state.data.waitedSeconds === 1 ? '' : 's'} so far.`)],
		dot: 'starting'
	});

	/** Another program holds what the model needs: the store and the app say so in their own words; here it is said in plain ones. */
	const FOREIGN = /something else is answering|not the chat model/i;

	function modelFailed(state) {
		const reason = String(state.data.reason || '');
		const why = FOREIGN.test(reason)
			? 'Another program on this Mac is using what the model needs, so Margin left it alone. Close that program, then press Try again.'
			: reason ? 'Margin could not start it. The log has the details.' : 'Your Mac may be short on memory.';

		return make('The model did not start', {
			lines: [line(why, 'danger')],
			dot: 'failed',
			dotLabel: 'The model did not start',
			buttons: [button('Try again', 'tryAgain', { primary: true }), button('Choose a smaller model', 'chooseSmaller'), button('Open the log', 'openLog')]
		});
	}

	const ready = () => make('Your model is ready', { lines: [line('Opening the chat.')], dot: 'ok' });

	/** From Models: the model is on this Mac and checked, but not in use. Nothing was started or switched; the current model keeps working. */
	const changeReady = (state) => make(`${state.data.label} is ready`, {
		lines: [line('It is installed but not in use yet. The model you are using keeps working until you choose this one.')],
		dot: 'ok',
		buttons: [button('Use this model', 'useModel', { primary: true }), button('Not now', 'notNow')]
	});

	Object.assign(BUILDERS, { progress, checking, 'low-disk': lowDisk, failed, 'summary-failed': summaryFailed, starting, 'model-failed': modelFailed, ready, 'change-ready': changeReady });

	/** The question Cancel asks once. Delete cancels; "Keep downloading" is answered by the page itself. */
	function confirmView(state) {
		return make(`Stop and delete the ${size(state.data.doneBytes)} downloaded so far?`, { buttons: [button('Delete', 'cancel', { danger: true, testid: 'delete' }), button('Keep downloading', 'keep', { primary: true })] });
	}

	/** Anything the machine has no words for yet: one calm line and no button (no stubs). */
	const HOLDING = () => make('Setting up your model', { lines: [line('Margin is working on it.')] });

	/** What a screen reader says for each dot (a builder may override it with a more exact one). */
	const DOT_LABEL = { failed: 'The download failed', paused: 'Download paused', starting: 'Starting', ok: 'Ready' };

	function view(state, opts = {}) {
		const built = opts.confirmCancel && state.actions.includes('cancel') ? confirmView(state) : (BUILDERS[state.screen] || HOLDING)(state);
		// from Models a model is never a file the person picks (that would name it in server.env): no row or button for it
		const v = state.mode === 'change' ? { ...built, rows: built.rows.filter((r) => r.act !== 'pickFile'), buttons: built.buttons.filter((b) => b.act !== 'pickFile') } : built;

		return v.dot && !v.dotLabel ? { ...v, dotLabel: DOT_LABEL[v.dot] || '' } : v;
	}

	const api = { view, gb, size, rate, timeLeft };

	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else globalThis.FirstRunCopy = api;
})();
