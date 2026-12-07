'use strict';
// Scheduled jobs, the desktop app's part (the jobs themselves live in the chat store, store/src/chatstore/schedule.py):
//   1. APPROVAL. A job the model made runs only after the person approves it, and the store accepts only an approval signed
//      with this app's key. The private key is made here, kept encrypted with the macOS Keychain (safeStorage) and never sent
//      anywhere; the store keeps only the public half. Approving shows a NATIVE dialog with the job's real text, read from the
//      store here (not taken from the page), and signs only if the person clicks Approve. A model with a shell cannot do this:
//      it has no key and cannot click a dialog.
//   2. UPDATES. Every 30 seconds it asks the store for new updates (what jobs found or finished), shows each as a native
//      notification once, and keeps the Dock badge at the number of unread ones.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const KEY_FILE = 'schedule-approver.key';

/** The same fingerprint the store computes (schedule.py): length-prefixed name, prompt and schedule, all 256 bits. When the job
 *  uses the signed-in browser a fourth part is added, and a part for its Google accounts (the sorted, lowercased emails) (only then, so older jobs keep their fingerprint). Shared test vectors:
 *  store/tests/fingerprint-vectors.json (both sides are tested against them).
 *  Computed HERE from the text the dialog shows, so the app never signs a fingerprint the store merely claims. */
const SERVICE_WORDS = [['gmail', 'mail'], ['calendar', 'calendar'], ['drive', 'files'], ['contacts', 'contacts'], ['tasks', 'tasks']];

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

function fingerprintOf(job) {
	const texts = [job.name, job.prompt, job.schedule];

	if (job.signedIn === true) texts.push('signedIn:1');
	// only when the list is not empty, so older jobs keep their fingerprint (store/src/chatstore/schedule.py does the same)
	if (googleAccountsOf(job).length > 0) texts.push(`google:${googleAccountsOf(job).join(',')}`);
	const parts = texts.map((text) => Buffer.from(String(text), 'utf8'));
	const prefix = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

	return crypto.createHash('sha256').update(Buffer.concat(parts.flatMap((p) => [prefix(p.length), p]))).digest('hex');
}
const MAX_DETAIL = 4000; // the longest prompt a job can have: the dialog always shows ALL of it

