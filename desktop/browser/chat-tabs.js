'use strict';
// Which chat owns which browser tab (C-386, docs/plans/per-chat-panel.md). No Electron in here: the controller keeps the views, this keeps the records.
//
// A record is { id, chat, job, live, url, title, shownAt }. `chat` is a chat id, DRAFT (the new-chat page, not started yet) or JOB (a scheduled job's tab, which no chat
// owns). DRAFT and JOB start with ":", which a chat id never does (chatOf in controller.js), so no chat can ever be named like them.
// `live` is false for a tab whose page is not loaded (closed to stay under the page limit, or not loaded yet after a restart): only its address and title are kept.
//
// What is saved to disk (browser-tabs.json) is addresses only: http(s), with the query string, fragment and any user:password cut off (they can hold a token),
// never a job's tab, never the draft's, at most 12 tabs for each of 200 chats, and a file over 512 KB drops the least recently used chats until it fits.
const DRAFT = ':draft';
const JOB = ':job';
const CHAT_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_LIVE = 16;
const MAX_CHATS = 200;
const MAX_TABS_SAVED = 12;
const MAX_ADDRESS = 2000;
const MAX_TITLE = 200;
const MAX_FILE_BYTES = 512 * 1024;

// A path segment that may carry a secret. When in doubt the page is kept by its site only (a lost path costs a click; a kept token is a leaked sign-in).
const SECRET_WORD = /token|reset|magic|auth|session|verify|invite|secret|passw|login|signin|oauth|code|key|share|confirm|activate|unsubscribe|access|ticket|download/i;
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const MEET_CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/; // abc-defg-hij
const SHORT_LINK_HOSTS = new Set(['discord.gg', 'bit.ly', 't.co', 'tinyurl.com', 'goo.gl', 'youtu.be', 'wa.me', 't.me']); // the whole path is the secret there

function opaque(segment, next) {
	let text = segment;

	try { text = decodeURIComponent(segment); } catch { /* keep as is */ }
	if (SECRET_WORD.test(text) || UUID.test(text) || MEET_CODE.test(text) || /^dl$/i.test(text) || text.includes('~')) return true;
	if (text.length === 1 && next !== undefined) return true; // /s/<id>/file, /j/<id>: a one-letter prefix for a private link
	if (text.length >= 8 && /[A-Za-z]/.test(text) && /\d/.test(text)) return true; // a run with letters and digits is a token far more often than a name
	// 16+ characters of anything is kept out (this includes hyphenated word tokens such as correct-horse-battery-staple)
	return text.length >= 16;
}

/**
 * The address as it may be kept on disk, or null: only http(s), without the credentials, query string and fragment, and not longer than 2,000 characters. A page whose path
 * has a segment that could be a secret (see `opaque`), or that is on a short-link site, is kept by its site only, so a reset link, a magic link or an invite is never written
 * down or replayed.
 */
function savedAddress(raw) {
	try {
		const u = new URL(String(raw));

		if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
		u.username = '';
		u.password = '';
		u.search = '';
		u.hash = '';
		const segments = u.pathname.split('/').filter(Boolean);

		if (SHORT_LINK_HOSTS.has(u.hostname) || segments.some((seg, i) => opaque(seg, segments[i + 1]))) u.pathname = '/';

		return u.href.length <= MAX_ADDRESS ? u.href : null;
	} catch {
		return null;
	}
}

const cleanTitle = (raw) => (typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, MAX_TITLE) : '');

/** What a saved file says, as { chat: { tabs: [{ url, title }], active: index | null } }, or {} when it cannot be trusted (not JSON, not an object, anything odd is left out). */
function parseSaved(text) {
	const out = Object.create(null); // a chat named __proto__ is only a name

	if (typeof text !== 'string' || text.length > MAX_FILE_BYTES * 2) return out;
	let data;

	try {
		data = JSON.parse(text);
	} catch {
		return out;
	}
	if (typeof data !== 'object' || data === null || Array.isArray(data)) return out;
	for (const [chat, value] of Object.entries(data).slice(0, MAX_CHATS)) {
		if (!CHAT_ID.test(chat) || typeof value !== 'object' || value === null || !Array.isArray(value.tabs)) continue;
		const tabs = [];

		for (const entry of value.tabs.slice(0, MAX_TABS_SAVED)) {
			const url = typeof entry === 'object' && entry !== null ? savedAddress(entry.url) : null;

			if (url) tabs.push({ url, title: cleanTitle(entry.title) });
		}
		if (tabs.length) out[chat] = { tabs, active: Number.isInteger(value.active) && value.active >= 0 && value.active < tabs.length ? value.active : 0 };
	}

	return out;
}

