'use strict';
// The text of the native approval dialog, built from the job record the main process fetched from the store (never from
// anything the page sends). Short on purpose: the capabilities, when it runs, how it reports, and ONE preview line of the
// instructions with a count of what is not shown. The full instructions are one button away ("Read full instructions"
// opens the job's page), and the person is told exactly how much the preview leaves out.

const PREVIEW_CHARS = 160;
const SERVICE_WORDS = [['gmail', 'mail'], ['calendar', 'calendar'], ['drive', 'files'], ['contacts', 'contacts'], ['tasks', 'tasks']];
const BUTTONS = { approve: 0, cancel: 1, read: 2 }; // the order in the dialog; Cancel is the default and what Escape does
const REPORT_WORDS = { always: 'Tells you after every run', when_noticed: 'Tells you only when it sees something', never: 'Never tells you (except problems)' };

/** "mail, calendar, files" for the services the listed accounts actually granted (all five when the store cannot say: better to over-state than under-state). */
function servicesOf(emails, accounts) {
	const rows = Array.isArray(accounts) ? accounts.filter((a) => emails.includes(a.email)) : [];
	const granted = new Set(rows.flatMap((a) => (Array.isArray(a.scopes) ? a.scopes : [])));
	const words = (rows.length ? SERVICE_WORDS.filter(([name]) => granted.has(name)) : SERVICE_WORDS).map(([, word]) => word);

	return words.length ? words.join(', ') : 'nothing yet (reconnect them)';
}

/** The job's Google accounts in the form that is signed and shown: lowercased, de-duplicated, sorted. */
function googleAccountsOf(job) {
	return Array.isArray(job.googleAccounts) ? [...new Set(job.googleAccounts.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim().toLowerCase()))].sort() : [];
}

const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
const UNITS = { s: 'second', m: 'minute', h: 'hour', d: 'day' };

/** "Every 2 hours" for the shapes it understands exactly; anything else is shown as the schedule text itself (never guessed at). */
function whenText(schedule) {
	const text = String(schedule).trim();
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
 * What the native dialog shows. `job` is the store's record; `services` is the already-computed "mail, calendar" wording for its
 * Google accounts (from the store's account list). `readFirst` is true when the person was already sent to the job page for this
 * exact fingerprint in this session: the "Read full instructions" button is then left out.
 */
function approvalDialog(job, { services = servicesOf(googleAccountsOf(job), null), readFirst = false } = {}) {
	const google = googleAccountsOf(job);
	const signedIn = job.signedIn === true;
	const { shown, hidden } = previewOf(job.prompt);
	const lines = [
		...(google.length ? [`Reads your ${services} (read-only) for: ${google.join(', ')}`] : []),
		signedIn
			? 'Uses your signed-in browser and a sandbox machine: it can act as you on sites you are logged in to, only while this app is open.'
			: 'Uses a hidden browser, signed out, and a sandbox machine only.',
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

module.exports = { approvalDialog, answerOf, googleAccountsOf, servicesOf, whenText, previewOf, PREVIEW_CHARS };
