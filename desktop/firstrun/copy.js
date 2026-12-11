// What the first-run screens SAY and OFFER, as plain data: view(machineState) -> { title, card?, lines, buttons, rows }.
// Pure (no DOM, no Electron), so a node test can read every word and count every button. firstrun.js only draws it.
// Plain words (docs/plans/zero-setup-first-run.md section 4). Screens 0, A and B are here (step 4). The progress and failure screens
// are step 5: until they exist the page says one calm line and shows NO button (no stubs).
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
	const make = (title, over = {}) => ({ title, card: null, lines: [], buttons: [], rows: [], ...over });

	function suggest(state) {
		const d = state.data;
		const memory = Math.round(d.ramBytes / GB);
		const second = d.summaryId
			? `Plus a ${gb(d.summaryBytes)} helper that writes chat summaries. ${gb(d.totalBytes)} in all; you have ${gb(d.freeDiskBytes, true)} free.`
			: `${d.summarySkipped ? 'The summary model is skipped for now. ' : ''}You have ${gb(d.freeDiskBytes, true)} free.`;

		return make('Margin will set up a model for you', {
			card: { label: d.chatLabel, line: `${d.chatShown}, a good fit for this Mac's ${memory} GB of memory` },
			lines: [line(second)],
			buttons: [button(`Download ${gb(d.totalBytes)}`, 'start', { primary: true }), button('Choose another', 'chooseAnother')]
		});
	}

	function choose(state) {
		const rows = state.data.rows.map((r) => ({
			label: r.label,
			line: r.enabled ? `${r.shown}, ${MODEL_LINE[r.id] || 'a model Margin can run'}` : `${r.shown}. ${r.note}`,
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

	/** Screens 4 and 5 will fill in: for now a calm line and no button, so nothing on the page does nothing. */
	const HOLDING = () => make('Setting up your model', { lines: [line('Margin is working on it.')] });

	function view(state) {
		return (BUILDERS[state.screen] || HOLDING)(state);
	}

	const api = { view, gb };

	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else globalThis.FirstRunCopy = api;
})();