function createChatTabs({ maxLive = MAX_LIVE } = {}) {
	const recs = new Map(); // id -> record, in the order the tabs were made
	const activeBy = new Map(); // chat -> id of the tab that chat shows
	let clock = 0;

	const idsOf = (chat) => [...recs.values()].filter((r) => r.chat === chat).map((r) => r.id);
	const fallback = (chat) => idsOf(chat).filter((id) => !recs.get(id).job).pop() ?? null;

	return {
		DRAFT,
		JOB,
		/** A tab is made (live) or restored (not live). A job's tab (`job`) is owned by JOB, or by the chat whose agent opened it. */
		add({ id, chat, job = false, live = true, url = '', title = '' }) {
			recs.set(id, { id, chat, job, live, url, title, shownAt: 0 });
		},
		get: (id) => recs.get(id) ?? null,
		/**
		 * The record of a tab THIS caller may use, or null (the same answer as a tab that does not exist: nothing about another chat's tab leaks). An agent call (`agentChat`) reaches
		 * the tabs of its own chat only. The person's own calls and the signed-in bridge (which has no chat) reach the tabs of the chat that is open, and a scheduled job's.
		 */
		reach(id, { agentChat = null, openKey }) {
			const r = recs.get(id);

			if (!r) return null;
			if (agentChat !== null) return r.chat === agentChat ? r : null;

			return r.chat === openKey || r.chat === JOB ? r : null;
		},
		ownerOf: (id) => recs.get(id)?.chat ?? null,
		idsOf,
		count: (chat) => idsOf(chat).length,
		liveCount: () => [...recs.values()].filter((r) => r.live).length,
		activeOf(chat) {
			const id = activeBy.get(chat);

			return id !== undefined && recs.get(id)?.chat === chat ? id : null;
		},
		/** The tab `chat` shows. Only a tab that chat owns, and never a job's. */
		setActive(chat, id) {
			const r = recs.get(id);

			if (r && r.chat === chat && !r.job) activeBy.set(chat, id);
		},
		/** The tab was put in front of the person: the latest one is the last to be closed to save memory. */
		shown(id) {
			const r = recs.get(id);

			if (r) r.shownAt = ++clock;
		},
		/** The tab is gone. Answers the tab its chat shows now (the last one it has, when the one that went was the one in front), or null. */
		remove(id) {
			const r = recs.get(id);

			if (!r) return null;
			recs.delete(id);
			if (activeBy.get(r.chat) !== id) return this.activeOf(r.chat);
			activeBy.delete(r.chat);
			const next = fallback(r.chat);

			if (next !== null) activeBy.set(r.chat, next);

			return next;
		},
		/** The page is closed to save memory; its address and title stay. */
		suspend(id, { url, title }) {
			const r = recs.get(id);

			if (r) Object.assign(r, { live: false, url: String(url ?? ''), title: String(title ?? '') });
		},
		wake(id) {
			const r = recs.get(id);

			if (r) r.live = true;
		},
		/** The tabs of the page-less new-chat page belong to the chat that was made from it. */
		adopt(from, to) {
			for (const r of recs.values()) if (r.chat === from) r.chat = to;
			if (activeBy.has(from)) {
				activeBy.set(to, activeBy.get(from));
				activeBy.delete(from);
			}
		},
		/** A chat was deleted: all its tabs go. The ids are answered so the controller can close their pages. */
		dropChat(chat) {
			const ids = idsOf(chat);

			for (const id of ids) recs.delete(id);
			activeBy.delete(chat);

			return ids;
		},
		/**
		 * Which live pages to close so no more than `maxLive` stay: the least recently shown first. Never one in `keep` (the one in front, one an agent is driving, one with a
		 * download running) and never a job's. When everything left is protected, fewer are closed (the limit is a goal, not a reason to break a running action).
		 */
		toSuspend(keep = new Set()) {
			const over = this.liveCount() - maxLive;

			if (over <= 0) return [];

			return [...recs.values()].filter((r) => r.live && !r.job && !keep.has(r.id)).sort((a, b) => a.shownAt - b.shownAt || a.id - b.id).slice(0, over).map((r) => r.id);
		},
		/** The records to write: `describe(id)` answers the address and title of a live page right now. */
		toSaved(describe) {
			const chats = new Map();

			for (const r of recs.values()) {
				if (r.job || r.chat === DRAFT || r.chat === JOB || !CHAT_ID.test(r.chat)) continue;
				const now = r.live ? describe(r.id) : { url: r.url, title: r.title };
				const url = savedAddress(now?.url);

				if (!url) continue;
				const entry = chats.get(r.chat) ?? { tabs: [], active: 0, seen: 0, ids: [] };

				if (entry.tabs.length >= MAX_TABS_SAVED) continue;
				entry.tabs.push({ url, title: cleanTitle(now.title) });
				entry.ids.push(r.id);
				entry.seen = Math.max(entry.seen, r.shownAt);
				chats.set(r.chat, entry);
			}
			const out = Object.create(null);
			let size = 2;

			for (const [chat, entry] of [...chats].sort((a, b) => b[1].seen - a[1].seen).slice(0, MAX_CHATS)) {
				const index = entry.ids.indexOf(activeBy.get(chat));
				const value = { tabs: entry.tabs, active: index >= 0 ? index : 0 };

				size += JSON.stringify(value).length + chat.length + 6;
				if (size > MAX_FILE_BYTES) break;
				out[chat] = value;
			}

			return out;
		},
		/** The saved file, read back: every tab not loaded yet. `alloc()` gives a new tab id. Answers how many tabs came back. */
		restore(text, alloc) {
			let n = 0;

			for (const [chat, value] of Object.entries(parseSaved(text))) {
				const ids = value.tabs.map((t) => {
					const id = alloc();

					recs.set(id, { id, chat, job: false, live: false, url: t.url, title: t.title, shownAt: 0 });
					n += 1;

					return id;
				});

				activeBy.set(chat, ids[value.active]);
			}

			return n;
		}
	};
}

module.exports = { DRAFT, JOB, MAX_LIVE, createChatTabs, parseSaved, savedAddress };
