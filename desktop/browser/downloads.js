'use strict';
// What the app browser does with a download (C-359, docs/plans/browser-downloads.md). Every download is saved: no prompt, no switch.
//
// The file is written under a random name in <data>/cache/downloads-in/. When it is done it is copied into the person's Downloads folder (user-downloads.js) and
// then the store is asked to move it into the
// chat's work/downloads folder (store/src/chatstore/browser_files.py owns the name, the place, the caps, the type and the quarantine flag). A download from a tab no chat
// drove goes to the app's own folder, which no model's tools reach. This file never opens, runs or unpacks a download.
//
// Caps here: 100 MB a file (cancelled as soon as the bytes passed it, and up front when the size is known) and 3 at a time. The per-chat caps are the store's.
// Each download gets one log line: chat, host, name, bytes, type and outcome. Never an address, a query string, a cookie or a header.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { copyToDownloads } = require('./user-downloads');

const MB = 1024 * 1024;
const CAP_FILE = 100 * MB;
const MAX_AT_ONCE = 3;
const MAX_NOTICES = 50;
const OVER = 'not saved: over 100 MB';
const KEEP_FREE = 2048 * MB; // the store keeps 2 GB of disk free too: staging must not eat into it
const freeOn = (dir) => { const f = fs.statfsSync(dir); return Number(f.bavail) * Number(f.bsize); };

/** The site a download came from: the host of its address (the inner address of blob:, the page for data:). Never the path or the query. */
function hostOf(item, pageUrl) {
	const fromAddress = (raw) => {
		try {
			const u = new URL(raw);

			if (u.protocol === 'http:' || u.protocol === 'https:') return u.host.toLowerCase();
			if (u.protocol === 'blob:') return fromAddress(raw.slice('blob:'.length));
		} catch { /* not an address */ }

		return '';
	};

	return fromAddress(String(item.getURL())) || fromAddress(String(pageUrl || '')) || 'unknown';
}

/** A name that is safe to put in a log line: plain characters, clipped. The real name is the store's. */
const logName = (raw) => String(raw ?? '').split(/[\\/]/).pop().replace(/[^A-Za-z0-9._() -]/g, '_').replace(/^\.+/, '').slice(0, 60) || '-';

/**
 * Who a download belongs to (the owner: "once a chat is opened, anything I do there goes into the same chat"). An agent action that causes it: the chat whose tool call
 * made it. Otherwise the chat that owns the tab, but only when it comes from that chat's FRONT tab (the one the person is looking at, in the chat that is open): `front`.
 * A tab behind it, a parked tab (a chat that is not on screen), a hidden or scheduled tab, a tab of the new-chat page and a page that starts a download by itself all belong to
 * nobody: the app's own folder, which no model can reach. A page nobody is looking at must not be able to put files where a chat's model reads. `owner` is the tab's owner as
 * chat-tabs.js keeps it; its two non-chat owners start with ":".
 */
function chatFor({ driving = null, hidden = false, front = false, owner = null } = {}) {
	const own = typeof owner === 'string' && owner !== '' && !owner.startsWith(':') ? owner : null;

	return driving ?? (!hidden && front ? own : null) ?? null;
}

/** What a callback that is not given does: nothing. It is typed with what the real one is called with: a bare `() => {}` default is typed as taking no arguments, so tsc rejects every call that passes one. */
/** @type {(message: string) => void} */
const noLog = () => {};

