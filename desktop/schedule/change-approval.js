'use strict';
// Approving a prepared change (store/src/chatstore/changes.py), the desktop app's part: the digest and the native dialog's text, both computed
// HERE from the record the app fetched from the store itself (never from anything the page sends). The app signs
// `llama-ui-lab change v1:<id>:<digest>` only if the person presses Approve in the dialog built from that same record.
// Shared vectors: store/tests/vectors/change-digest-vectors.json (the store's tests read the same file).
const crypto = require('node:crypto');
const { canonicalJson } = require('./toolsigning');

const ID = /^c-[0-9a-f]{12}$/;
const A1 = /^[A-Z]{1,3}[1-9][0-9]{0,6}$/;
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u034f\u3164\u2800\u115f\u1160\uffa0]/gu;
const MAX_CELLS = 10; // the store refuses a longer change, so the dialog lists EVERY cell of what it asks to sign
const BUTTONS = ['Approve', 'Cancel']; // Cancel is the default and what Escape does
const WHERE = { google: 'a Google Sheet' }; // what the store calls the connector, in words; an unknown one is "a connected service"
const UNDO_VALUE_CHARS = 300; // an undo puts back what the cell held, which can be far longer than a change may write: cut like a change's old value, and say how much
const BAD = 'this change looks wrong, so nothing was signed';

/** A value as the text that is hashed: `s:<text>`, `b:true`, `n:<number>`. Numbers arrive from the store already whole or in a range both programs print alike. */
function encodeValue(value) {
	if (typeof value === 'boolean') return value ? 'b:true' : 'b:false';
	if (typeof value === 'number' && Number.isFinite(value)) return `n:${String(value)}`;
	if (typeof value === 'string') return `s:${value}`;

	throw new Error(BAD);
}

const isValue = (v) => typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'string';
const isText = (v) => typeof v === 'string';

/** Throws unless the record is exactly what the store makes: the known fields, a write or an undo, RAW, whole numbers for the times. */
function checkRecord(change) {
	const t = change && change.target;
	const fail = () => {
		throw new Error(BAD);
	};

	if (!change || typeof change !== 'object' || !t || typeof t !== 'object') fail();
	if (!ID.test(change.id) || !['write', 'undo'].includes(change.kind) || change.mode !== 'RAW') fail();
	if (![change.connector, change.account, t.spreadsheetId, t.tabTitle, t.spreadsheetTitle].every(isText) || !Number.isSafeInteger(t.sheetId) || !Number.isSafeInteger(change.expires)) fail();
	if (!Array.isArray(change.cells) || !change.cells.length || change.cells.length > MAX_CELLS) fail();

	for (const c of change.cells) if (!c || !A1.test(c.a1) || !isValue(c.before) || !isValue(c.after) || !isText(c.beforeShown)) fail();
}

/** The exact bytes the store hashes (changes.py, Change.canonical): keys in code point order, no spaces, whole numbers only. */
function canonicalOf(change) {
	checkRecord(change);

	return canonicalJson({
		v: 1,
		id: change.id,
		connector: change.connector,
		account: change.account,
		spreadsheet_id: change.target.spreadsheetId,
		sheet_id: change.target.sheetId,
		tab_title: change.target.tabTitle,
		kind: change.kind,
		mode: change.mode,
		expires: change.expires,
		cells: change.cells.map((c) => [c.a1, encodeValue(c.before), encodeValue(c.after)])
	});
}

const digestOf = (change) => crypto.createHash('sha256').update(canonicalOf(change)).digest('hex');

/** One line of text: line breaks and tabs shown as \n and \t, every other invisible or control character as \u{hex}. Cut at `limit` characters
 * (a change's new value is never cut: what will be WRITTEN is shown whole; an undo's restored value is cut at 300), and a cut says how many characters it hid. */
function oneLine(value, limit) {
	const text = String(value)
		.replace(/\r\n|\n|\r/g, '\\n')
		.replace(/\t/g, '\\t')
		.replace(HIDDEN, (ch) => `\\u{${ch.codePointAt(0).toString(16)}}`);
	const chars = [...text];

	return chars.length > limit ? `${chars.slice(0, limit).join('')}… (+${chars.length - limit} characters)` : text;
}

/** A value for the dialog: text in quotes, a number or TRUE/FALSE as it is, "(empty)" for nothing. `shown` is how the sheet shows the OLD value (1,200.50, a date). */
function shownValue(value, shown, limit = 60) {
	if (value === '') return '(empty)';
	if (typeof value === 'string') return `"${oneLine(value, limit)}"`;
	if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';

	return oneLine(shown || value, limit);
}

/** The native dialog for this change: what it does, whose, and EVERY cell with its old and new value. The new value is shown whole. */
function changeDialog(change) {
	checkRecord(change);

	const n = change.cells.length;
	const noun = `${n} cell${n === 1 ? '' : 's'}`;
	const where = WHERE[change.connector] || 'a connected service';
	const message = change.kind === 'undo' ? `Undo the change to ${noun}?` : `Change ${noun} in ${where}?`;
	const lines = [`Account: ${oneLine(change.account, 100)}`, `Spreadsheet: ${oneLine(change.target.spreadsheetTitle, 80)}`, `Tab: ${oneLine(change.target.tabTitle, 60)}`];

	if (typeof change.target.ownerNote === 'string' && change.target.ownerNote) lines.push(oneLine(change.target.ownerNote, 160));

	lines.push('');

	for (const c of change.cells) lines.push(`${c.a1}: ${shownValue(typeof c.before === 'string' ? c.beforeShown : c.before, c.beforeShown)} -> ${shownValue(c.after, '', change.kind === 'undo' ? UNDO_VALUE_CHARS : Infinity)}`);

	if (change.kind === 'undo' && change.cells.some((c) => typeof c.after === 'string' && /^[\s=+\-@\u2212\u2795]/.test(c.after))) lines.push('', 'A value that looks like a formula comes back as plain text, not as a formula.');

	return { message, detail: lines.join('\n'), buttons: BUTTONS, defaultId: 1, cancelId: 1, cells: n };
}

module.exports = { digestOf, canonicalOf, changeDialog, checkRecord, encodeValue, oneLine, shownValue };
