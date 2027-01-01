// The in-app browser: a real, visible browser window with tabs that the model can drive and the person can
// watch, click in, or take over. (The headless one, for work that needs no watching, is a container: store/src/chatstore/browser.py.)
//
// It is a window of its own beside the chat. It has a toolbar (tabs, address bar, "take over") and one page view
// per tab. Pages run in their own session (`persist:agent-browser`): the person's real browser's cookies and logins
// are never there; a login done here stays here. Pages get no Node, no preload, and no permissions (camera, location...).
//
// What a page may reach is limited like the sandbox's proxy limits it: only http(s), and every address the name
// resolves to must be a public internet address. localhost, the LAN, cloud metadata and file: are refused.
//
// Every action answers in the same shape as browser/headless_daemon.py, so the model's tools do not care which one ran.
const { createNotifier } = require('../notify');
const { BrowserWindow, Menu, MenuItem, Notification, WebContentsView, app, clipboard, ipcMain, nativeImage, nativeTheme, session, shell, systemPreferences } = require('electron');
const { spawn } = require('node:child_process');
const logins = require('./logins');
const { guardAct, guardInput, guardOpen, guardRead, movedAway, movedText, siteOf } = require('./host-guard');
const { chatFor, createDownloads } = require('./downloads');
const { DRAFT, JOB, createChatTabs } = require('./chat-tabs');
const { createSaver, readSaved } = require('./chat-tabs-file');
const { isPrivateAddress, urlAllowed } = require('./public-address');
const { createLocalAccess, fromAllow } = require('./local-access');
const localPorts = require('../local-ports');
const { createStage } = require('./stage');
const { createChatViews } = require('./chat-views');
const { MAX_DIALOGS, answerDialogs, attachFile, dialogEventCounts, endDialogGuard, guarded: withDialogGuard, parseKey, privateCopy, sendKey, sweepCopies, waitMs } = require('./control');
const { createCursor } = require('./cursor');
const { createCursorPref } = require('./cursor-pref');
const { createOverlays } = require('./overlays');
const { createAsk, createAskScript, createPickScript, pictureCssSize, tabIdentity, wholePageClip } = require('./ask');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const { isPackagedApp, resourceRoot } = require('../lib');

const PARTITION = 'persist:agent-browser';
const PAGE_SCRIPT = fs.readFileSync(path.join(resourceRoot({ packaged: isPackagedApp(app), resourcesPath: process.resourcesPath }), 'browser', 'page_script.js'), 'utf8');
const PICK_LAYER = fs.readFileSync(path.join(resourceRoot({ packaged: isPackagedApp(app), resourcesPath: process.resourcesPath }), 'browser', 'pick_layer.js'), 'utf8');
const BAR_HEIGHT = 84;
const MAX_EVAL_CHARS = 4000;
const MAX_TABS = 12;
const LOOKUP_MS = 1000; // the page's answer to "where is it now" after the pointer glided: a page that does not answer is refused, never waited for until the action limit
const LOOKUP_TIMEOUT = Symbol('lookup timeout');
const MOVED_PX = 12; // an element that moved more than this while the pointer glided to it is not clicked
const ACTION_TIMEOUT_MS = Number(process.env.LLAMA_BROWSER_ACTION_TIMEOUT_MS) || 60_000; // (the env override is for the test)
const PROXY_SCRIPT = path.join(resourceRoot({ packaged: isPackagedApp(app), resourcesPath: process.resourcesPath }), 'store', 'src', 'chatstore', 'egress_proxy.py');
const NAV_WAIT_MS = 8000;

// ---- the controller ----------------------------------------------------------------------------------

/**
 * `dataDir` + `saveDownload(chat, body)`: where downloads are staged and how the store is asked to keep them (browser/downloads.js). Without them a download is cancelled.
 * `network` is for tests only: `{ allow(url), proxy: false }` replaces the public-internet check and the egress proxy so a spec can serve pages from a local fake server.
 */
/** What a callback that is not given does: nothing. It is typed with what the real one is called with: a bare `() => {}` default is typed as taking no arguments, so tsc rejects every call that passes one. */
/** @type {(message: string) => void} */
const noLog = () => {};
/** @type {(words: { text: string, title: string, url: string }) => void} */
const noPin = () => {};
/** @type {(selection: { ok: boolean }) => void} */
const noAsk = () => {};

