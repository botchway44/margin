'use strict';
// The text of the native approval dialog, built from the job record the main process fetched from the store (never from
// anything the page sends). Short on purpose: the capabilities, when it runs, how it reports, and ONE preview line of the
// instructions with a count of what is not shown. The full instructions are one button away ("Read full instructions"
// opens the job's page), and the person is told exactly how much the preview leaves out.

const { verifyRecord, isV2 } = require('./toolsigning');

const PREVIEW_CHARS = 160;
const BUTTONS = { approve: 0, cancel: 1, read: 2 }; // the order in the dialog; Cancel is the default and what Escape does
const REPORT_WORDS = { always: 'Tells you after every run', when_noticed: 'Tells you only when it sees something', never: 'Never tells you (except problems)' };

/**
 * What the job may use, in the form that is signed and shown: the connectors the store lists (GET /api/connectors, in its order),
 * each with its label, whether it is read-only and (for one with accounts) which accounts. A grant for a connector the list does not
 * know is shown by its id, so nothing is ever hidden from the person.
 */
function grantsOf(job, connectors) {
	const known = new Map((Array.isArray(connectors) ? connectors : []).map((c) => [c.id, c]));
	const order = (Array.isArray(connectors) ? connectors : []).map((c) => c.id);
	const grants = (Array.isArray(job.access) ? job.access : []).filter((g) => g && typeof g.connector === 'string');

	grants.sort((a, b) => (order.indexOf(a.connector) + 1 || 999) - (order.indexOf(b.connector) + 1 || 999));

	const gone = goneIds(job, connectors);

	return grants.filter((g) => !gone.has(g.connector)).map((g) => {
		const info = known.get(g.connector);
		const accounts = Array.isArray(g.accounts) ? g.accounts.filter((a) => typeof a === 'string' && a.trim()) : [];

		return { id: g.connector, label: info ? info.label : g.connector, readOnly: info ? info.readOnly : false, accounts };
	});
}

/** The ids of the connectors that the job's access switches off (a held connector can switch another off, even one the job also holds). */
function goneIds(job, connectors) {
	const held = new Set((Array.isArray(job.access) ? job.access : []).map((g) => g && g.connector));

	return new Set((Array.isArray(connectors) ? connectors : []).filter((c) => held.has(c.id)).flatMap((c) => (c.excludes || []).map((e) => e.id)));
}

/** The labels of what the job will NOT have, in the store's order (so the person is told, not left to guess). */
function switchedOff(job, connectors) {
	const gone = goneIds(job, connectors);

	return (Array.isArray(connectors) ? connectors : []).filter((c) => gone.has(c.id)).map((c) => c.label);
}

/**
 * What a job that holds `tools` may use, for the dialog: each source with where it runs (an outside server's address is always shown),
 * its accounts, and EVERY granted tool by name. A tool that only Margin's own code runs and that only reads is listed as "Only reads".
 * An outside server's tool is always listed under "Can change things": when it says it only reads, that is added in words, but Margin
 * cannot check it. Tool descriptions are never shown here (a stranger wrote them): the job's page shows them, marked as quoted.
 */
function toolLines(job) {
	const lines = [];

	for (const s of job.tools.sources) {
		const own = s.identity.startsWith('builtin|');
		const where = own ? '' : ` (${s.origin})`;
		const who = s.instances.length ? `: ${s.instances.join(', ')}` : '';
		const count = `${s.grants.length} tool${s.grants.length === 1 ? '' : 's'}`;
		const reads = s.grants.filter((g) => g.readOnly === 'yes').map((g) => g.name);
		const changes = s.grants.filter((g) => g.readOnly !== 'yes').map((g) => (g.readOnly === 'claimed' ? `${g.name} (the server says it only reads)` : g.name));

		lines.push(`  - ${s.label}${where}${who}, ${count}`);
		if (reads.length) lines.push(`      Only reads: ${reads.join(', ')}`);
		if (changes.length) lines.push(`      Can change things: ${changes.join(', ')}`);
	}

	return lines.length ? lines : ['  - nothing but its own thinking'];
}