function createDownloads({ dataDir, saveTo, onLog = noLog, freeBytes = freeOn, capBytes = CAP_FILE, maxAtOnce = MAX_AT_ONCE, userDir = null, quarantine = undefined, randomName = () => crypto.randomBytes(8).toString('hex') }) {
	const staging = path.join(dataDir, 'cache', 'downloads-in');
	const notices = new Map(); // chat (or '') -> what was saved or refused, told in the next browser result
	const inflight = new Set(); // { chat, started, done }
	let running = 0;

	// a leftover from a download that never ended (the app was quit): nothing in here is wanted
	try {
		for (const name of fs.readdirSync(staging)) fs.rmSync(path.join(staging, name), { force: true, recursive: true });
	} catch { /* no folder yet */ }

	const remove = (file) => { try { fs.rmSync(file, { force: true }); } catch { /* gone */ } };
	const keyOf = (chat) => (typeof chat === 'string' ? chat : '');

	function tell(chat, note) {
		const key = keyOf(chat);
		const list = notices.get(key) ?? [];

		list.push(note);
		notices.set(key, list.slice(-MAX_NOTICES));
	}

	function line(chat, host, name, bytes, type, outcome) {
		onLog(`download chat=${chat ?? 'none'} host=${host} name=${logName(name)} bytes=${Number.isFinite(bytes) ? bytes : 0} type=${type} outcome=${outcome}`);
	}

	function refuse(item, chat, host, sentence) {
		item.cancel();
		tell(chat, { ok: false, refused: sentence, host });
		line(chat, host, item.getFilename(), Math.max(0, item.getTotalBytes()), '-', 'refused');
	}

	/** Called for each `will-download` of the browser's session. `chat` is the chat that last drove the tab (null when none did). */
	function handle(item, { chat = null, pageUrl = '' } = {}) {
		const host = hostOf(item, pageUrl);

		if (running >= maxAtOnce) return refuse(item, chat, host, `not saved: ${maxAtOnce} downloads are already running`);
		if (item.getTotalBytes() > capBytes) return refuse(item, chat, host, OVER);
		// the room the downloads already running may still take, plus this one, must leave the 2 GB free
		try {
			if (freeBytes(dataDir) - capBytes * (running + 1) < KEEP_FREE) return refuse(item, chat, host, 'not saved: the disk is nearly full');
		} catch { /* the disk cannot be read: the store checks again before it keeps the file */ }
		fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
		fs.chmodSync(staging, 0o700);
		const file = path.join(staging, `${randomName()}.part`);
		let tooBig = false;

		item.setSavePath(file);
		running += 1;
		item.on('updated', () => {
			if (!tooBig && item.getReceivedBytes() > capBytes) {
				tooBig = true;
				item.cancel();
			}
		});
		const entry = { chat: keyOf(chat), started: Date.now(), done: null };

		entry.done = new Promise((resolve) => {
			item.once('done', async (_event, state) => {
				running -= 1;
				const name = item.getFilename();
				const bytes = item.getReceivedBytes();

				try {
					if (tooBig) {
						remove(file);
						tell(chat, { ok: false, refused: OVER, host });
						line(chat, host, name, bytes, '-', 'refused');
					} else if (state === 'completed') {
						// the person's own copy first: the store takes the staged file away, and the chat's caps must not decide what the person gets
						if (userDir) {
							try {
								await copyToDownloads(file, userDir, name, quarantine);
							} catch {
								line(chat, host, name, bytes, '-', 'not-in-downloads');
							}
						}

						const saved = await saveTo(chat, { staged: path.basename(file), name, host, contentType: item.getMimeType() });

						tell(chat, { ...saved, host });
						line(chat, host, saved.ok ? saved.name : name, saved.ok ? saved.size : bytes, saved.ok ? saved.type : '-', saved.ok ? 'saved' : 'refused');
					} else {
						remove(file);
						tell(chat, { ok: false, refused: `not saved: the download ${state === 'cancelled' ? 'was cancelled' : 'did not finish'}`, host });
						line(chat, host, name, bytes, '-', state === 'cancelled' ? 'cancelled' : 'failed');
					}
				} catch {
					remove(file);
					tell(chat, { ok: false, refused: 'not saved: Margin could not keep the file', host });
					line(chat, host, name, bytes, '-', 'failed');
				} finally {
					inflight.delete(entry);
					resolve();
				}
			});
		});
		inflight.add(entry);
	}

	/** What happened to this chat's downloads since the last time it was told (and forget it). */
	function take(chat) {
		const key = keyOf(chat);
		const list = notices.get(key) ?? [];

		notices.delete(key);

		return list;
	}

	/**
	 * After a browser action by `chat` that began at `since`: give a click a moment to start a download, wait (at most maxMs) for this chat's downloads that began since,
	 * then hand over everything this chat has not been told. A download still running is told in the next result.
	 */
	async function settle(chat, since, { graceMs = 1500, maxMs = 20_000 } = {}) {
		const key = keyOf(chat);

		await new Promise((r) => setTimeout(r, graceMs));
		const mine = [...inflight].filter((e) => e.chat === key && e.started >= since);

		if (mine.length) {
			let timer;

			await Promise.race([Promise.all(mine.map((e) => e.done)), new Promise((r) => { timer = setTimeout(r, maxMs); })]);
			clearTimeout(timer);
		}

		return take(chat);
	}

	return { handle, take, settle, stagingDir: staging };
}

module.exports = { chatFor, createDownloads, hostOf, CAP_FILE, MAX_AT_ONCE };
