'use strict';
// chat-views.js with a fake window system: the page limit's protections, the agent's hold and its end, the tab lists, and the page's own calls (C-386).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createChatTabs, DRAFT, JOB } = require('../browser/chat-tabs');
const { createChatViews } = require('../browser/chat-views');

function rig({ maxLive = 2 } = {}) {
	const reg = createChatTabs({ maxLive });
	const tabs = new Map();
	const log = { closed: [], pushed: 0 };
	let active = null;
	let openChat = null;
	let clock = 1_000_000;
	const views = createChatViews({
		reg, tabs, stage: { add() {}, take() {}, release() {} }, onLog() {}, canReach: async () => true, endDialogGuard() {},
		parent: () => null, win: () => null,
		getActive: () => active, setActive: (id) => (active = id), getOpenChat: () => openChat, setOpenChat: (c) => (openChat = c),
		placeActive() {}, push: () => (log.pushed += 1), addTab() {}, guardSession: async () => {}, settle: async () => {}, hideCursor() {}, onSwitch() {}, now: () => clock
	});
	const add = (id, chat, extra = {}) => {
		const wc = { getURL: () => `https://x.test/${id}`, getTitle: () => `T${id}`, isDestroyed: () => false, close: () => log.closed.push(id), setAudioMuted() {} };

		reg.add({ id, chat, job: Boolean(extra.job) });
		tabs.set(id, { id, view: { webContents: wc }, hidden: Boolean(extra.job), parked: false, busy: 0, downloads: new Map(), driving: null });
		reg.shown(id);
	};

	return { reg, tabs, views, add, log, now: (t) => (clock = t), clock: () => clock, set: { active: (id) => (active = id), openChat: (c) => (openChat = c) } };
}

test('an agent call holds its tab until it ends; a call that already ended (its time limit) takes no hold', async () => {
	const r = rig({ maxLive: 1 });

	r.add(1, 'a');
	r.add(2, 'b');
	r.set.active(2);
	const agent = { chat: 'a', hold: new Set(), woke: false };

	await r.views.liveTab(1, agent);
	assert.equal(r.tabs.get(1).busy, 1);
	r.views.enforceCap(new Set([2]));
	assert.deepEqual(r.log.closed, [], 'a tab an action is on is not closed to save memory');
	r.views.release(agent);
	assert.equal(r.tabs.get(1).busy, 0);
	// the late liveTab of a call that timed out: release already ran, so no hold is taken (nothing would ever give it back)
	await r.views.liveTab(1, agent);
	assert.equal(r.tabs.get(1).busy, 0);
	assert.equal(agent.hold.size, 0);
	r.views.enforceCap(new Set([2]));
	assert.deepEqual(r.log.closed, [1]);
});

test('a download keeps its page alive for 10 minutes, then it can be closed to save memory', () => {
	const r = rig({ maxLive: 1 });

	r.add(1, 'a');
	r.add(2, 'b');
	r.set.active(2);
	r.tabs.get(1).downloads.set({}, r.clock() - 60_000); // started a minute ago
	r.views.enforceCap(new Set([2]));
	assert.deepEqual(r.log.closed, []);
	r.now(r.clock() + 11 * 60_000); // a trickle that has gone on for 11 minutes
	r.views.enforceCap(new Set([2]));
	assert.deepEqual(r.log.closed, [1]);
});

test('the tab list: the person never sees a job tab, an agent sees all its own chat\'s', () => {
	const r = rig({ maxLive: 5 });

	r.add(1, 'a');
	r.add(2, 'a', { job: true });
	r.add(3, JOB, { job: true });
	assert.deepEqual(r.views.listOf('a').map((t) => t.tab), [1]);
	assert.deepEqual(r.views.listOf('a', true).map((t) => t.tab), [1, 2]);
	r.set.openChat('a'); // the open chat: the agent still sees its own hidden tab
	assert.deepEqual(r.views.listOf('a', true).map((t) => t.tab), [1, 2]);
	assert.deepEqual(r.views.listOf('a').map((t) => t.tab), [1]);
});

test('the page\'s own calls: a new chat takes the draft\'s tabs; a deleted chat loses its pages', () => {
	const r = rig({ maxLive: 5 });

	r.add(1, DRAFT);
	r.add(2, 'gone');
	r.views.adoptDraft('made');
	assert.equal(r.reg.ownerOf(1), 'made');
	assert.equal(r.views.reach(1, { chat: 'made' }).id, 1);
	r.views.forgetChat('gone');
	assert.deepEqual(r.log.closed, [2]);
	assert.equal(r.reg.get(2), null);
	assert.throws(() => r.views.reach(1, { chat: 'other' }), /is not open/);
});