const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
const UNITS = { s: 'second', m: 'minute', h: 'hour', d: 'day' };

/** "Every 2 hours" for the shapes it understands exactly; anything else is shown as the schedule text itself (never guessed at). */
function whenText(schedule) {
	const text = String(schedule).trim();

	if (/^when\s+idle$/i.test(text)) return 'Once a day, when the model is idle';

	const every = /^every\s+(\d+)\s*([smhd])$/i.exec(text);

	if (every && Number(every[1]) > 0) return `Every ${Number(every[1]) === 1 ? UNITS[every[2].toLowerCase()] : plural(Number(every[1]), UNITS[every[2].toLowerCase()])}`;

	const minutes = /^\*\/(\d+) \* \* \* \*$/.exec(text);

	if (minutes && Number(minutes[1]) > 0) return Number(minutes[1]) === 1 ? 'Every minute' : `Every ${plural(Number(minutes[1]), 'minute')}`;

	const hours = /^0 \*\/(\d+) \* \* \*$/.exec(text);

	if (hours && Number(hours[1]) > 0) return Number(hours[1]) === 1 ? 'Every hour' : `Every ${plural(Number(hours[1]), 'hour')}`;
	if (text === '0 * * * *') return 'Every hour';

	const daily = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(text);

	if (daily && Number(daily[1]) < 60 && Number(daily[2]) < 24) return `Every day at ${String(daily[2]).padStart(2, '0')}:${String(daily[1]).padStart(2, '0')}`;

	return text.replace(/\s+/g, ' ');
}

/** The first PREVIEW_CHARS characters of the instructions (whitespace collapsed), and how many characters are left out. */
function previewOf(prompt) {
	const chars = Array.from(String(prompt).replace(/\s+/g, ' ').trim());
	const shown = chars.slice(0, PREVIEW_CHARS).join('').trimEnd();
	const hidden = chars.length - Array.from(shown).length;

	return { shown, hidden };
}

/**
 * What the native dialog shows. `job` is the store's record; `connectors` is the store's list of what a job may be given.
 * `readFirst` is true when the person was already sent to the job page for this exact fingerprint in this session: the
 * "Read full instructions" button is then left out.
 */
function approvalDialog(job, { connectors = [], readFirst = false } = {}) {
	const v2 = isV2(job);

	if (v2) verifyRecord(job); // a record that does not check out gets no dialog at all (it throws)

	const grants = v2 ? [] : grantsOf(job, connectors);
	const off = v2 ? [] : switchedOff(job, connectors);
	const { shown, hidden } = previewOf(job.prompt);
	const lines = [
		'It may use:',
		...(v2 ? toolLines(job) : grants.length ? grants.map((g) => `  - ${g.label}${g.readOnly ? ' (read-only)' : ''}${g.accounts.length ? `: ${g.accounts.join(', ')}` : ''}`) : ['  - nothing but its own thinking']),
		...(off.length ? [`It will not have: ${off.join(', ')}`] : []),
		`Runs: ${whenText(job.schedule)}`,
		`Reports: ${REPORT_WORDS[job.report] ?? job.report}`,
		'',
		`Instructions: ${shown}${hidden > 0 ? `… (${hidden} more characters not shown)` : ''}`,
		'',
		'It never uses your files or your Mac.'
	];
	const buttons = readFirst ? ['Approve', 'Cancel'] : ['Approve', 'Cancel', 'Read full instructions'];

	return { message: `Approve "${String(job.name).replace(/\s+/g, ' ').trim()}"?`, detail: lines.join('\n'), buttons, defaultId: BUTTONS.cancel, cancelId: BUTTONS.cancel, hidden };
}

/** The dialog's answer index to 'approve' | 'cancel' | 'read'. Anything unexpected is a cancel. */
function answerOf(index) {
	return index === BUTTONS.approve ? 'approve' : index === BUTTONS.read ? 'read' : 'cancel';
}

module.exports = { approvalDialog, answerOf, grantsOf, switchedOff, whenText, previewOf, PREVIEW_CHARS };