function createBrowserController({ parent = () => null, onLog = noLog, onWantPanel = () => {}, onPinWords = noPin, onAskWords = noAsk, onAskShortcut = () => {}, sessionFor = null, dataDir = null, saveDownload = null, userDownloadsDir = null, network = null } = {}) {
	const downloads = dataDir && saveDownload ? createDownloads({ dataDir, saveTo: saveDownload, userDir: userDownloadsDir, onLog }) : null;
	const tabs = new Map(); // id -> { id, view, hidden, parked, busy, ... } for every LIVE page, whichever chat owns it (reg has the owners, and the pages that are not loaded)
	const access = network?.allow ? fromAllow(network.allow) : createLocalAccess({ dataDir, tabs }); // "This is my own Mac": the page-by-page address rule (local-access.js)
	const canReach = (url, who) => access.check(url, who).then((r) => r.ok);
	let openChat = null; // the chat open in the window the person is looking at (null: the new-chat page). Only the `openChat` action changes it. The person's calls act on ITS tabs
	const reg = createChatTabs(); // who owns each tab, the tab each chat shows, what is saved (chat-tabs.js)
	const openKey = () => openChat ?? DRAFT;
	let runs = 0;
	let win = null;
	let bar = null;
	let nextId = 1;
	let active = null; // the tab the OPEN chat shows (every other chat's is reg.activeOf)
	const stage = createStage(); // where a page that is not in front lives (stage.js)
	// each chat's tab addresses are kept between runs (chat-tabs-file.js): addresses only
	const tabsFile = dataDir ? path.join(dataDir, 'browser-tabs.json') : null;
	const saver = tabsFile ? createSaver({ file: tabsFile, build: () => reg.toSaved((id) => { const wc = tabs.get(id)?.view.webContents; return wc && !wc.isDestroyed() ? { url: wc.getURL(), title: wc.getTitle() } : null; }) }) : null;

	if (tabsFile) reg.restore(readSaved(tabsFile), () => nextId++);
	// which page is in front, parked, closed to save memory, or reachable by a caller: chat-views.js (the functions are declared below; they are only called later)
	const { adoptDraft, closeTab, dropView, enforceCap, ensureLive, forgetChat, listOf, liveTab, park, reach, release, show, showTab, switchChat, tab, unpark } = createChatViews({
		reg, tabs, stage, onLog, canReach, endDialogGuard, forgetAccess: (id) => access.forget(id),
		parent: () => parent(), win: () => win,
		getActive: () => active, setActive: (id) => (active = id),
		getOpenChat: () => openChat, setOpenChat: (chat) => (openChat = chat),
		placeActive: () => placeActive(), push: () => push(), addTab: (options) => addTab(options),
		guardSession: () => guardSession(), settle: (wc) => settle(wc),
		hideCursor: () => cursor.hide(), // the pointer belongs to the page in front: a new page in front, or a page closed, takes it down
		onSwitch: () => (dockedAt = 0) // the rectangle on hand is the chat just left's: the incoming page stays hidden until its own panel says where it is
	});
	const askScript = createAskScript(PAGE_SCRIPT); // the ask routes run the page script in an isolated world, the agent's own actions below in the page's
	// Ask about the live page (ask.js): the person's selection, the right-click item and the menu key; the password rule is in there
	// what is PAINTED decides which words a pick or the whole page may give (browser/pixels.js): the pictures it looks at are the app's own captures of the page view
	const capture = {
		page: async (wc, clip) => {
			let shot = await wholePage(wc, clip);

			// the debugger can be busy for a moment (another capture just ended): one more try before the page is taken as not capturable
			if (!shot) {
				await new Promise((r) => setTimeout(r, 200));
				shot = await wholePage(wc, clip);
			}

			if (!shot) return null;
			const image = nativeImage.createFromBuffer(Buffer.from(shot.png, 'base64'));
			const { width, height } = image.getSize();

			return { cssH: shot.css.height, cssW: shot.css.width, data: image.toBitmap(), height, width };
		},
		viewport: async (wc) => {
			const image = await wc.capturePage();
			const { width, height } = image.getSize();

			return { data: image.toBitmap(), height, width };
		}
	};
	const ask = createAsk({ active: () => (active && tabs.get(active) ? { hidden: tabs.get(active).hidden, wc: tabs.get(active).view.webContents } : null), capture, onShortcut: onAskShortcut, onWords: onAskWords, pick: createPickScript(PICK_LAYER), script: askScript });
	// The agent's pointer (browser/cursor.js): a small view of its own above the page, shown only while the page is on screen and the person is not in the way.
	const cursorPref = createCursorPref(dataDir);
	const windowOf = (t) => [win, parent()].find((w) => w && !w.isDestroyed() && w.contentView.children.includes(t.view)) ?? null;
	const cursor = createCursor({
		View: WebContentsView,
		enabled: () => cursorPref.get(),
		file: path.join(__dirname, 'cursor.html'),
		host: windowOf,
		onLog,
		reduced: () => {
			try { return systemPreferences.getAnimationSettings().prefersReducedMotion === true; } catch { return false; }
		},
		shown: (t) => {
			const w = windowOf(t);

			return Boolean(w && t.id === active && !t.hidden && !paused && !frozen && !staleHidden && !ask.picking() && t.view.getVisible() && w.isVisible() && !w.isMinimized() && !t.view.webContents.isDestroyed());
		},
		zoom: (t) => (t.view.webContents.getZoomFactor() > 0 ? t.view.webContents.getZoomFactor() : 1)
	});
	const cursorSync = () => cursor.sync(active ? tabs.get(active) : null);
	// Margin's own overlay above the page (browser/overlays.js): the ask toolbar and the comment box. Z-order page < cursor < toolbar < comment box: it is laid on top after the cursor, every time the page is placed.
	const overlays = createOverlays({
		View: WebContentsView,
		active: () => (active ? tabs.get(active) ?? null : null),
		dataDir,
		file: path.join(__dirname, 'ask-overlay.html'),
		focusPage: (t) => { try { if (!t.view.webContents.isDestroyed()) t.view.webContents.focus(); } catch { /* the page is gone */ } },
		ipcMain,
		onLog,
		parent: () => parent(),
		preload: path.join(__dirname, 'ask-overlay-preload.js'),
		rect: async (_t, id) => {
			const r = await ask.pickRect({ id });

			return r.ok ? { ...r.rect, vh: r.vh, vw: r.vw } : null;
		},
		send: (event) => {
			const main = parent();

			if (main && !main.isDestroyed() && !main.webContents.isDestroyed()) main.webContents.send('browser:ask-overlay', event);
		},
		shown: (t) => {
			const w = windowOf(t);

			return Boolean(dock && w && t.id === active && !t.hidden && !paused && !frozen && !staleHidden && t.view.getVisible() && w.isVisible() && !w.isMinimized() && !t.view.webContents.isDestroyed());
		},
		windowOf,
		zoom: () => zoomOf(parent())
	});

	let paused = false; // the person has taken over: the model's actions are refused
	let lastPopup = 0;
	const quietMenu = new WeakMap(); // a page (webContents) -> until when the system's right-click menu stays down because the model right-clicked

	const ses = () => (sessionFor ? sessionFor() : session.fromPartition(PARTITION)); // sessionFor: a test's fake store
	let guarded = null; // a promise: the guard is ready when it resolves
	let proxy = null; // the egress proxy process

	/**
	 * Starts the same egress proxy the sandbox uses, on 127.0.0.1, and sends every request of this browser through
	 * it (loopback included). The proxy connects to the address it checked, so a name that changes its answer between
	 * our check and Chromium's own lookup (DNS rebinding) gets nowhere. If it cannot start, nothing opens.
	 */
	async function startProxy() {
		const port = await new Promise((resolve, reject) => {
			const probe = net.createServer().listen(0, '127.0.0.1', () => {
				const { port: p } = probe.address();

				probe.close(() => resolve(p));
			});

			probe.on('error', reject);
		});

		proxy = spawn('python3', [PROXY_SCRIPT], { env: { ...process.env, PROXY_MODE: 'open', PROXY_PORT: String(port), PROXY_BIND: '127.0.0.1', ...(dataDir ? { PROXY_LOCAL_DIR: path.join(dataDir, 'local-access') } : {}) }, stdio: ['ignore', 'ignore', 'ignore'] });
		localPorts.set('proxy', port); // its own listener is one of Margin's ports: refused on every local address
		proxy.on('exit', () => (proxy = null, localPorts.clear('proxy')));
		for (let i = 0; i < 50; i++) {
			const up = await new Promise((resolve) => net.connect(port, '127.0.0.1').on('connect', function () { this.end(); resolve(true); }).on('error', () => resolve(false)));

			if (up) {
				await ses().setProxy({ mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${port}`, proxyBypassRules: '<-loopback>' });

				return;
			}
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error('the safe-internet proxy for the browser did not start (is python3 installed?)');
	}

	function guardSession() {
		if (!guarded) {
			guarded = (network?.proxy === false ? Promise.resolve() : startProxy()).then(installGuards);
			guarded.catch(() => (guarded = null)); // try again next time
		}

		return guarded;
	}

	function installGuards() {
		const s = ses();

		s.webRequest.onBeforeRedirect((details) => access.redirected(details)); // which hop of a navigation was public (local-access.js)
		s.webRequest.onBeforeRequest(async (details, callback) => {
			const allowed = await access.request(details);

			if (!allowed) onLog(`blocked ${details.url}`);
			callback({ cancel: !allowed });
		});
		// a page may start more than one download (a site's own "export all"); every other permission stays refused
		s.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'automatic-downloads' && Boolean(downloads)));
		// every download is saved (browser/downloads.js), to the chat that last drove the tab or, failing that, the chat that owns it; with no store to hand it to, it is cancelled
		s.on('will-download', (event, item, wc) => {
			if (!downloads) return event.preventDefault();
			const owner = [...tabs.values()].find((t) => t.view.webContents === wc);

			if (owner) {
				owner.downloads.set(item, Date.now()); // the page stays alive while it downloads (for 10 minutes at most: chat-views.js)
				item.once('done', () => owner.downloads.delete(item));
			}
			downloads.handle(item, { chat: chatFor({ driving: owner?.driving?.chat ?? null, hidden: !owner || owner.hidden, front: Boolean(owner) && owner.id === active && !owner.parked, owner: owner ? reg.ownerOf(owner.id) : null }), pageUrl: wc && !wc.isDestroyed() ? wc.getURL() : '' });
		});
	}

	function state() {
		return {
			tabs: listOf(openKey()).map((t) => ({ id: t.tab, title: t.title || t.url || 'New tab', url: t.url })),
			active,
			paused,
			url: active && tabs.get(active) ? tabs.get(active).view.webContents.getURL() : ''
		};
	}

	function push() {
		saver?.touch();
		if (bar && !bar.webContents.isDestroyed()) bar.webContents.send('bar:state', state());
	}

	// Docked: the active tab is shown inside the chat window, over the side panel's browser area (a real page:
	// scroll, type, sign in), instead of in the browser's own window. `dock` is that area, in the chat window.
	let dock = null; // the area, in the chat page's own pixels (CSS px: what getBoundingClientRect answers), plus the page size it was measured in
	let dockedAt = 0; // when the page last said the area (every second while docked): silence means the page is gone, hung or reloading
	let staleSince = 0; // since when the area no longer fits the window (0 = it fits)
	let staleHidden = false; // the docked page is hidden because the area is stale
	const STALE_AFTER_MS = 150; // a window being dragged is out of step for a frame or two: only a mismatch that lasts hides the page
	const SILENT_AFTER_MS = 5000; // the page says the area every second

	/**
	 * Is the area still the one for THIS window? The page reports the size of its own viewport (vw x vh, CSS px) with the area.
	 * The window's content size divided by the zoom factor must be that size. When it is not, the area was measured in another
	 * window size or zoom (the window moved on and the page has not said so yet): its numbers mean nothing here.
	 */
	function dockFits(main, f) {
		if (!dock) return false;
		if (!dock.vw || !dock.vh) return true; // an older page that does not say: trust it (the idle re-sync keeps it fresh)
		const [cw, ch] = main.getContentSize();

		return Math.abs(dock.vw * f - cw) <= Math.max(2, f * 2) && Math.abs(dock.vh * f - ch) <= Math.max(2, f * 2);
	}

	function zoomOf(main) {
		const z = main && !main.isDestroyed() && !main.webContents.isDestroyed() ? main.webContents.getZoomFactor() : 1;

		return Number.isFinite(z) && z > 0 ? z : 1;
	}

	/**
	 * The area in WINDOW pixels, which is what a native view is placed in. The page measures in CSS px, and Cmd +/- (or
	 * Zoom In / Out in the View menu) scales the page's pixels against the window's, so every CSS value is multiplied by the
	 * chat page's current zoom factor. Without that the page lands left of and smaller than the panel it belongs over.
	 */
	function dockBounds() {
		const main = parent();
		const f = zoomOf(main);
		const [cw, ch] = main && !main.isDestroyed() ? main.getContentSize() : [Infinity, Infinity];
		const x = Math.round(dock.x * f);
		const y = Math.round(dock.y * f);

		return { x, y, width: Math.max(0, Math.min(Math.round(dock.width * f), cw - x)), height: Math.max(0, Math.min(Math.round(dock.height * f), ch - y)) };
	}

	/**
	 * The ONE place the docked page's rectangle is set: every trigger below calls it, and an idle timer repeats it, so it is never stale.
	 * A rectangle that does not fit the window, or that the page stopped repeating, HIDES the page: a missing page is better than one in the wrong place.
	 */
	function syncDock() {
		const t = active && tabs.get(active);

		if (!dock || frozen || !t) return;
		const main = parent();

		if (!main || main.isDestroyed() || !main.contentView.children.includes(t.view)) return;
		const now = Date.now();
		const stale = !dockFits(main, zoomOf(main)) || now - dockedAt > SILENT_AFTER_MS;

		if (stale) {
			staleSince ||= now;
			if (now - staleSince >= STALE_AFTER_MS || now - dockedAt > SILENT_AFTER_MS) {
				if (!staleHidden) t.view.setVisible(false);
				staleHidden = true;
				cursor.hide();
				overlays.sync(); // hidden with the page
			}

			return;
		}
		staleSince = 0;
		if (staleHidden) {
			t.view.setVisible(true);
			staleHidden = false;
		}
		const next = dockBounds();
		const had = t.view.getBounds();

		if (had.x !== next.x || had.y !== next.y || had.width !== next.width || had.height !== next.height) {
			t.view.setBounds(next);
			cursor.hide(); // the page moved under the pointer
		}
		overlays.sync(); // the toolbar and the comment box follow the live area (and are hidden when the page is not on show): every trigger above ends here
	}

	let syncTimer = null;
	let watched = null;
	const EVENTS = ['resize', 'move', 'moved', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen', 'enter-html-full-screen', 'leave-html-full-screen', 'show'];

	/** While docked: follow every event that moves or resizes the chat window (or its scale), plus an idle re-sync as a safety net. */
	function watchDock() {
		const main = parent();

		if (!syncTimer) {
			syncTimer = setInterval(syncDock, 150);
			syncTimer.unref?.();
		}
		if (!main || main.isDestroyed() || main === watched) return;
		unwatchDock();
		watched = main;
		for (const e of EVENTS) main.on(e, syncDock);
		main.webContents.on('zoom-changed', syncDock);
		main.webContents.on('did-finish-load', syncDock);
		main.once('closed', () => { if (watched === main) watched = null; });
	}

	function unwatchDock() {
		const main = watched;

		watched = null;
		if (!main || main.isDestroyed()) return;
		for (const e of EVENTS) main.removeListener(e, syncDock);
		if (!main.webContents.isDestroyed()) {
			main.webContents.removeListener('zoom-changed', syncDock);
			main.webContents.removeListener('did-finish-load', syncDock);
		}
	}

	function stopWatchingDock() {
		clearInterval(syncTimer);
		syncTimer = null;
		unwatchDock();
	}

	function host() {
		const main = parent();

		return dock && main && !main.isDestroyed() ? main : win;
	}

	let docks = 0; // how many times the page was placed (the side panel's flicker check)
	let attaches = 0; // how many times a view was put on a window (each one can flash)

	// Mark up (a picture of the live page is being marked): the page is HIDDEN, not moved, so it keeps its size and nothing reflows
	let frozen = false;

	function placeActive() {
		if (frozen) return; // hidden under the layer: placed again when Mark up lets go (markupRelease)
		placeActiveNow();
	}

	/** Every page visible again (the stale-area hide is over, or the page is being placed anew); a page hidden under Mark up stays hidden. */
	function unhideStale() {
		const was = staleHidden;

		staleHidden = false;
		if (was && !frozen) for (const t of tabs.values()) if (!t.view.webContents.isDestroyed()) t.view.setVisible(true);

		return was;
	}

	function placeActiveNow() {
		const wasHidden = unhideStale();

		if (wasHidden && dock) staleSince = Date.now() - STALE_AFTER_MS; // placed anew while the area is still stale: hide again at once
		placeActiveInner();
		if (dock) syncDock();
		cursorSync(); // a re-dock puts the page above the pointer: lay it on top again
		overlays.sync(); // and the toolbar and the comment box above the pointer
	}

	function placeActiveInner() {
		const main = parent();
		const t0 = active && tabs.get(active);
		const target0 = host();

		// already on the right window: only move it (taking a view off and putting it back flashes)
		if (t0 && target0 && !target0.isDestroyed() && target0.contentView.children.includes(t0.view)) {
			const others = [...tabs.values()].filter((t) => t !== t0);
			const stray = others.some((t) => [win, main].some((w) => w && !w.isDestroyed() && w.contentView.children.includes(t.view)));

			if (!stray) {
				if (target0 === win) layout();
				else t0.view.setBounds(dockBounds());

				return;
			}
		}
		for (const t of tabs.values()) {
			for (const w of [win, main]) if (w && !w.isDestroyed() && w.contentView.children.includes(t.view)) w.contentView.removeChildView(t.view);
			if (!t.hidden && t.id !== active) park(t);
		}
		const t = active && tabs.get(active);

		if (!t) return;
		const target = host();

		if (!target || target.isDestroyed()) return park(t);
		unpark(t);
		target.contentView.addChildView(t.view);
		attaches += 1;
		if (target === win) layout();
		else t.view.setBounds(dockBounds());
	}

	function layout() {
		if (!win || win.isDestroyed()) return;
		const [w, h] = win.getContentSize();

		bar.setBounds({ x: 0, y: 0, width: w, height: BAR_HEIGHT });
		for (const t of tabs.values()) if (!t.parked && !t.hidden && !(dock && t.id === active)) t.view.setBounds({ x: 0, y: BAR_HEIGHT, width: w, height: Math.max(0, h - BAR_HEIGHT) });
	}

	// The browser's own window is shown only when the person asks for it (the menu). Pages the model opens go into the
	// chat window's side panel (the page is told to open it), so a model opening Gmail never throws a window on the screen.
	function ensureWindow(explicit = false) {
		if (win && !win.isDestroyed()) return;
		const main = parent();
		const where = main && !main.isDestroyed() ? main.getBounds() : null;

		// A native macOS window: the system title bar with its traffic lights inset into our toolbar, the
		// system's frosted "sidebar" material behind it (it follows light and dark mode by itself).
		win = new BrowserWindow({
			width: 980, height: 800, title: 'Agent browser',
			titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 14 },
			vibrancy: 'sidebar', visualEffectState: 'followWindow', backgroundColor: '#00000000',
			...(where ? { x: where.x + Math.min(80, where.width / 10), y: where.y + 40 } : {}),
			show: false
		});
		bar = new WebContentsView({
			webPreferences: { preload: path.join(__dirname, 'bar-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
		});
		win.contentView.addChildView(bar);
		bar.webContents.loadFile(path.join(__dirname, 'bar.html'));
		win.on('resize', layout);
		// a two-finger swipe on the trackpad goes back and forward, like every Mac browser
		win.on('swipe', (_event, direction) => {
			if (direction === 'left') bar_.back();
			if (direction === 'right' && active) tabs.get(active).view.webContents.navigationHistory.goForward();
		});
		win.on('closed', () => {
			// closing the window closes the pages of the chat it shows; another chat's pages (and a job's) are on the stage and stay
			for (const id of reg.idsOf(openKey())) {
				const t = tabs.get(id);

				if (t) dropView(t);
				reg.remove(id);
			}
			active = null;
			win = null;
			bar = null;
		});
		layout();
		const chatWindow = parent();

		if (explicit || !chatWindow || chatWindow.isDestroyed()) win.show(); // no chat window to put the page in (or the person asked): show the browser's own window
	}

	/**
	 * A page for a tab. `chat` owns it (default: a scheduled job's tab is a job's, any other is the open chat's); a tab of a chat that is not on screen is parked at once and does
	 * not open the panel. `id` is a tab that was not loaded (restored, or closed to save memory) coming back; `quiet` does not open the panel (it was not asked for just now).
	 */
	function addTab({ background = false, hidden = false, driving = null, chat = hidden ? JOB : openKey(), id: again = null, quiet = false } = {}) {
		if (again === null && reg.count(chat) >= MAX_TABS) throw Object.assign(new Error(`${MAX_TABS} tabs are open: close some first`), { code: 'tab-limit' }); // the code, not the words: an address in another error's text cannot pass for it
		const onScreen = chat === openKey();

		if (!hidden && onScreen) ensureWindow(); // a job's tab needs no window: it must not pop one up
		if (!hidden && onScreen && !quiet) onWantPanel(); // and the person's page belongs in the side panel: open it there
		const id = again ?? nextId++;
		const view = new WebContentsView({ webPreferences: { session: ses(), contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, preload: path.join(__dirname, 'no-webrtc-preload.js'), sandbox: true, backgroundThrottling: !hidden } }); // (the preload only removes WebRTC, in every frame)
		const wc = view.webContents;

		wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); // WebRTC's UDP skips the proxy: with local addresses allowed it would be a way round every rule above
		wc.on('did-stop-loading', () => access.settled(id)); // however a navigation ended (loaded, failed, a 204, a download), the local redirects it was allowed are over
		ask.track(wc); // counts navigations, so a frozen picture is never paired with the words of another page (ask.js)
		// a link that wants a new window becomes a new tab here
		// (never while the person has the browser, at most one a second, and it opens behind the tab you are looking at)
		wc.setWindowOpenHandler(({ url }) => {
			if (paused || hidden || Date.now() - lastPopup < 1000) return { action: 'deny' }; // (a job's tab opens no popups)
			const owner = reg.ownerOf(id); // read now, not after the address check below: the opener may be closed by then, and a pop-up of a page no chat owns is nobody's to open

			if (owner === null) return { action: 'deny' };
			lastPopup = Date.now();
			const opener = tabs.get(id)?.driving ?? null; // a page an agent action opened is that action's too

			const opened = openUrl(url, { background: true, driving: opener, chat: owner }, id).catch(() => null);

			opener?.popups?.push(opened); // the call that caused it says the new tab's name in its answer (run)

			return { action: 'deny' };
		});
		// the system's own right-click menu, with the page's own actions in it
		wc.on('context-menu', async (_event, params) => {
			if ((quietMenu.get(wc) ?? 0) > Date.now()) return; // the model's own right-click: the page's own menu runs, the system's does not pop up over the person's screen
			const picked = params.selectionText && !hidden ? await ask.readSelection(wc, params) : null; // ONE read for the Ask and the Pin items (a selection in a password field is replaced)
			const asked = picked ? ask.menuWords(wc, params, picked) : null;

			if (wc.isDestroyed()) return;
			const menu = new Menu();
			const add = (item) => menu.append(new MenuItem(item));

			if (params.linkURL) {
				add({ label: 'Open Link in New Tab', click: () => {
					const owner = reg.ownerOf(id); // at the click, before the address check (the page may be closed by then)

					if (owner !== null) void openUrl(params.linkURL, { chat: owner }, id).catch(() => {});
				} });
				add({ label: 'Open Link in Default Browser', click: () => /^https?:/.test(params.linkURL) && shell.openExternal(params.linkURL) });
				add({ label: 'Copy Link Address', click: () => clipboard.writeText(params.linkURL) });
				add({ type: 'separator' });
			}
			if (params.selectionText) add({ role: 'copy' });
			// "Pin selected words" (docs/plans/pins.md, pin from the Browser): only the words the person selected, with the page's address and title. It is a
			// press by the person, never made by the page or the model, and a hidden tab (a scheduled job's) has no menu.
			if (params.selectionText && !hidden) {
				const words = ask.pinWords(wc, picked);

				if (words) add({ label: 'Pin Selected Words', click: () => onPinWords(words) });
			}
			if (asked) add({ label: 'Ask About Selected Words', click: () => onAskWords({ ok: true, ...asked }) });
			if (params.isEditable) add({ role: 'paste' });
			if (params.mediaType === 'image') add({ label: 'Copy Image Address', click: () => clipboard.writeText(params.srcURL) });
			if (menu.items.length) add({ type: 'separator' });
			add({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() });
			add({ label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() });
			add({ label: 'Reload', click: () => wc.reload() });
			add({ type: 'separator' });
			add({ label: 'Inspect Element', click: () => wc.inspectElement(params.x, params.y) });
			menu.popup({ window: win });
		});
		// a tab that moves to another site: the dialogs that follow are not those of the page the model was driving
		let lastSite = null;

		wc.on('did-navigate', (_event, address) => {
			const site = siteOf(address);

			if (lastSite !== null && site !== lastSite) endDialogGuard(wc);
			lastSite = site;
		});
		wc.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => isMainFrame && !inPlace && id === active && cursor.hide()); // only the tab in front has a pointer
		for (const event of ['page-title-updated', 'did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading']) wc.on(event, push);
		tabs.set(id, { id, view, hidden, parked: false, busy: 0, downloads: new Map(), driving, late: [], lateMore: 0 }); // `driving`: { chat, run } while an agent action of that chat is acting on this tab (browser/downloads.js, chatFor)
		if (again === null) reg.add({ id, chat, job: hidden });
		else reg.wake(id);
		// in front only if it is the tab its chat shows and that chat is open; a new tab behind another (background) and any tab of a chat that is not on screen wait on the stage
		const front = again === null ? !(background && active) : reg.activeOf(chat) === id;

		if (hidden) {
			stage.add(view);
			push();
		} // a scheduled job's tab: never shown, never focused, never docked
		else if (!onScreen || !front) {
			park(tabs.get(id));
			if (again === null && (!onScreen ? !background || reg.activeOf(chat) === null : false)) reg.setActive(chat, id);
			push();
		} else showTab(id);
		enforceCap(new Set([id]));

		return id;
	}

	async function settle(wc) {
		const until = Date.now() + NAV_WAIT_MS;

		await new Promise((r) => setTimeout(r, 150)); // let a click that navigates start before asking
		while (wc.isLoading() && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
	}

	async function where(wc) {
		await settle(wc);

		return { url: wc.getURL(), title: wc.getTitle() };
	}

	/** @param {string} url @param {{ background?: boolean, hidden?: boolean, driving?: object | null, chat?: string }} [options] @param {number | null} [from] */
	async function openUrl(url, { background = false, hidden = false, driving = null, chat } = {}, from = null) {
		const verdict = await access.check(url, { kind: hidden ? 'job' : from !== null ? 'page' : driving ? 'model' : 'person', tab: from }); // `from`: a page opened it (a pop-up or a link): only a page on a local address may open a local one

		if (!verdict.ok) throw new Error(verdict.text);
		await guardSession();
		// a page opened while another is showing loads behind it and swaps in once it has loaded: showing it at once
		// puts a blank page over the one you were reading, and closing it again swaps back (it reads as a flicker)
		const swapWhenLoaded = !background && !hidden && (chat ?? openKey()) === openKey() && Boolean(active && tabs.get(active));
		const id = addTab({ background: background || swapWhenLoaded, hidden, driving, chat });
		const wc = tabs.get(id).view.webContents;

		access.grant(id, url);
		let status = null;

		wc.once('did-navigate', (_event, _url, code) => (status = code));
		try {
			await Promise.race([
				wc.loadURL(url),
				new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 30_000))
			]);
		} catch (error) {
			if (String(error.message).includes('ERR_ABORTED') === false && wc.getURL() === '') {
				closeTab(id);
				throw new Error(`could not open ${url}: ${String(error.message).split('\n')[0].slice(0, 200)}`);
			}
		}
		await settle(wc);
		if (swapWhenLoaded && tabs.has(id) && !paused) showTab(id);

		return { tab: id, url: wc.getURL(), title: wc.getTitle(), status };
	}

	async function script(wc, action, arg) {
		const raw = await wc.executeJavaScript(`(${PAGE_SCRIPT})(${JSON.stringify(action)}, ${JSON.stringify(arg ?? null)})`);

		return JSON.parse(raw);
	}

	/** Checked right before every input event: the person may take over while an action is under way. */
	function live() {
		if (paused) throw new Error('The person took over the browser: nothing more was done.');
	}

	function click(wc, x, y, check, { button = 'left', double = false } = {}) {
		live();
		if (check) check(); // the tab may have moved to another site since the call began
		wc.focus();
		const at = { x: Math.round(x), y: Math.round(y) };
		const press = (clickCount) => {
			wc.sendInputEvent({ type: 'mouseDown', ...at, button, clickCount });
			wc.sendInputEvent({ type: 'mouseUp', ...at, button, clickCount });
		};

		if (button === 'right') quietMenu.set(wc, Date.now() + 1500);
		wc.sendInputEvent({ type: 'mouseMove', ...at });
		press(1);
		if (double) press(2);
	}

	/** The pointer moves onto a point and nothing is pressed (menus that open on hover). */
	function hover(wc, x, y, check) {
		live();
		if (check) check();
		wc.focus();
		// two moves, the first just off the point: a page that has had no pointer yet only sees "entered" on the second
		wc.sendInputEvent({ type: 'mouseMove', x: Math.max(0, Math.round(x) - 3), y: Math.max(0, Math.round(y) - 3) });
		wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) });
	}

	function key(wc, name, check) {
		live();
		if (check) check();
		sendKey(wc, parseKey(name)); // a key or an allowed combination such as "Control+A" (parseKey is an allow-list: everything else is refused there)
	}

	const notifier = createNotifier({ Notification, app, parent, onLog });
	let lastTold = 0;

	/** The Mac's own ways of saying "come back": a Dock bounce and a notification (at most one a minute). */
	function needPerson(message) {
		if (Date.now() - lastTold < 60_000) return;
		lastTold = Date.now();
		notifier.notify({ title: 'Agent browser', body: message, bounce: true });
	}

	const gone = (ref) => ({ ok: false, error: `there is no element ${ref} on this page: take a new snapshot` });

	// ---- Mark up: a picture of the live page, then the words under the person's marks (docs/plans/annotate.md 5.1) ----
	let frozenMark = null; // { id, mark }: the tab and the address and navigation count when its picture was taken (marksContext refuses once they differ)

	function markupTab(args) {
		const id = Number(args.tab) || active;

		return { id, wc: tab(id) };
	}

	/** The whole page as one picture (Chromium's own capture beyond the viewport), `clip` being its capped size (wholePageClip). Null when it cannot be done (DevTools has the page). */
	async function wholePage(wc, clip) {
		const ours = !wc.debugger.isAttached(); // the model's dialog answering may hold it for a moment: use it, never take it over

		try {
			if (ours) wc.debugger.attach('1.3');
		} catch {
			return null;
		}
		try {
			const shot = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true, clip: { x: 0, y: 0, width: clip.width, height: clip.height, scale: 1 } });

			const head = Buffer.from(shot.data.slice(0, 48), 'base64'); // the PNG says its own size (the width and height are at bytes 16 and 20)

			return { png: shot.data, width: head.readUInt32BE(16), height: head.readUInt32BE(20), css: { width: clip.width, height: clip.height }, cut: clip.cut };
		} catch {
			return null;
		} finally {
			if (ours) try { wc.debugger.detach(); } catch { /* already gone */ }
		}
	}

	const MOVED = { ok: false, reason: 'changed', error: 'The page changed while it was being captured, so nothing was taken from it.' };

	async function markupCapture(args) {
		const { id, wc } = markupTab(args);
		// the address and title on the card are the TAB's (never the page's claim), and only for a web address
		const who = tabIdentity(wc);

		if (!who) return { ok: false, error: 'Margin can only ask about a web page it opened, not this address.' };
		const was = ask.mark(wc);
		const probe = await askScript(wc, 'probe');
		const clip = args.fullPage === true ? wholePageClip(probe) : null;

		if ((args.fullPage === true && !clip) || !(Number.isFinite(probe.width) && probe.width > 0)) return { ok: false, error: 'This page did not give a usable size, so nothing was captured.' };
		/** @type {{ png: string, width: number, height: number, cut: boolean, css?: { width: number, height: number } } | null} `css` only on a whole-page capture; a viewport capture is sized from the picture (pictureCssSize) */
		let shot = clip ? await wholePage(wc, clip) : null;
		let mode = 'page';

		if (!shot) {
			const image = await wc.capturePage();
			const { width, height } = image.getSize();

			shot = { png: image.toPNG().toString('base64'), width, height, cut: false };
			mode = 'viewport';
		}
		const here = await askScript(wc, 'context', { origin: 'viewport', marks: [] }); // asked after the picture: the selection the picture shows

		if (ask.changed(wc, was)) return MOVED; // it moved while the picture was taken: the picture and the tab's address would be of different pages
		const { width: cssWidth, height: cssHeight } = pictureCssSize({ mode, probe, shot }); // from the picture itself: a window taller than the screen shows less than innerHeight

		frozen = true;
		cursor.hide();
		frozenMark = { id, mark: was };
		tabs.get(id)?.view.setVisible(false);

		return { ok: true, png: shot.png, width: shot.width, height: shot.height, cssWidth, cssHeight, mode, cut: shot.cut, selection: here.selection, title: who.title, url: who.url };
	}

	async function marksContext(args) {
		const { id, wc } = markupTab(args);

		// the page moved since its picture was taken (it navigated, or changed its address in page): its words are not the picture's
		if (frozenMark && frozenMark.id === id && ask.changed(wc, frozenMark.mark)) return MOVED;
		const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
		const marks = (Array.isArray(args.marks) ? args.marks : []).slice(0, 40).map((m) => ({ id: String(m.id), kind: m.kind === 'box' ? 'box' : 'point', x: n(m.x), y: n(m.y), w: n(m.w), h: n(m.h) }));

		return { ok: true, ...(await askScript(wc, 'context', { origin: args.origin === 'page' ? 'page' : 'viewport', marks, max: n(args.max) || undefined })) };
	}

	// ---- freezeFrame (C-384): a picture of the page on show, so it can stay in the panel while the divider is dragged ----
	// The chat page asks for it just before the page steps aside. DISPLAY ONLY: the picture goes back to the chat page, is shown in the panel body for the length of the drag and is
	// never stored, put in a chat or sent to a model. It is person-driven and NOT a tab action, so no tool the model has can reach it (the page sends `report` with every agent call).
	const FREEZE_LONGEST_SIDE = 1600; // pixels of the longer side
	const FREEZE_WAIT_MS = Number(process.env.LLAMA_BROWSER_FREEZE_WAIT_MS) || 1000; // (the env override is for the test)
	const FREEZE_QUALITY = 88;

	async function freezeFrame(args) {
		const id = active;
		const t = id && tabs.get(id);
		const main = parent();

		// refused whenever the page is not on show in the panel on purpose: hidden under a frozen Ask picture, hidden as stale, or taken over by the person
		if (!t || !dock || frozen || staleHidden || paused || t.view.webContents.isDestroyed()) return { ok: false, reason: 'not shown' };
		if (args.tab !== undefined && Number(args.tab) !== id) return { ok: false, reason: 'changed' };
		if (!main || main.isDestroyed() || !main.contentView.children.includes(t.view)) return { ok: false, reason: 'not docked' };
		if (typeof t.view.getVisible === 'function' && !t.view.getVisible()) return { ok: false, reason: 'not shown' };
		const bounds = t.view.getBounds();

		if (bounds.width < 1 || bounds.height < 1) return { ok: false, reason: 'not shown' };
		const wc = t.view.webContents;
		const address = wc.getURL();
		let timer;
		const image = await Promise.race([wc.capturePage().catch(() => null), new Promise((resolve) => { timer = setTimeout(() => resolve(null), FREEZE_WAIT_MS); })]);

		clearTimeout(timer);
		if (!image || image.isEmpty()) return { ok: false, reason: 'timeout' };
		// it moved while the picture was taken (another tab, another address, hidden, taken over): the picture would be of something that is not on show
		if (active !== id || !tabs.get(id) || frozen || staleHidden || paused || wc.isDestroyed() || wc.getURL() !== address) return { ok: false, reason: 'changed' };
		const size = image.getSize();
		const longest = Math.max(size.width, size.height);
		const small = longest > FREEZE_LONGEST_SIDE ? image.resize({ width: Math.max(1, Math.round((size.width * FREEZE_LONGEST_SIDE) / longest)), quality: 'good' }) : image;

		return { ok: true, url: `data:image/jpeg;base64,${small.toJPEG(FREEZE_QUALITY).toString('base64')}`, width: bounds.width, height: bounds.height };
	}

	function markupRelease() {
		const was = frozen;

		frozen = false;
		frozenMark = null;
		staleHidden = false;
		for (const t of tabs.values()) if (!t.view.webContents.isDestroyed()) t.view.setVisible(true);
		if (was) placeActiveNow();
		else if (dock) syncDock();

		return { ok: true };
	}

	/** The chat a call came from (the page sends it with every call), or null. An id the store would not accept is no chat. */
	const chatOf = (args) => (typeof args.chat === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(args.chat) ? args.chat : null);

	// what a chat's model is told about downloads: only for a call it made (`report`), and a click is given a moment to start one
	const QUIET = new Set(['logins', 'signout', 'signout-all', 'dock', 'undock', 'markupCapture', 'marksContext', 'markupRelease', 'freezeFrame', 'askSelection', 'openChat', 'tabs', 'show-tab', 'snapshot', 'screenshot', 'scroll', 'close', 'show', 'find', 'wait', 'hover']);
	const DOWNLOAD_WAIT_MS = Number(process.env.LLAMA_BROWSER_DOWNLOAD_WAIT_MS) || 20_000; // (the env override is for the test)

	async function run(action, args = {}) {
		try {
			return await runCall(action, args);
		} finally {
			if (args.report === true) cursor.rest(); // the pointer stays 1.5 s after an agent's call is over, settling and download wait included (the page's own calls, such as the dock heartbeat, never keep it up)
		}
	}

	async function runCall(action, args) {
		let timer;
		const startedAt = Date.now();

		// a call that says it is the agent's (`report`) without saying which chat would be taken for the person's own and reach the open chat's tabs: refused
		if (args.report === true && !chatOf(args)) return { ok: false, error: 'a call from the agent has to say which chat it is for' };
		const run_ = args.report === true && chatOf(args) ? { chat: chatOf(args), id: ++runs, popups: [], hold: new Set(), woke: false } : null; // an agent call: its chat, for the downloads it causes, and the tabs a page opens (popups)
		const limit = new Promise((resolve) => {
			timer = setTimeout(() => {
				const own = reg.reach(Number(args.tab), { agentChat: run_ ? run_.chat : null, openKey: openKey() });
				const wc = own && tabs.get(own.id)?.view.webContents;

				// a page stuck in an endless loop is closed, so the next action does not wait behind it
				if (wc && !wc.isDestroyed()) {
					wc.forcefullyCrashRenderer();
					closeTab(own.id);
				}
				resolve({ ok: false, error: `${action} took more than ${ACTION_TIMEOUT_MS / 1000} seconds (the page may be stuck): its tab was closed` });
			}, ACTION_TIMEOUT_MS);
		});
		let result;

		try {
			result = await Promise.race([act(action, args, run_), limit]);
		} finally {
			clearTimeout(timer);
		}
		const chat = chatOf(args);

		// a page that opened a new tab during the call: the answer names it (it opened behind the one in front)
		if (run_?.popups.length && result.ok) {
			let late;
			const popped = await Promise.race([Promise.all(run_.popups), new Promise((resolve) => { late = setTimeout(() => resolve([]), 5000); })]);

			clearTimeout(late);
			// only a tab on the approved site is described; one on another site is named and nothing more (its address and title are another site's, not what was approved)
			const approved = args.expectHost;
			const opened = popped.filter(Boolean).map((o) => (typeof approved === 'string' && movedAway(o.url, approved) ? { tab: o.tab, elsewhere: true } : { tab: o.tab, url: o.url, title: o.title }));

			if (opened.length) result = { ...result, opened };
		}
		// a page that was closed to save memory (or not loaded yet after a restart) was loaded again from its address for this call: say so (what was typed there is gone, a click at x/y lands on a new page)
		if (run_?.woke) result = { ...result, reloaded: 'This tab had been closed to save memory and was loaded again from its address: anything typed there is gone, and a click at a point lands on the new page. Take a new snapshot.' };
		try {
			// `tabs` only lists: it must not take the download notes the chat's next real action is meant to tell
			if (!downloads || !chat || args.report !== true || action === 'tabs') return result;
			const told = QUIET.has(action) ? downloads.take(chat) : await downloads.settle(chat, startedAt, { maxMs: DOWNLOAD_WAIT_MS });

			return told.length ? { ...result, downloads: told } : result;
		} finally {
			if (run_) release(run_); // its tabs may be closed to save memory again
			if (run_) for (const t of tabs.values()) if (t.driving?.id === run_.id) t.driving = null; // the call is over: the person's own clicks are the open chat's again
		}
	}

	const TAB_ACTIONS = new Set(['snapshot', 'screenshot', 'click', 'type', 'select', 'press', 'scroll', 'back', 'eval', 'close', 'show', 'goto', 'forward', 'reload', 'wait', 'find', 'hover', 'upload']);
	// EVERY tab action runs under the dialog guard except `close` (the tab is going away, and closing it ends the guard): hover, scroll, select, upload, find, snapshot and the rest can all
	// make a page open a dialog (a mouseover, a scroll or change handler, a timer), and a dialog nobody answers blocks the page and waits on the person's screen for an OK
	const UNGUARDED_ACTIONS = new Set(['close']);
	const guardedRuns = {}; // action -> how many times it ran under the dialog guard (stats(): the tests check that every action goes through it)
	// A dialog can open a moment after the call that caused it has answered (a slow page, a timer). The listener stays on this long after each call, still dismissing, and the
	// dialog is told in the NEXT answer for that tab (`late`). After that the debugger is let go: a dialog the page opens much later is the person's own.
	const lingerEnv = process.env.LLAMA_BROWSER_DIALOG_LINGER_MS;
	const DIALOG_LINGER_MS = lingerEnv !== undefined && lingerEnv !== '' && Number.isFinite(Number(lingerEnv)) && Number(lingerEnv) >= 0 ? Number(lingerEnv) : 15_000; // (the env override is for the test; 0 turns the linger off)
	const dialogsFor = (wc, id, answer) => answerDialogs(wc, answer, {
		linger: DIALOG_LINGER_MS,
		onLate: (d) => {
			const t = tabs.get(id);

			if (!t) return;
			if (t.late.length < MAX_DIALOGS) t.late.push(d); // a page that alerts in a loop must not grow this without end: the rest is only counted
			else t.lateMore += 1;
		}
	});
	const lateDialogs = (id) => {
		const t = tabs.get(id);

		if (!t) return [];
		const told = t.late.splice(0).map((d) => ({ ...d, late: true }));

		if (t.lateMore) told.push({ late: true, message: `${t.lateMore} more dialogs opened later and were answered the same way`, type: 'more' });
		t.lateMore = 0;

		return told;
	};
	const UPLOAD_COPIES = path.join(os.tmpdir(), `margin-uploads-${process.pid}`); // private copies of the files handed to pages (control.js privateCopy), swept after ten minutes and when the browser is disposed
	const PICK_BLOCKED = new Set(['click', 'hover', 'press']); // the person's Pick mode takes the mouse and Escape from the page: the model's must not become, or end, a pick

	/**
	 * browser_go: the tab loads a new address. Like an open, a redirect to a site other than the approved one closes the tab and hands back nothing of it. A page that asks "leave this page?"
	 * (unsaved work) is answered "stay" always, never "leave": the address does not change, the tab is NOT closed, and the answer says so.
	 */
	async function goto(wc, args, agent) {
		const url = String(args.url ?? '');
		const id = Number(args.tab);

		const verdict = await access.check(url, { kind: agent ? 'model' : 'person', tab: id });

		if (!verdict.ok) return { ok: false, error: verdict.text };
		await guardSession();
		if (agent) tabs.get(id).driving = agent;
		guardedRuns.goto = (guardedRuns.goto ?? 0) + 1;
		const answering = await dialogsFor(wc, id, 'dismiss'); // a page that asks "leave this page?" is answered: stay
		const earlier = lateDialogs(id);
		const before = wc.getURL();
		let status = null;
		let timer;
		const onNavigate = (_event, _url, code) => (status = code);

		wc.once('did-navigate', onNavigate);
		try {
			await Promise.race([wc.loadURL(url), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 30_000); })]);
		} catch (error) {
			// a page that answered "stay" to "leave this page?" makes the load fail (ERR_FAILED or ERR_ABORTED): that is the page staying, not an address that cannot be opened
			await answering.collect?.(); // what the page's shim kept so far: told with the answer (not as a late dialog at the next call)
			const stayedPut = wc.getURL() === before && (answering.peek?.() ?? []).some((d) => d.type === 'beforeunload');

			if (!String(error.message).includes('ERR_ABORTED') && !stayedPut) {
				const told = answering.stop();

				wc.off('did-navigate', onNavigate);

				return { ok: false, error: `could not open ${url}: ${String(error.message).split('\n')[0].slice(0, 200)}`, ...(told.length ? { dialogs: told } : {}) };
			}
		} finally {
			clearTimeout(timer);
		}
		wc.off('did-navigate', onNavigate);
		await settle(wc);
		await answering.collect?.(); // what the page's shim kept during this call (a dialog of a page it navigated away from was answered but is gone with it)
		const seen = answering.stop();
		let asked = false;

		try { asked = new URL(url).href !== before; } catch { /* not an address: the load already failed */ }
		// the address did not change: the page stayed (a "leave this page?" answered stay, or the load was cancelled). Nothing moved, so nothing is closed.
		if (wc.getURL() === before && asked) {
			const why = seen.some((d) => d.type === 'beforeunload') ? 'The page asked to stay ("Leave this page?": it may have unsaved changes), so it was not left.' : 'The address did not change (the load was cancelled).';

			return { ok: false, error: `${why} Nothing changed and the tab was not closed.`, ...(seen.length + earlier.length ? { dialogs: [...earlier, ...seen] } : {}) };
		}
		const reply = guardOpen({ tab: id, url: wc.getURL(), title: wc.getTitle(), status }, args.expectHost, closeTab);
		const all = [...earlier, ...seen];

		return all.length || answering.failed ? { ...reply, ...(answering.failed ? { dialogsNotWatched: true } : {}), ...(all.length ? { dialogs: all } : {}) } : reply;
	}

	/** The middle of the page's viewport, in the page's CSS px (where the agent's pointer stands while it scrolls). */
	async function viewMiddle(wc) {
		const t = [...tabs.values()].find((x) => x.view.webContents === wc);

		if (!t || !cursor.wants(t)) return null;
		const b = t.view.getBounds();
		const f = wc.getZoomFactor() > 0 ? wc.getZoomFactor() : 1;

		return { x: b.width / f / 2, y: b.height / f / 2 };
	}

	/** Where element `ref` is now (no scrolling), null when it is gone, or LOOKUP_TIMEOUT when the page does not answer in time (busy, or showing a dialog): never waits for the action limit. */
	async function boxOf(wc, ref) {
		let timer;
		const late = new Promise((resolve) => { timer = setTimeout(() => resolve(LOOKUP_TIMEOUT), LOOKUP_MS); });

		try {
			return await Promise.race([script(wc, 'box', ref).catch(() => null), late]);
		} finally {
			clearTimeout(timer);
		}
	}
	const lookupTimeout = () => ({ ok: false, error: 'The page did not answer in time (it is busy or showing a dialog), so the pointer could not be placed. Nothing was done. Try again.' });

	/**
	 * The target after the pointer has glided to it (up to 180 ms went by, and a page can move in that time): looked up again WITHOUT scrolling, and the click or move goes to
	 * where the element is NOW. An element that is gone, or that moved by more than a few pixels, is refused (nothing was done), never clicked at its old place.
	 */
	async function after(wc, ref, at, glided) {
		if (!glided) return { at };
		const now = await boxOf(wc, ref);

		if (now === LOOKUP_TIMEOUT) return { error: lookupTimeout() };
		if (!now) return { error: gone(ref) };
		if (Math.hypot(now.x - at.x, now.y - at.y) > MOVED_PX) return { error: { ok: false, error: `Element ${ref} moved while the pointer went to it. Nothing was done. Take a new snapshot and try again.` } };

		return { at: { ...at, x: now.x, y: now.y } };
	}

	/** One of the model's actions on a tab, once the checks (not taken over, still on the approved site) have passed. */
	async function tabStep(action, wc, args, { check, stayed, afterAct }) {
		if (PICK_BLOCKED.has(action) && ask.picking()) return { ok: false, error: 'The person is picking sections of the page right now. Wait until they are done, then try again.' };
		if (action === 'snapshot') return stayed({ ok: true, ...(await script(wc, 'snapshot')) });
		if (action === 'screenshot') {
			const image = await wc.capturePage();

			return stayed({ ok: true, png: image.toPNG().toString('base64') });
		}
		if (action === 'click') {
			const point = Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y)) && args.ref === undefined; // a point on the screenshot (CSS pixels from the top left of the page on show)
			const at = point ? { x: Math.max(0, Math.min(10_000, Number(args.x))), y: Math.max(0, Math.min(10_000, Number(args.y))) } : await script(wc, 'rect', args.ref);

			if (!at) return gone(args.ref);
			const glided = !point && cursor.wants(tabs.get(Number(args.tab)));

			await cursor.glide(tabs.get(Number(args.tab)), at, point ? null : at); // the pointer goes first and only the glide is waited for
			const found = await after(wc, args.ref, at, glided); // ...the target is read again after it
			const right = args.button === 'right';

			if (found.error) return found.error;
			// no waiting from here to the input: click() checks (taken over? still on the approved site?) and sends in one go, so the glide opens no gap after the check
			click(wc, found.at.x, found.at.y, check, { button: right ? 'right' : 'left', double: args.double === true });
			if (right) {
				await new Promise((r) => setTimeout(r, 250)); // the page's own menu event has come by now: the system menu may show again for the person's own right-click
				quietMenu.delete(wc);
			}
			cursor.pulse(tabs.get(Number(args.tab)), 'click');

			return afterAct(await where(wc));
		}
		if (action === 'hover') {
			// a page that is not on show gets no pointer from Chromium (hover states do not change), so say so instead of pretending
			if (Number(args.tab) !== active) return { ok: false, error: 'Hover works on the tab in front of the person only: call browser_show for this tab first.' };
			if (!(await script(wc, 'visible'))) return { ok: false, error: 'The page is hidden (its window is covered or not on screen), so a pointer cannot reach it. Nothing happened. Bring the browser to the front (browser_show) and try again.' };
			let at = await script(wc, 'rect', args.ref);

			if (!at) return gone(args.ref);
			const glided = cursor.wants(tabs.get(Number(args.tab)));

			await cursor.glide(tabs.get(Number(args.tab)), at, at); // once, before the first move: hover() then checks and sends, and the honesty check below waits as before
			const found = await after(wc, args.ref, at, glided);

			if (found.error) return found.error;
			at = found.at;
			let over = false;

			// the move is only believed when the page says the element is under the pointer now (one more try, a frame later)
			for (let attempt = 0; attempt < 2 && !over; attempt++) {
				if (attempt > 0) {
					const again = await boxOf(wc, args.ref); // the page may have moved in the frame that went by: look again, never reuse the old point

					if (again === LOOKUP_TIMEOUT) return lookupTimeout();
					if (!again) return gone(args.ref);
					at = { ...at, x: again.x, y: again.y };
				}
				hover(wc, at.x, at.y, check);
				await new Promise((r) => setTimeout(r, 150 + attempt * 200));
				over = await script(wc, 'hovered', args.ref).catch(() => false);
			}
			if (!over) return { ok: false, error: 'The pointer did not end up over that element (the page did not see it: it may be covered by something else, or not drawn). Nothing happened. Take a new snapshot and try again.' };

			return afterAct(await where(wc));
		}
		if (action === 'show') {
			if (tabs.get(Number(args.tab))?.hidden) return { ok: false, error: 'that tab belongs to a scheduled job: it is never shown' };
			if (reg.ownerOf(Number(args.tab)) === openKey()) onWantPanel(); // a tab of a chat that is not open only becomes the one that chat shows
			showTab(Number(args.tab));

			return stayed({ ok: true, tab: Number(args.tab), url: wc.getURL(), title: wc.getTitle() });
		}
		if (action === 'forward') {
			if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();

			return afterAct(await where(wc));
		}
		if (action === 'reload') {
			wc.reload();

			return afterAct(await where(wc));
		}
		if (action === 'find') {
			const text = String(args.text ?? '').trim();

			if (!text) return { ok: false, error: 'browser_find needs the words to look for' };

			return stayed({ ok: true, ...(await script(wc, 'find', text)) });
		}
		if (action === 'wait') {
			const what = ['load', 'text', 'ref'].includes(args.for) ? args.for : 'load';

			if (what === 'text' && !String(args.text ?? '').trim()) return { ok: false, error: 'waiting for text needs the text' };
			if (what === 'ref' && !Number.isFinite(Number(args.ref))) return { ok: false, error: 'waiting for an element needs its number (ref)' };
			const until = Date.now() + waitMs(args.ms);
			let found = false;

			for (;;) {
				live(); // the person may take over while this waits: it stops at once
				found = await script(wc, 'check', { for: what, text: args.text, ref: args.ref }).catch(() => false);
				if (what === 'load' && wc.isLoading()) found = false;
				if (found || Date.now() >= until) break;
				await new Promise((r) => setTimeout(r, 250));
			}

			return stayed({ ok: true, found, for: what });
		}
		if (action === 'upload') {
			const file = args.resolved;

			if (!file || typeof file.path !== 'string') return { ok: false, error: 'no file was given: the store has to find it first' };
			const info = await script(wc, 'info', args.ref);

			if (!info) return gone(args.ref);
			if (info.tag !== 'input' || info.type !== 'file' || info.disabled) return { ok: false, error: `element ${args.ref} is not a file box you can use: take a new snapshot and pick an "input:file"` };
			const stat = (() => { try { return { link: fs.lstatSync(file.path), real: fs.realpathSync.native(file.path) }; } catch { return null; } })();

			// the store found a plain file inside the chat's folder: it must still be exactly that one (a link put there since is refused)
			if (!stat || stat.link.isSymbolicLink() || !stat.link.isFile() || stat.real !== file.path || stat.link.ino !== file.ino || stat.link.size !== file.size) return { ok: false, error: 'that file changed since it was checked: nothing was attached' };
			const copy = privateCopy(file, UPLOAD_COPIES); // the page gets a private read-only copy made from the file opened without following links, never the original

			live();
			check();
			await attachFile(wc, args.ref, copy);

			return afterAct(await where(wc));
		}
		if (action === 'type') {
			if (args.noPassword === true) { // a scheduled job never types a password: logging in is the person's job
				const at = await script(wc, 'rect', args.ref);

				if (at && at.type === 'password') return { ok: false, error: 'a password field: never type a password. Use hand_over with needs="input" and ask the person to log in.' };
			}
			if (!(await script(wc, 'focus', args.ref))) return gone(args.ref);
			const field = tabs.get(Number(args.tab));

			if (cursor.wants(field)) {
				const spot = await boxOf(wc, args.ref); // where the field is now (focus() has scrolled it into view)

				if (spot === LOOKUP_TIMEOUT) return lookupTimeout();
				if (spot) await cursor.glide(field, spot, spot);
			}
			live();
			check();
			wc.focus();
			await wc.insertText(String(args.text ?? '')); // focus() selected what was there, so this replaces it
			cursor.pulse(field, 'type');
			if (args.submit === true) key(wc, 'Enter', check);

			return afterAct(await where(wc));
		}
		if (action === 'select') {
			const done = await wc.executeJavaScript(`(function(n, wanted){
				var el = document.querySelector('[data-agent-ref="' + n + '"]');
				if (!el || el.tagName !== 'SELECT') return false;
				for (var i = 0; i < el.options.length; i++) {
					if (el.options[i].text.trim() === wanted || el.options[i].value === wanted) {
						el.selectedIndex = i;
						el.dispatchEvent(new Event('input', { bubbles: true }));
						el.dispatchEvent(new Event('change', { bubbles: true }));
						return true;
					}
				}
				return false;
			})(${Number(args.ref) || 0}, ${JSON.stringify(String(args.option ?? ''))})`);

			return done ? { ok: true } : { ok: false, error: `could not choose "${args.option}" in element ${args.ref}: is it a select with that option?` };
		}
		if (action === 'press') {
			key(wc, String(args.key), check);

			return afterAct(await where(wc));
		}
		if (action === 'scroll') {
			let scroll;

			await cursor.glide(tabs.get(Number(args.tab)), await viewMiddle(wc)); // the pointer stands in the middle of the page while it scrolls
			live(); // taken over during the glide: nothing scrolls
			if (args.ref !== undefined && args.ref !== null) {
				if (!(await script(wc, 'rect', args.ref))) return gone(args.ref); // brings the element into view
				scroll = await script(wc, 'position');
			} else {
				const amount = Math.min(20_000, Math.abs(Number(args.amount)) || 700);

				scroll = await script(wc, 'scroll', { amount: args.direction === 'up' ? -amount : amount, to: args.to === 'top' || args.to === 'bottom' ? args.to : null });
			}

			return stayed({ ok: true, scroll });
		}
		if (action === 'back') {
			if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();

			return afterAct(await where(wc));
		}
		if (action === 'eval') {
			check(); // like an input event: not on another site now, and not in the middle of loading a page
			const value = await wc.executeJavaScript(String(args.js));
			const text = typeof value === 'string' ? value : JSON.stringify(value) ?? 'undefined';

			return stayed({ ok: true, result: text.slice(0, MAX_EVAL_CHARS) });
		}
		if (action === 'close') {
			closeTab(Number(args.tab));

			return { ok: true };
		}

		return { ok: false, error: `unknown action ${action}` };
	}

	async function act(action, args, agent = null) {
		// the page says which chat is open (`openChat`, null for a new chat that is not started yet): the ONLY call that changes it (a person's call that merely carries a chat id does not,
		// or any late call would switch the tab set). It answers here, before the unknown-action guard below: it is not a tab action.
		if (['openChat', 'adoptDraft', 'forgetChat'].includes(action) && (agent || args.report === true)) return { ok: false, error: 'not available to the agent' }; // the page's own calls: no tool of a model can switch chats or move tabs
		if (action === 'openChat') {
			switchChat(chatOf(args));

			return { ok: true };
		}
		// the new-chat page's first message made a chat: the tabs opened on that page are the chat's now (called before the page moves to it)
		if (action === 'adoptDraft' || action === 'forgetChat') {
			const id = chatOf(args);

			if (!id) return { ok: false, error: 'no chat given' };
			if (action === 'adoptDraft') adoptDraft(id); // the new-chat page's first message made a chat (called before the page moves to it)
			else forgetChat(id); // a chat was deleted

			return { ok: true };
		}
		if (action === 'logins') return logins.listLogins(ses());
		if (action === 'signout') return logins.signOut(ses(), args.site);
		if (action === 'signout-all') return logins.signOutAll(ses());
		if (action === 'dock') {
			// a late rectangle from the chat just left would put its page over the chat that is open now
			if (chatOf(args) !== openChat) return { ok: false, error: 'that is not the chat that is open' };
			const n = (v) => Math.max(0, Math.round(Number(v) || 0));

			const next = { x: n(args.x), y: n(args.y), width: Math.max(50, n(args.width)), height: Math.max(50, n(args.height)), vw: n(args.vw), vh: n(args.vh) };
			const same = dock !== null && Object.keys(next).every((k) => next[k] === dock[k]);

			dock = next;
			dockedAt = Date.now();
			staleSince = 0;
			if (!same) {
				docks += 1;
				placeActive();
			}
			watchDock();
			syncDock(); // a rectangle that arrives already out of step with the window hides the page at once, not a timer later (and one that is the same as before only says the page is alive)

			return { ok: true, active };
		}
		if (action === 'undock') {
			// a late undock from the chat just left (its panel closing after the switch) would hide the page of the chat that is open now
			if ('chat' in args && chatOf(args) !== openChat) return { ok: true, ignored: true };
			// the chat page is leaving (a reload, a crash, a close) or the panel closed: pick mode must not outlive it, or the page would get no clicks. A step aside (a dialog, the divider) keeps it.
			if (args.keepPick !== true) void ask.pickStop();
			dock = null;
			unhideStale();
			stopWatchingDock();
			placeActive();

			return { ok: true };
		}
		// Mark up: person-driven, so these answer even while the person has the browser (paused)
		if (action === 'markupCapture') return markupCapture(args);
		if (action === 'marksContext') return marksContext(args);
		if (action === 'markupRelease') return markupRelease();
		if (action === 'freezeFrame') return agent || args.report === true ? { ok: false, error: 'not available to the agent' } : freezeFrame(args);
		// "Show the agent's pointer" (Settings > Tools): the person's setting. The model never reaches it (the chat page sends `report` with every agent call).
		// the ask overlay (browser/overlays.js): the chat page says what to show, and asks where things are (a test); never for the agent
		if (action === 'overlaySet') return agent || args.report === true ? { ok: false, error: 'not available to the agent' } : overlays.set(args.state);
		if (action === 'overlayState') return agent || args.report === true ? { ok: false, error: 'not available to the agent' } : { ok: true, ...overlays.state() };
		if (action === 'cursorGet') return { ok: true, show: cursorPref.get() };
		if (action === 'cursorSet') {
			if (agent || args.report === true) return { ok: false, error: 'not available to the agent' };
			const show = cursorPref.set(args.show === true);

			if (!show) cursor.hide();

			return { ok: true, show };
		}
		if (action === 'cursorState') return agent || args.report === true ? { ok: false, error: 'not available to the agent' } : { ok: true, ...cursor.state() };
		if (action === 'askSelection') return ask.askSelection(args);
		// Pick sections (docs/plans/pick-on-live-page.md): person-driven like Mark up, so they answer while the person has the browser
		if (action === 'pickStart') return ask.pickStart().finally(cursorSync);
		if (action === 'pickNext') return ask.pickNext();
		if (action === 'pickCommit') return ask.pickCommit(args);
		if (action === 'pickDrop') return ask.pickDrop(args);
		if (action === 'pickMarks') return ask.pickMarks(args);
		if (action === 'pickStop') return ask.pickStop();
		if (action === 'pickWhole') return ask.pickWhole();
		if (action === 'go') {
			// the person typed an address in the side panel: load it in the tab they are looking at
			const url = String(args.url ?? '');

			const verdict = await access.check(url, { kind: 'person', tab: active });

			if (!verdict.ok) return { ok: false, error: verdict.text };
			if (!active || !tabs.get(active)) return { ok: true, ...(await openUrl(url)) };
			const wc = tabs.get(active).view.webContents;


			await wc.loadURL(url).catch(() => {});

			return { ok: true, tab: active, url: wc.getURL(), title: wc.getTitle() };
		}
		if (action === 'nav') {
			const wc = active && tabs.get(active)?.view.webContents;

			if (!wc) return { ok: false, error: 'no page is open' };
			if (args.to === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
			else if (args.to === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
			else if (args.to === 'reload') wc.reload();

			return { ok: true };
		}
		if (action === 'show-tab') {
			const rec = reg.get(Number(args.tab));

			if (!rec || rec.chat !== openKey()) return { ok: false, error: 'no such tab' };
			try {
				await ensureLive(rec.id); // not loaded (after a restart, or closed to save memory): loaded from its address now
			} catch (error) {
				return { ok: false, error: String(error.message).slice(0, 300) };
			}
			showTab(rec.id);

			return { ok: true };
		}
		if (action === 'tabs') {
			// an agent sees the tabs of its own chat; the person, those of the chat that is open (and is told which chat that is, so a list read while the chat was changing is never taken for the new chat's)
			const front = agent ? reg.activeOf(agent.chat) : active;
			const current = front === null ? null : tabs.get(front)?.view.webContents;

			return { ok: true, ...(agent ? {} : { chat: openChat }), tabs: listOf(agent ? agent.chat : openKey(), Boolean(agent)), paused, active: front, docks, attaches, canGoBack: Boolean(current?.navigationHistory.canGoBack()), canGoForward: Boolean(current?.navigationHistory.canGoForward()) };
		}
		if (paused) {
			if (!(action === 'open' && args.report === true)) needPerson('The agent is waiting for you to hand the browser back.'); // a chat's open goes on in the background browser instead: nobody is waiting

			return { ok: false, error: 'The person has taken over this browser. Tell them what you need and wait until they hand it back.', ...(action === 'open' ? { unavailable: 'taken-over' } : {}) };
		}
		try {
			// approved for one site and the page ended up on another (a redirect): the tab is closed and nothing of it is handed back
			if (action === 'open') return guardOpen(await openUrl(String(args.url), { hidden: args.hidden === true, driving: agent, chat: agent ? agent.chat : undefined }), args.expectHost, closeTab);
			// a name this build does not know (a page newer than the running app asks for one) is refused up front, never looked up as a tab
			if (!TAB_ACTIONS.has(action)) return { ok: false, error: `unknown action ${action}` };
			if (action === 'close') {
				const rec = reach(args.tab, agent);

				if (!tabs.has(rec.id)) { // not loaded: nothing to wake just to close it
					closeTab(rec.id);

					return { ok: true };
				}
			}
			const wc = await liveTab(args.tab, agent, { blank: action === 'goto' }); // a goto on a tab that is not loaded starts from an empty page: the old address is never opened (it may not be covered by what was approved)

			// "go to": the tab leaves its page for an address the person approved. The approved site is the NEW address, so the page it is on now is not held against it
			if (action === 'goto') return goto(wc, args, agent);

			// a call approved for one site never acts on another: the tab may have moved since the card was shown
			if (action !== 'close' && movedAway(wc.getURL(), args.expectHost)) return { ok: false, error: movedText(wc.getURL(), args.expectHost) };

			if (agent) tabs.get(Number(args.tab)).driving = agent; // an accepted agent call: a download it causes is its chat's, whatever chat is open

			const check = () => guardInput(wc, args.expectHost);
			// what was read counts only if the page is STILL on the approved site once it settled; an act that took the page elsewhere shows nothing of it
			const stayed = (value) => guardRead(wc, args.expectHost, () => settle(wc), value);
			const afterAct = (here) => guardAct(here, args.expectHost);

			const step = { check, stayed, afterAct };

			if (UNGUARDED_ACTIONS.has(action)) {
				const result = await tabStep(action, wc, args, step);
				const told = lateDialogs(Number(args.tab));

				return told.length ? { ...result, dialogs: told } : result;
			}
			// the dialogs the page opens during the call are answered and told (control.js guarded); the ones that opened after an earlier call are told now
			// the count is taken INSIDE the wrapper (when it opens the guard), so an action that skips the wrapper is not counted: stats() is proof that it went through
			const open = (answer) => {
				guardedRuns[action] = (guardedRuns[action] ?? 0) + 1;

				return dialogsFor(wc, Number(args.tab), answer);
			};

			return await withDialogGuard(wc, { answer: args.dialog === 'accept' ? 'accept' : 'dismiss', earlier: () => lateDialogs(Number(args.tab)), open }, () => tabStep(action, wc, args, step));
		} catch (error) {
			return { ok: false, error: String(error.message || error).split('\n')[0].slice(0, 300), ...(action === 'open' && error.code === 'tab-limit' ? { unavailable: 'tab-limit' } : {}) };
		}
	}

	// what the person does in the toolbar
	const bar_ = {
		navigate: async (raw) => {
			let url = String(raw).trim();

			if (!url) return;
			await guardSession();
			if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
			if (!(await canReach(url, { kind: 'person', tab: active }))) return onLog(`address bar refused ${url}`);
			if (active) tabs.get(active).view.webContents.loadURL(url).catch(() => {});
			else openUrl(url).catch(() => {});
		},
		newTab: () => {
			try {
				const id = addTab();

				tabs.get(id).view.webContents.loadURL('about:blank').catch(() => {});
			} catch (error) {
				onLog(String(error.message));
			}
		},
		switchTab: (id) => reg.get(id)?.chat === openKey() && void show(id),
		closeTab: (id) => reg.get(id)?.chat === openKey() && closeTab(id), // the toolbar closes the open chat's tabs only, like switchTab
		back: () => active && tabs.get(active).view.webContents.navigationHistory.canGoBack() && tabs.get(active).view.webContents.navigationHistory.goBack(),
		reload: () => active && tabs.get(active).view.webContents.reload(),
		setPaused: (value) => {
			paused = value === true;
			if (paused) for (const t of tabs.values()) if (!t.view.webContents.isDestroyed()) endDialogGuard(t.view.webContents); // from now on a dialog is the person's: it is not answered, and the model is not told of it
			cursorSync();
			push();
		},
		state
	};

	// Menu commands (desktop/main.js builds the Browser menu and calls these)
	const menu = {
		newTab: () => bar_.newTab(),
		closeTab: () => active && closeTab(active),
		address: () => {
			ensureWindow(true);
			bar.webContents.focus();
			bar.webContents.executeJavaScript("document.getElementById('url').focus(); document.getElementById('url').select();").catch(() => {});
		},
		back: () => bar_.back(),
		forward: () => active && tabs.get(active).view.webContents.navigationHistory.goForward(),
		reload: () => bar_.reload(),
		toggleControl: () => bar_.setPaused(!paused),
		show: () => {
			ensureWindow(true);
			win.show();
		},
		focused: () => Boolean(win && !win.isDestroyed() && win.isFocused()),
		askSelection: () => ask.shortcut()
	};

	nativeTheme.themeSource = 'system';

	function dispose() {
		overlays.dispose();
		cursor.dispose();
		stopWatchingDock();
		saver?.settle();
		saver?.dispose();
		if (proxy) proxy.kill();
		proxy = null;
		for (const t of tabs.values()) if (!t.view.webContents.isDestroyed()) endDialogGuard(t.view.webContents);
		stage.dispose();
		try { fs.rmSync(UPLOAD_COPIES, { force: true, recursive: true }); } catch { /* none made */ }
	}

	// for the tests: the debugger's dialog events by kind (alert, confirm and prompt stay 0 while the in-page shim answers them) and which actions ran under the dialog guard
	const stats = () => ({ dialogEvents: dialogEventCounts(), guardedRuns: { ...guardedRuns }, tabActions: [...TAB_ACTIONS], unguarded: [...UNGUARDED_ACTIONS] });

	return { run, bar: bar_, menu, needPerson, state, stats, dispose, isBar: (sender) => Boolean(bar && !bar.webContents.isDestroyed() && sender === bar.webContents), isOpen: () => Boolean(win && !win.isDestroyed()), close: () => win && !win.isDestroyed() && win.close() };
}

module.exports = { createBrowserController, isPrivateAddress, urlAllowed };
