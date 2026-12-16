'use strict';
// The page views of the in-app browser, per chat (C-386, docs/plans/per-chat-panel.md): which are in front, which are parked on the stage, which are closed to stay under 16 live
// pages and loaded again later, and which tab a caller may use. The controller (controller.js) creates this once and calls it; all the state is in `ctx`:
//   reg (chat-tabs.js), tabs (id -> { id, view, hidden, parked, busy, driving ... } for every LIVE page), stage (stage.js), parent() / win() (the chat window, the Agent browser window),
//   getActive() / setActive(id) (the tab the OPEN chat shows), getOpenChat() / setOpenChat(chat), placeActive(), push(), addTab(options), canReach(url), guardSession(), settle(wc),
//   endDialogGuard(wc), onLog(line), hideCursor() (the agent's pointer comes down), now() (the clock, for a test), onSwitch() (the chat on screen changed: whatever the controller knows about the old chat's panel is no longer true).
const { DRAFT } = require('./chat-tabs');

const WAKE_TIMEOUT_MS = 30_000;
const DOWNLOAD_PIN_MS = 10 * 60_000; // a download keeps its page alive this long; a download that trickles on for longer no longer holds a live page above the limit

function createChatViews(ctx) {
	const { reg, tabs, stage } = ctx;
	const openKey = () => ctx.getOpenChat() ?? DRAFT;
	const waking = new Map(); // tab id -> the load that is under way (a page coming back from its address is never closed to save memory meanwhile)

	/** A page that is not in front goes to the stage, muted. A page on no window takes no input, and an agent may be driving it. */
	function park(t) {
		if (t.parked) return;
		for (const w of [ctx.win(), ctx.parent()]) if (w && !w.isDestroyed() && w.contentView.children.includes(t.view)) w.contentView.removeChildView(t.view);
		stage.add(t.view);
		t.parked = true;
		t.view.webContents.setAudioMuted(true);
	}

	function unpark(t) {
		if (!t.parked) return;
		stage.take(t.view);
		t.parked = false;
		t.view.webContents.setAudioMuted(false);
	}

	/** Put the tab in front of its chat. A tab of a chat that is not open only becomes the one that chat shows: it is placed when that chat is opened. A job's tab is never shown. */
	function showTab(id) {
		const owner = reg.ownerOf(id);

		if (owner === null || reg.get(id).job) return;
		reg.setActive(owner, id);
		if (owner !== openKey() || !tabs.has(id)) return ctx.push();
		reg.shown(id);
		ctx.hideCursor();
		ctx.setActive(id);
		ctx.placeActive();
		ctx.push();
	}

	/** The tab is loaded if it is not (reloaded from its address), then put in front. */
	async function show(id) {
		try {
			await ensureLive(id);
			showTab(id);
		} catch (error) {
			ctx.onLog(String(error.message));
		}
	}

	/** The page goes: off its window, closed. (Its record is the caller's: a tab closed for good, or closed to save memory.) */
	function dropView(t) {
		for (const w of [ctx.win(), ctx.parent()]) if (w && !w.isDestroyed() && w.contentView.children.includes(t.view)) w.contentView.removeChildView(t.view);
		stage.release(t.view);
		ctx.endDialogGuard(t.view.webContents);
		if (!t.view.webContents.isDestroyed()) t.view.webContents.close();
		tabs.delete(t.id);
		ctx.forgetAccess?.(t.id); // what the address rule remembered about this tab (browser/local-access.js) goes with it
	}

	function closeTab(id) {
		const rec = reg.get(id);

		if (!rec) return;
		const t = tabs.get(id);

		if (t) dropView(t);
		const next = reg.remove(id);

		if (rec.chat === openKey() && ctx.getActive() === id) {
			ctx.hideCursor();
			const now = next !== null && tabs.has(next) ? next : null;

			ctx.setActive(now);
			if (now) showTab(now);
			else if (next !== null) void show(next);
		}
		ctx.push();
	}

	/**
	 * Keeps no more than 16 pages alive across the app: the least recently shown ones are closed, their address and title kept, and they load again when shown or when their chat's
	 * agent acts on them. Never the one in front, one an agent action is on (`busy`: held for the whole action and the whole load), one with a download running, one coming back
	 * from its address, or a job's.
	 */
	function enforceCap(keep = new Set()) {
		const protect = new Set(keep);

		if (ctx.getActive()) protect.add(ctx.getActive());
		for (const id of waking.keys()) protect.add(id);
		const now = ctx.now ? ctx.now() : Date.now();

		for (const t of tabs.values()) if (t.driving || t.busy > 0 || [...(t.downloads?.values() ?? [])].some((since) => now - since < DOWNLOAD_PIN_MS)) protect.add(t.id);
		for (const id of reg.toSuspend(protect)) {
			const t = tabs.get(id);
			const wc = t.view.webContents;

			reg.suspend(id, { url: wc.getURL() || reg.get(id).url, title: wc.getTitle() || reg.get(id).title });
			dropView(t);
		}
	}

	/** The page of a tab that is not loaded: loaded from its address now (`blank`: an empty page, for a caller that is about to go to another address). */
	function ensureLive(id, { blank = false } = {}) {
		if (tabs.has(id)) return Promise.resolve();
		if (!waking.has(id)) waking.set(id, wake(id, blank).finally(() => waking.delete(id)));

		return waking.get(id);
	}

	/** An address this browser may no longer open is an honest error, never another page. */
	async function wake(id, blank) {
		const rec = reg.get(id);

		if (!rec) throw new Error(`tab ${id} was closed`);
		const url = blank ? 'about:blank' : rec.url || 'about:blank';

		if (url !== 'about:blank' && !(await ctx.canReach(url, { kind: rec.job ? 'job' : 'person', tab: id }))) throw new Error(`Tab ${id} was closed to save memory and its address can no longer be opened here (it is not a public web address, or the setting for local addresses is off).`);
		await ctx.guardSession();
		if (!reg.get(id)) throw new Error(`tab ${id} was closed`);
		ctx.addTab({ id, chat: rec.chat, quiet: true });
		const wc = tabs.get(id).view.webContents;
		let timer;

		await Promise.race([wc.loadURL(url), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), WAKE_TIMEOUT_MS); })]).catch(() => {});
		clearTimeout(timer);
		if (wc.isDestroyed()) throw new Error(`tab ${id} was closed`);
		await ctx.settle(wc);
		if (!wc.isDestroyed() && url !== 'about:blank' && wc.getURL() === '') {
			reg.suspend(id, { url, title: rec.title });
			dropView(tabs.get(id));
			throw new Error(`Tab ${id} could not be loaded again from its saved address.`);
		}
	}

	/** The chat on screen changed (null: the new-chat page). Its tabs come to the front and every other chat's go to the stage; no page is closed by this. */
	function switchChat(chat) {
		ctx.setOpenChat(chat);
		ctx.hideCursor();
		ctx.onSwitch();
		const want = reg.activeOf(openKey());

		ctx.setActive(want !== null && tabs.has(want) ? want : null);
		if (ctx.getActive()) reg.shown(ctx.getActive());
		else if (want !== null) void show(want); // not loaded (after a restart, or closed to save memory): it loads and takes the front
		ctx.placeActive();
		enforceCap();
		ctx.push();
	}

	/** The record of a tab this caller may use (an agent: its own chat's only), or the same "not open" error an unknown id gets. */
	function reach(id, agent) {
		if (id === undefined || id === null || id === '' || Number.isNaN(Number(id))) throw new Error('No tab was given. Use browser_open first, or pass the tab id from the last result.');
		const rec = reg.reach(Number(id), { agentChat: agent ? agent.chat : null, openKey: openKey() });

		if (!rec) throw new Error(`Tab ${id} is not open. Use browser_tabs to see the open tabs, or browser_open to open one.`);

		return rec;
	}

	function tab(id, agent = null) {
		const rec = reach(id, agent);
		const t = tabs.get(rec.id);

		if (!t) throw new Error(`Tab ${id} is not loaded yet.`);
		if (t.view.webContents.isDestroyed()) throw new Error(`tab ${id} was closed`);

		return t.view.webContents;
	}

	/**
	 * The page of a tab this caller may use, loaded first if it was closed to save memory (it reloads on demand: an agent never acts on another page than its own). An agent call
	 * holds the tab (`busy`) until the call ends (`release`), so another chat opening tabs cannot close it mid-action, and is told when its page was loaded again (`agent.woke`).
	 */
	async function liveTab(id, agent, options) {
		const rec = reach(id, agent);
		const wasLoaded = tabs.has(rec.id);

		await ensureLive(rec.id, options);
		if (agent) {
			if (!wasLoaded) agent.woke = true;
			const t = tabs.get(rec.id);

			if (t && !agent.done && !agent.hold.has(rec.id)) { // (a call that already ended, say by its time limit, takes no hold: nothing would release it)
				agent.hold.add(rec.id);
				t.busy += 1;
			}
		}

		return tab(id, agent);
	}

	/** The agent call is over: its tabs may be closed to save memory again. */
	function release(agent) {
		agent.done = true;
		for (const id of agent.hold) {
			const t = tabs.get(id);

			if (t && t.busy > 0) t.busy -= 1;
		}
		agent.hold.clear();
	}

	/** The tabs `chat` has (loaded or not), as the toolbar and the `tabs` answer show them. A job's tab is left out of the person's view; an agent sees all its own chat's. */
	function listOf(chat, forAgent = false) {
		return reg.idsOf(chat).filter((id) => forAgent || !reg.get(id).job).map((id) => {
			const t = tabs.get(id);
			const wc = t && !t.view.webContents.isDestroyed() ? t.view.webContents : null;

			return { tab: id, url: wc ? wc.getURL() : reg.get(id).url, title: wc ? wc.getTitle() : reg.get(id).title, loaded: Boolean(wc), parked: Boolean(t?.parked) };
		});
	}

	/** The new-chat page's first message made chat `id`: the tabs opened on that page are the chat's now. */
	function adoptDraft(id) {
		reg.adopt(DRAFT, id);
		if (ctx.getOpenChat() === null) ctx.setOpenChat(id);
		ctx.push();
	}

	/** Chat `id` was deleted: its tabs go with it. */
	function forgetChat(id) {
		for (const tabId of reg.dropChat(id)) if (tabs.has(tabId)) dropView(tabs.get(tabId));
		if (ctx.getActive() && !tabs.has(ctx.getActive())) {
			ctx.setActive(null);
			ctx.placeActive();
		}
		ctx.push();
	}

	return { adoptDraft, closeTab, dropView, forgetChat, listOf, enforceCap, ensureLive, liveTab, park, reach, release, show, showTab, switchChat, tab, unpark };
}

module.exports = { createChatViews };