function createScheduleController({ keyDir, storeUrl, parent, onLog = () => {}, electron = require('electron'), pollMs = 30000, fetchImpl = fetch }) {
	const { safeStorage, Notification, dialog, app } = electron;
	const state = { registered: false, mismatch: false, keyError: null, unread: 0 };
	const shown = new Set();
	const notifications = []; // what was shown, for tests and the log
	let priv = null;
	let publicHex = null;
	let timer = null;
	let confirm = null; // test hook: replaces the native dialog
	let stopped = false;

	const ask = async (method, route, body) => {
		const response = await fetchImpl(`${storeUrl}${route}`, {
			method,
			headers: body ? { 'content-type': 'application/json' } : undefined,
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(5000)
		});
		const data = await response.json().catch(() => ({}));

		if (!response.ok) throw new Error(data.error || `the store said ${response.status}`);

		return data;
	};

	function loadKey() {
		if (priv) return true;

		try {
			if (!safeStorage.isEncryptionAvailable()) throw new Error('macOS secure storage is not available, so approvals are off');

			const file = path.join(keyDir, KEY_FILE);

			if (fs.existsSync(file)) {
				priv = crypto.createPrivateKey(safeStorage.decryptString(fs.readFileSync(file)));
			} else {
				const pair = crypto.generateKeyPairSync('ed25519');

				fs.mkdirSync(keyDir, { recursive: true });
				fs.writeFileSync(file, safeStorage.encryptString(pair.privateKey.export({ type: 'pkcs8', format: 'pem' })), { mode: 0o600 });
				priv = pair.privateKey;
			}

			publicHex = crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
			state.keyError = null;

			return true;
		} catch (error) {
			state.keyError = String(error.message || error);
			onLog(`schedule: no approval key: ${state.keyError}`);

			return false;
		}
	}

	/** Tell the store our public key (first time only: the store refuses a different one later). */
	async function register() {
		if (!loadKey()) return false;

		try {
			const current = (await ask('GET', '/api/schedule/approver')).public;

			if (current === null) await ask('POST', '/api/schedule/approver', { public: publicHex });

			state.mismatch = current !== null && current !== publicHex;
			state.registered = !state.mismatch;
		} catch (error) {
			state.registered = false;
			onLog(`schedule: could not reach the store: ${error.message}`);
		}

		return state.registered;
	}

	const sign = (message) => crypto.sign(null, Buffer.from(message), priv).toString('hex');

	/** Show the job as the store has it, and sign only if the person clicks Approve. */
	async function approve(id) {
		if (typeof id !== 'string') return { ok: false, error: 'a job id is needed' };
		if (!(await register())) {
			return { ok: false, error: state.mismatch ? 'approvals here are tied to a different key than this app has. Delete ~/.llama-ui-lab/schedule/approver.json (every job then needs approving again) and try again.' : (state.keyError || 'the chat store is not reachable') };
		}

		const job = ((await ask('GET', '/api/schedule')).jobs || []).find((j) => j.id === id);

		if (!job) return { ok: false, error: 'no such job' };

		const signedIn = job.signedIn === true;
		const google = googleAccountsOf(job);
		const granted = google.length ? await ask('GET', '/api/google/accounts').then((data) => data.accounts, () => null) : null;
		const detail = [
			...(google.length ? [`Can read (read-only): ${servicesOf(google, granted)} of: ${google.join(', ')}`, ''] : []),
			...(signedIn ? ['Uses your signed-in browser: it can act as you on sites you are logged in to.', ''] : []),
			`Name: ${job.name}`,
			`Schedule: ${job.schedule}`,
			`Report: ${job.report}`,
			'',
			// a run of blank lines could push text out of sight: show it as a marker instead
			job.prompt.replace(/\n{3,}/g, '\n\n[... blank lines ...]\n\n'),
			'',
			signedIn
				? "It will run on its own when it is due, using a sandbox machine and the browser you signed in with here, only while this app is open (never your files or your Mac). Approve it only if you agree with this text."
				: 'It will run on its own when it is due, using only a sandbox machine and a hidden browser (never your files or your Mac). Approve it only if you agree with this text.'
		].join('\n');
		if (job.prompt.length > MAX_DETAIL || job.name.length > 200) return { ok: false, error: 'this job is longer than the dialog can show in full, so it cannot be approved' };

		const fingerprint = fingerprintOf(job); // from exactly what is shown below, not from the store's claim
		const answer = confirm
			? await confirm({ message: `Approve "${job.name}"?`, detail })
			: (await dialog.showMessageBox(parent && parent(), { type: 'question', buttons: ['Cancel', 'Approve'], defaultId: 0, cancelId: 0, message: `Approve "${job.name}"?`, detail })).response === 1;

		if (!answer) return { ok: false, cancelled: true };

		const reply = await ask('POST', '/api/schedule/approve', { id, fingerprint, signature: sign(`llama-ui-lab approve v1:${id}:${fingerprint}`) });

		return { ok: true, job: reply.job };
	}

	function showUpdate(item) {
		const note = new Notification({ title: item.title, body: `${item.jobName}: ${item.body}`.slice(0, 240), silent: !item.urgent });
		const record = { id: item.id, title: item.title, shown: false };

		note.on('show', () => { record.shown = true; });
		note.on('click', () => {
			const win = parent && parent();

			if (win && !win.isDestroyed()) {
				if (win.isMinimized()) win.restore();
				win.show();
				win.focus();
				win.webContents.executeJavaScript("location.hash = '#/settings'").catch(() => {});
			}
		});
		notifications.push(record);
		note.show();

		return record;
	}

	/** One round: show what is new, set the Dock badge. */
	async function poll() {
		if (stopped) return { shown: 0, unread: state.unread };

		let listing;

		try {
			listing = await ask('GET', '/api/updates?client=desktop');
		} catch (error) {
			return { shown: 0, unread: state.unread, error: error.message };
		}

		const fresh = listing.items.filter((i) => !i.notified && !shown.has(i.id));

		for (const item of fresh.reverse()) {
			shown.add(item.id);
			showUpdate(item);
		}

		if (fresh.length) {
			await ask('POST', '/api/updates/notified', { ids: fresh.map((i) => i.id) }).catch(() => {});
			if (fresh.some((i) => i.urgent) && app.dock) app.dock.bounce('informational');
		}

		state.unread = listing.unread;
		if (app.dock) app.dock.setBadge(listing.unread ? String(listing.unread) : '');

		return { shown: fresh.length, unread: listing.unread };
	}

	function start() {
		register().catch(() => {});
		poll().catch(() => {});
		timer = setInterval(() => {
			poll().catch(() => {});
			if (!state.registered) register().catch(() => {});
		}, pollMs);
	}

	function dispose() {
		stopped = true;
		clearInterval(timer);
	}

	async function run(action, args) {
		if (action === 'approve') return approve(args.id);
		if (action === 'poll') return { ok: true, ...(await poll()) };
		if (action === 'status') return { ok: true, ...state, publicKey: publicHex };

		return { ok: false, error: `unknown action: ${action}` };
	}

	return { start, dispose, run, poll, register, approve, notifications, state, setConfirm: (fn) => { confirm = fn; } };
}

module.exports = { createScheduleController, fingerprintOf, googleAccountsOf };
