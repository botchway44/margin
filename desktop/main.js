// Margin desktop: a window around the chat app, plus "Open Folder" so the model's tools
// (read_file, grep_search, edit_file, exec_shell_command, ...) work on a project.
//
// It does not run a model itself. It uses what ../run.sh starts (llama-server on :8123 and the
// chat store on :8124). What is not running it starts (both: run.sh, stopped again on quit; one: ONLY=store / ONLY=model run.sh,
// the control panel's own start), and a watchdog starts it again if it dies while the app runs (store-keeper.js, C-187).
// If something already answers on a port (you started run.sh in Terminal; a model still loading) it only attaches and leaves it.
// tests only: keep every window off screen and non-activating (desktop/test-mode.js; the shared launcher sets this)
if (process.env.MARGIN_TEST_OFFSCREEN) require('./test-mode').install();
const { app, BrowserWindow, Menu, MenuItem, dialog, ipcMain, shell } = require('electron');

app.setName('Margin'); // the app's name in the menu bar, the About box and notifications
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBrowserController } = require('./browser/controller');
const { createCapture } = require('./capture');
const { createComputerController } = require('./computer/controller');
const { createScheduleController } = require('./schedule/controller');
const { createSignedInBridge } = require('./schedule/bridge');
const { createGoogleController } = require('./google/controller');
const { createServicesController, fromPage } = require('./services/controller');
const { recoverAtStart } = require('./services/switch-recovery');
const { createServiceKeeper, watchdogGaveUp, MODEL_GRACE_MS } = require('./store-keeper');
const { dataDir } = require('./datadir');
const { createReveal } = require('./reveal');
const { postBrowserDownload, postWorkspace } = require('./store-token');
const { linkFromArgv, parseLink } = require('./deeplink');
const { goTo, showWindow } = require('./notify');
const { expectedBuildId, restartFailureText, staleDialogOptions, verifiedModelPids } = require('./stale');
const { startRoute, modelPortAnswer, inApplications, shouldCheckHelpers } = require('./firstrun/gate');
const { startFirstRun } = require('./firstrun/bridge');
const { changeWindowOptions, closesChooser, useModelHash, useModelUrl } = require('./firstrun/change-window');
const { killExplainFrame } = require('./explain-kill');
const { fromChatPage, lockDownChatWindow } = require('./lock-down');
const { argvFolderAllowed, argvFolderQuestion, trustedByTest } = require('./argv-folder');
const { isPackagedApp, folderFromArgv, isInternalUrl, isOpenableExternally, windowTitle, resourceRoot, bundledRuntime, checkSetup } = require('./lib');
const { startStatus, checkHelpers, lastLine, failureText, needsChooser, PRIVACY_SETTINGS_URL } = require('./startup');

const UI_URL = process.env.LLAMA_UI_URL || 'http://127.0.0.1:8123';
const STORE_URL = process.env.LLAMA_STORE_URL || 'http://127.0.0.1:8124';
const ROOT = resourceRoot({ packaged: isPackagedApp(app), resourcesPath: process.resourcesPath });
// The Python and llama-server inside the packaged app: run.sh (and the control panel's start/restart, which inherit this
// environment) use them only when the Mac has none of its own.
const RUNTIME = bundledRuntime({ env: process.env, packaged: isPackagedApp(app), root: ROOT, fsApi: fs });

if (RUNTIME) process.env.MARGIN_RUNTIME = RUNTIME;
else if (isPackagedApp(app) && process.env.MARGIN_TEST !== '1') delete process.env.MARGIN_RUNTIME; // run.sh must not read a folder the app itself refused
const RUN_SH = process.env.LLAMA_RUN_SH || path.join(ROOT, 'run.sh');
const DATA = dataDir(); // ~/.margin (or ~/.llama-ui-lab until the store has moved it): datadir.js
const LOG = path.join(DATA, 'logs', 'desktop.log'); // every log is in logs/ (docs/plans/workspaces.md D27)
const READY_TIMEOUT_MS = Number(process.env.LLAMA_READY_TIMEOUT_MS || 15 * 60 * 1000);

let win = null;
let child = null; // run.sh, only when this app started it
/** @type {{ code: number | null } | null} */
let runShEnded = null; // { code } once the run.sh this app started has exited on its own: the wait stops and the failure stays on screen
let workspace = null;
let waitRun = 0; // which wait for the model is the current one: opening the chooser (or starting up again) ends an older wait, so it can no longer paint over the page
let recent = [];
let quitting = false;
let staleAsked = false; // the "background service is older" question is asked once per time the app is open
let expectedBuild; // the build id of the store source this app ships (computed on first use)

// The in-app browser the model drives (desktop/browser/controller.js). Only the chat window may ask for it.
// Downloads are saved: staged in <data>/cache/downloads-in, then the store moves each one into its chat's work/downloads (browser/downloads.js, C-359).
// The person also gets a copy in their Downloads folder. A test run writes there only when it names a folder of its own.
const userDownloadsDir = process.env.MARGIN_DOWNLOADS_DIR || (process.env.MARGIN_TEST_OFFSCREEN || process.env.MARGIN_TEST === '1' ? null : app.getPath('downloads'));
const browserOptions = { parent: () => win, onLog: (line) => log(`browser: ${line}`), onWantPanel: () => win && !win.isDestroyed() && win.webContents.send('browser:open-panel'), onPinWords: (words) => win && !win.isDestroyed() && win.webContents.send('browser:pin-words', words), onAskWords: (payload) => win && !win.isDestroyed() && win.webContents.send('ask:words', payload), onAskShortcut: () => win && !win.isDestroyed() && win.webContents.send('ask:shortcut'), dataDir: DATA, userDownloadsDir, saveDownload: (chat, body) => postBrowserDownload(fetch, STORE_URL, UI_URL, chat, body) };
require('./local-ports').configure(DATA); // the ports this app listens on, for the address rules (C-422)
const agentBrowser = createBrowserController(browserOptions);
let storeKeeper = null; // start the chat store / the chat model when nothing answers on its port, at open and while the app runs (store-keeper.js, C-187)
let modelKeeper = null;
let services = null; // the control panel behind Home > Systems (desktop/services/controller.js)
let googleConnect = null; // the Connect Google flow (desktop/google/controller.js)
let signedInBridge = null; // lets scheduled jobs marked signed-in use the agent browser, while this app is open (desktop/schedule/bridge.js)
let scheduleJobs = null; // scheduled jobs: approvals and updates (desktop/schedule/controller.js)
let computerControl = null; // created when the app is ready (it registers a global shortcut)
let changeWin = null; // the chooser opened from Models ("Get another model"): a modal child of the chat window (openChangeChooser)
let changeChooser = null; // its handle (desktop/firstrun/bridge.js), only while that window is open
let firstRun = null; // the model setup (desktop/firstrun/bridge.js), only while the first-run page is showing

function log(line) {
	fs.mkdirSync(path.dirname(LOG), { recursive: true });
	fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`);
}

async function ok(url, timeout = 2000) {
	try {
		const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });

		return r.ok;
	} catch {
		return false;
	}
}

/** 'up' (answers ok), 'alive' (answers but not ok, e.g. a model that is loading, or too slow to answer in time) or 'down' (nothing listens). Only 'down' means not running. */
async function probe(url) {
	try {
		const r = await fetch(url, { signal: AbortSignal.timeout(2000) });

		return r.ok ? 'up' : 'alive';
	} catch (error) {
		return error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'alive' : 'down';
	}
}

async function readState() {
	try {
		const r = await fetch(`${STORE_URL}/api/workspace/remembered`, { signal: AbortSignal.timeout(2000) });
		const body = await r.json();

		workspace = body.path ?? null;
		recent = Array.isArray(body.recent) ? body.recent : [];
	} catch {
		/* the store is not up yet */
	}
}

async function setWorkspace(folder) {
	const r = await postWorkspace(fetch, STORE_URL, UI_URL, folder);
	const body = await r.json();

	if (!r.ok) throw new Error(body.error || `store said ${r.status}`);
	await readState();
	refresh();
	log(`workspace: ${workspace}`);

	// The page reads the folder once per load, so reload it to pick the new folder up.
	if (win && !win.webContents.getURL().includes('starting.html')) {
		win.loadURL(UI_URL);
	}

	return workspace;
}

/** A folder named by a launch (not picked by the person in this window): the app asks first (argv-folder.js, C-422). */
const askArgvFolder = (folder) => argvFolderAllowed(folder, { trusted: trustedByTest({ packaged: isPackagedApp(app), env: process.env }), ask: async (f) => (await dialog.showMessageBox(win ?? undefined, argvFolderQuestion(f))).response === 1 });

async function chooseFolder() {
	const result = await dialog.showOpenDialog(win ?? undefined, {
		title: 'Open a folder for the model to work in',
		properties: ['openDirectory', 'createDirectory'],
		defaultPath: workspace || os.homedir()
	});

	if (result.canceled || !result.filePaths[0]) return workspace;

	try {
		return await setWorkspace(result.filePaths[0]);
	} catch (error) {
		dialog.showErrorBox('Could not open that folder', String(error.message || error));

		return workspace;
	}
}

// File > Open a Folder as a Project: pick the folder, then the page asks the ONE question (a new project named after it, or one of yours) and attaches it.
async function openFolderAsProject() {
	const folder = await pickFolder({ title: 'Choose a folder to open as a project' });

	if (!folder || !win) return;

	showWindow(win);
	await goTo(win, `#/projects/open?folder=${encodeURIComponent(folder)}`);
}

function refresh() {
	buildMenu();
	if (win) win.setTitle(windowTitle(workspace));
}

function buildMenu() {
	const recentItems = recent.length
		? recent.map((folder) => ({ label: folder, click: () => setWorkspace(folder).catch((e) => dialog.showErrorBox('Could not open that folder', String(e.message || e))) }))
		: [{ label: 'No recent folders', enabled: false }];

	const menu = Menu.buildFromTemplate([
			{ role: 'appMenu' },
			{
				label: 'File',
				submenu: [
					{ label: 'Open a Folder as a Project…', accelerator: 'CmdOrCtrl+O', click: () => void openFolderAsProject() },
					{ label: 'Open Recent', submenu: recentItems },
					{ label: 'Close Folder', enabled: Boolean(workspace), click: () => setWorkspace(null) },
					{ type: 'separator' },
					{ label: workspace ? `Folder: ${workspace}` : 'No folder open', enabled: false },
					{ type: 'separator' },
					{ role: 'close' }
				]
			},
			{ role: 'editMenu' },
				{
					label: 'Computer',
					submenu: [
						{ label: 'Set Up Permissions…', click: () => computerControl?.menu.setUpPermissions().catch((e) => dialog.showErrorBox('Computer control', String(e.message || e))) },
						{ type: 'separator' },
						// One item for the one thing that can happen next: stop it while it is allowed, allow it once it was stopped.
						computerControl?.isStopped()
							? { label: 'Allow Computer Control', click: () => computerControl?.allowAgain() }
							: { label: 'Stop Computer Control', accelerator: 'CmdOrCtrl+Shift+Escape', click: () => computerControl?.stop() }
					]
				},
				{
					label: 'Browser',
					submenu: [
						{ label: 'Show Agent Browser', accelerator: 'CmdOrCtrl+Shift+B', click: () => agentBrowser.menu.show() },
						{ type: 'separator' },
						{ label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => agentBrowser.menu.newTab() },
						{ label: 'Close Tab', accelerator: 'CmdOrCtrl+W', enabled: agentBrowser.isOpen(), click: () => (agentBrowser.menu.focused() ? agentBrowser.menu.closeTab() : win?.close()) },
						{ label: 'Open Address…', accelerator: 'CmdOrCtrl+L', click: () => agentBrowser.menu.address() },
						{ type: 'separator' },
						{ label: 'Back', accelerator: 'CmdOrCtrl+[', click: () => agentBrowser.menu.back() },
						{ label: 'Forward', accelerator: 'CmdOrCtrl+]', click: () => agentBrowser.menu.forward() },
						{ label: 'Reload Page', accelerator: 'CmdOrCtrl+Shift+R', click: () => agentBrowser.menu.reload() },
						{ type: 'separator' },
						{ label: 'Take Over / Hand Back to Agent', accelerator: 'CmdOrCtrl+Shift+T', click: () => agentBrowser.menu.toggleControl() }
					]
				},
			{
				// the page goes away when the model is stopped, so these also live here
				label: 'Services',
				submenu: [
					{ label: 'Start the model', click: () => services?.run('start', { name: 'model' }) },
					{ label: 'Restart the model', click: () => services?.run('restart', { name: 'model' }) },
					{ type: 'separator' },
					{ label: 'Restart the chat store', click: () => services?.run('restart', { name: 'store' }) },
					{ type: 'separator' },
					{ label: 'Open the logs folder', click: () => shell.openPath(path.join(DATA, 'logs')) }
				]
			},
			{
				label: 'View',
				submenu: [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }]
			},
			{ role: 'windowMenu' }
		]);

	// Ask About Selection sits in the Edit menu, after the system's own items: words selected in the side panel become a card in the chat
	// (docs/plans/select-and-ask.md 3.3). It is a menu accelerator because a focused web page swallows keys but never a menu item.
	const edit = menu.items.find((item) => String(item.role).toLowerCase() === 'editmenu' || item.label === 'Edit');

	edit?.submenu?.append(new MenuItem({ type: 'separator' }));
	edit?.submenu?.append(new MenuItem({ label: 'Ask About Selection', accelerator: 'CmdOrCtrl+Shift+A', click: () => void agentBrowser.menu.askSelection() }));
	Menu.setApplicationMenu(menu);
}

function startServers() {
	if (!fs.existsSync(RUN_SH)) throw new Error(`run.sh not found at ${RUN_SH}`);
	fs.mkdirSync(path.dirname(LOG), { recursive: true });
	const out = fs.openSync(LOG, 'a');

	runShEnded = null;
	child = spawn('bash', [RUN_SH], { cwd: path.dirname(RUN_SH), stdio: ['ignore', out, out], detached: true });
	child.on('exit', (code) => {
		log(`run.sh exited with ${code}`);
		child = null;
		if (!quitting) runShEnded = { code }; // waitUntilReady shows it (a message written here would be overwritten by its next "Starting" line)
	});
	log(`started ${RUN_SH} (pid ${child.pid})`);
}

function stopServers() {
	if (!child) return;
	try {
		process.kill(-child.pid, 'SIGTERM'); // the whole group: run.sh, llama-server, the store
	} catch {
		/* already gone */
	}
	child = null;
}

function showStatus(title, detail) {
	if (!win || win.isDestroyed()) return;
	win.webContents
		.executeJavaScript(
			`document.getElementById('status') && (document.getElementById('status').textContent = ${JSON.stringify(title)}, document.getElementById('detail').textContent = ${JSON.stringify(detail)})`
		)
		.catch(() => {});
}

/** The starting page's "Choose another model" link under the status line: shown once Margin has stopped restarting the model. */
function showChooseLink() {
	if (!win || win.isDestroyed()) return;
	win.webContents.executeJavaScript("document.getElementById('status-actions') && (document.getElementById('status-actions').hidden = false)").catch(() => {});
}

/** The starting page's failure view (its words, Try again and Choose another model) replaces the wait and stays. `chooser: false` hides "Choose another model" (a model cannot help when the programs themselves could not be launched). */
async function showFailedView(title, detail, { chooser = true } = {}) {
	if (!win || win.isDestroyed()) return;
	await win.loadFile(path.join(__dirname, 'starting.html'), { query: { view: 'failed' } });
	await win.webContents
		.executeJavaScript(`document.getElementById('failed-title').textContent = ${JSON.stringify(title)}; document.getElementById('failed-detail').textContent = ${JSON.stringify(detail)}; document.getElementById('failed-choose').hidden = ${!chooser}`)
		.catch(() => {});
}

/** A start that failed: the failure view with the words for what happened. */
async function showFailure(failure) {
	const { title, detail } = failureText({ log: LOG, ...failure });

	log(`start failed: ${title}`);
	await showFailedView(title, detail, { chooser: failure.kind !== 'cannot-start' });
}

/** The last line run.sh wrote to the log (it says why it stopped), or ''. */
function lastLogLine() {
	try {
		const size = fs.statSync(LOG).size;
		const fd = fs.openSync(LOG, 'r');
		const buf = Buffer.alloc(Math.min(size, 4096));

		fs.readSync(fd, buf, 0, buf.length, size - buf.length);
		fs.closeSync(fd);

		return lastLine(buf.toString('utf8'));
	} catch {
		return '';
	}
}

/** GET /api/models/state from the store (models_state.py), or null. */
async function storeModelsState() {
	try {
		const r = await fetch(`${STORE_URL}/api/models/state`, { signal: AbortSignal.timeout(2000) });

		return r.ok ? await r.json() : null;
	} catch {
		return null;
	}
}

async function waitUntilReady() {
	const mine = ++waitRun;
	runShEnded = null;
	const started = Date.now();
	let firstCheck = true;
	let modelTries = 0;
	let storeTries = 0; // a store that will not start is tried 3 times, not forever
	const logs = `${LOG} and ${path.join(DATA, 'logs', 'desktop-services.log')}`;

	while (!quitting && mine === waitRun && Date.now() - started < READY_TIMEOUT_MS) {
		const modelState = await probe(`${UI_URL}/health`); // 'alive' = llama-server answers 503 while it loads
		const model = modelState === 'up';
		const store = await ok(`${STORE_URL}/health`);

		if (mine !== waitRun) return false; // the chooser (or a new start) took over while this look was in flight
		if (model && store) return true;

		// the store answers and no model does: it knows whether a model file exists at all. None means the chooser now, not a wait that cannot end well.
		if (store && !model && modelState === 'down' && needsChooser(await storeModelsState())) return 'choose';

		// run.sh (started here) has ended and the model does not answer: it will not come by itself. Say so and stop; Try again starts over.
		if (runShEnded && modelState === 'down') {
			await showFailure({ kind: 'exited', code: runShEnded.code, last: lastLogLine() });

			return false;
		}

		// The model is up but the store is not (it is its own process: it can die while the app is closed): start the STORE only.
		if (model && !store && !child && !runShEnded && storeTries < 3 && !storeKeeper.starting()) {
			storeTries++;
			void storeKeeper.ensure();
		}
		// The store is up but the model is not: start the model only (the store is not touched).
		if (store && !model && !child && modelTries < 3 && !modelKeeper.starting()) {
			modelTries++;
			void modelKeeper.ensure();
		}
		if (firstCheck && !model && !store && !child) {
			firstCheck = false;
			try {
				startServers();
			} catch (error) {
				await showFailure({ kind: 'cannot-start', message: String(error.message || error) });

				return false;
			}
		}
		const { title, detail } = startStatus({ model: modelState, seconds: Math.round((Date.now() - started) / 1000), storeStarting: storeKeeper.starting(), logs });

		showStatus(title, detail);
		await new Promise((resolve) => setTimeout(resolve, 2000));
	}

	if (!quitting && mine === waitRun) await showFailure({ kind: 'timeout', seconds: Math.round(READY_TIMEOUT_MS / 1000) });

	return false;
}

/** After the control panel restarted the model: wait for it, then bring the chat back. */
async function waitForModel() {
	const begun = Date.now();
	while (!quitting && Date.now() - begun < READY_TIMEOUT_MS) {
		if (await ok(`${UI_URL}/health`)) {
			if (win) await win.loadURL(`${UI_URL}/#/home`);
			return;
		}
		showStatus('Loading the model', `${Math.round((Date.now() - begun) / 1000)}s so far. The chat comes back by itself.`);
		await new Promise((resolve) => setTimeout(resolve, 2000));
	}
	showStatus('The model did not start', `See ${path.join(DATA, 'logs', 'desktop-services.log')}.`);
}

/**
 * The chat store is its own process and survives Cmd+Q, so it can be older than this app. Asked once per app run, and
 * only when the store reports a different build. Nothing is stopped without the click on Restart.
 * MARGIN_STALE_ANSWER (restart | later) answers for the end-to-end test, which cannot click a native dialog.
 */
async function checkStoreBuild() {
	if (staleAsked || !services || !win || win.isDestroyed()) return;
	if ((await services.run('build')).state !== 'stale') return;
	staleAsked = true;
	log('chat store is older than this app');
	const preset = process.env.MARGIN_STALE_ANSWER;
	const choice = preset
		? preset === 'restart' ? 0 : 1
		: (await dialog.showMessageBox(win, staleDialogOptions())).response;

	if (choice !== 0) return; // Not now: keep working; Home > Systems keeps showing it
	const result = await services.run('restart', { name: 'store' });

	if (result.ok) {
		log('chat store restarted');
		if (win && !win.isDestroyed()) await win.loadURL(UI_URL);

		return;
	}
	log(`chat store restart failed: ${result.error}`);
	if (!preset) await dialog.showMessageBox(win ?? undefined, { type: 'warning', message: 'The background service did not restart', detail: restartFailureText(String(result.error)), buttons: ['OK'] });
}

async function createWindow() {
	win = new BrowserWindow({
		width: 1280,
		height: 860,
		title: windowTitle(workspace),
		backgroundColor: '#111111',
		// the page draws the title bar (Back, Forward) beside the traffic lights; the strip around them drags the window
		...(process.platform === 'darwin' ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 20 } } : {}),
		webPreferences: {
			preload: path.join(__dirname, 'preload.js'),
			contextIsolation: true,
			nodeIntegration: false,
			// the preload runs in every frame so a frame a drawing makes inside itself loses WebRTC too (preload.js); only the main frame gets the bridge
			nodeIntegrationInSubFrames: true,
			sandbox: true
		}
	});

	// Only the chat app loads here. A link to anywhere else opens in the real browser. Keeps a page the model wrote inside its box (desktop/lock-down.js).
	lockDownChatWindow(win.webContents, win.webContents.session, {
		onFrameStopped: () => log('a frame in the page tried to go to an address and was stopped'),
		onOpenExternal: (url) => { if (isOpenableExternally(url) && !isInternalUrl(url, UI_URL)) shell.openExternal(url); }
	});
	win.webContents.on('will-navigate', (event, url) => {
		if (url === 'margin://retry') {
			event.preventDefault();
			void startUp();

			return;
		}
		if (url === 'margin://choose') { // "Choose another model" on a failure screen: the first-run chooser, starting again from the choice (nothing from the page is used)
			event.preventDefault();
			void chooseModel('start-failed'); // (never rejects)

			return;
		}
		if (url === 'margin://privacy') { // the "macOS blocked a helper" page: open System Settings at Privacy & Security (a fixed address, nothing from the page)
			event.preventDefault();
			void shell.openExternal(PRIVACY_SETTINGS_URL);

			return;
		}
		if (/^file:.*\/starting\.html(\?.*)?$/.test(url)) return;
		if (!isInternalUrl(url, UI_URL)) {
			event.preventDefault();
			if (isOpenableExternally(url)) shell.openExternal(url);
		}
	});
	// The chat page sets its own title; keep ours so the opened folder stays visible.
	win.on('page-title-updated', (event) => event.preventDefault());
	win.on('closed', () => {
		win = null;
		void agentBrowser.run('undock', {}); // pick mode must not outlive the chat window
	});
	win.webContents.on('render-process-gone', () => void agentBrowser.run('undock', {}));
	// a docked browser page sits over the chat page; when the chat page itself reloads or leaves, take it back off
	win.webContents.on('did-start-navigation', (details) => {
		if (details.isMainFrame && !details.isSameDocument) void agentBrowser.run('undock', {});
	});

	await startUp();
}

/** The helper check, the first-run check, then the wait for the model. The blocked page's "Try again" comes back here. */
async function startUp() {
	if (!win) return;
	firstRun?.stop();
	firstRun = null;
	await win.loadFile(path.join(__dirname, 'starting.html'));
	// Something already serving the chat (run.sh started in Terminal) means nothing is missing.
	const modelUp = await ok(`${UI_URL}/health`, 1000);
	const setup = modelUp ? null : checkSetup({ ...process.env, HOME: os.homedir(), MARGIN_DATA_DIR: process.env.MARGIN_DATA_DIR || DATA }, fs);
	const route = startRoute({ modelUp, setup });
	// A copy opened straight from the disk image sits where macOS keeps it read-only: first run's "Move Margin to Applications" comes BEFORE the check of the
	// programs inside the app (which would show the blocked page first, and nothing can be fixed from there).
	const placed = inApplications({ packaged: isPackagedApp(app), platform: process.platform, env: process.env, app });

	// The programs inside the app (Python, llama-server) must be allowed to run: macOS can block an unsigned, quarantined one (plan section 7).
	const helpers = shouldCheckHelpers({ route, inApplications: placed }) ? await checkHelpers({ runtime: RUNTIME, exists: fs.existsSync, log }) : { ok: true };

	if (!helpers.ok) {
		log(`a helper inside the app is blocked by macOS: ${helpers.helper}`);
		await win.loadFile(path.join(__dirname, 'starting.html'), { query: { view: 'blocked' } });

		return;
	}
	if (route === 'firstrun') {
		// no model on this Mac yet: the store starts alone (it downloads), the first-run page shows the choice and the progress, and the model starts when it is downloaded
		log('first run: no model file yet');
		await startChooser();

		return;
	}
	const unfinished = await recoverSwitch();

	if (unfinished) { await showFailedView(unfinished.title, unfinished.detail, { chooser: false }); return; } // never the chat on top of a change that is still pending
	const waited = await waitUntilReady();

	if (waited === 'choose') return chooseModel('no-model'); // the store says there is no usable model file: the chooser, not a 15 minute wait
	if (waited) await openChat();
}

/**
 * The first-run page in the main window: the ONE chooser, for first run and for "Set up a model" / "Choose another model" when no model works.
 * `chooseAgain`: the model that was set up will not start or its file is gone, so the store goes back to choosing first (files already downloaded stay).
 */
async function startChooser({ chooseAgain = false, canLeave = false } = {}) {
	waitRun++; // an older wait for the model ends here
	firstRun?.stop();
	firstRun = null; // the page's first questions ("can I go back?") are answered by the NEW handle, never by the stopped one while it loads
	storeKeeper.watch(); // the store can die while the person waits: it comes back (and the downloads carry on) like in the chat
	if (chooseAgain) { modelWasWatched = modelKeeper.watching(); modelKeeper.stop(); } // a model that keeps failing is not restarted behind the chooser; openChat (or Back to Margin) watches again
	firstRun = await startFirstRun({
		chooseAgain,
		canLeave, onLeave: leaveChooser,
		win, dataDir: DATA, storeUrl: STORE_URL, uiUrl: UI_URL, app, dialog, packaged: isPackagedApp(app), log, modelTimeoutMs: READY_TIMEOUT_MS,
		keepStore: () => storeKeeper.ensure(),
		// quiet: this app's first-run page stays up (the control panel's loading screen and its reload of the chat would replace it and load the chat twice)
		keepModel: async () => modelPortAnswer({ here: await probe(`${UI_URL}/health`), port: new URL(UI_URL).port, listeners: (p) => verifiedModelPids(Number(p)), start: () => services.startPart('model', true) }), // a model that is still loading is never replaced or called a stranger
		restartModel: () => services.run('restart', { name: 'model', quiet: true }), // a model this app started before is replaced, not kept; quiet: the first-run page stays (no loading screen, no second page load)
		openLog: () => shell.openPath(path.join(DATA, 'logs', 'llama-server.log')),
		onReady: openChat
	});
}

/**
 * "Get another model" on the Models page: the chooser in `change` mode, in a modal child window of the chat window (docs/plans/change-model.md 3.1). The chat stays open under
 * it. The window's Close, Escape and "Not now" all end it; a download goes on in the store after it closes. It never starts a model and never names one in server.env.
 * "Use this model" closes it and opens that model's own page in the chat window, where the one question (Switch or Cancel) is asked. Single flight.
 */
async function openChangeChooser() {
	if (!win || win.isDestroyed()) return { ok: false, error: 'The window is not ready.' };
	if (changeWin && !changeWin.isDestroyed()) { changeWin.focus(); return { ok: true }; }
	const child = new BrowserWindow(changeWindowOptions(win, path.join(__dirname, 'preload.js'), process.platform));

	changeWin = child;
	lockDownChatWindow(child.webContents, child.webContents.session, { onOpenExternal: (url) => { if (isOpenableExternally(url) && !isInternalUrl(url, UI_URL)) shell.openExternal(url); } });
	child.webContents.on('before-input-event', (event, input) => { if (closesChooser(input)) { event.preventDefault(); child.close(); } });
	child.once('closed', () => {
		changeChooser?.stop();
		if (changeWin === child) { changeWin = null; changeChooser = null; }
		log('chooser (from Models): closed');
	});
	storeKeeper.watch();
	const close = () => { if (!child.isDestroyed()) child.close(); };
	const handle = await startFirstRun({
		mode: 'change', canLeave: true, onLeave: async () => close(),
		win: child, dataDir: DATA, storeUrl: STORE_URL, uiUrl: UI_URL, app, dialog, packaged: isPackagedApp(app), log, modelTimeoutMs: READY_TIMEOUT_MS,
		keepStore: () => storeKeeper.ensure(),
		keepModel: async () => undefined, // a chooser from Models never starts the chat model
		openLog: () => shell.openPath(path.join(DATA, 'logs', 'llama-server.log')),
		onReady: async () => undefined,
		onUseModel: async (id) => {
			const address = useModelUrl(UI_URL, id);

			if (!address) return { ok: false, error: 'not allowed' };
			close();
			if (win && !win.isDestroyed()) {
				// the chat page is already open: change its hash (no reload, so a reply that is streaming is not cut off); a window showing something else loads the page
				if (win.webContents.getURL().startsWith(UI_URL)) await win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(useModelHash(id))}`);
				else await win.loadURL(address);
			}

			return { ok: true };
		}
	});

	if (changeWin === child) changeChooser = handle; else handle.stop();
	log('chooser (from Models): opened');

	return { ok: true };
}

/** Open the chooser because no model works (B4, B6, B8 of docs/plans/change-model.md). `why` is one of a fixed few words, only ever logged. */
let choosing = null;
let modelWasWatched = true; // whether the model keeper was running when the chooser opened (Back to Margin puts it back the way it was)

/** Single flight: a second click on "Choose another model" while the chooser is loading is the same open, not a second one (and never an unhandled rejection). */
function chooseModel(why, { canLeave = false } = {}) {
	if (!win || win.isDestroyed()) return Promise.resolve();
	if (choosing) return choosing;
	log(`chooser: opened (${why})`);
	choosing = startChooser({ chooseAgain: true, canLeave }).catch((error) => log(`chooser: ${error?.message || error}`)).finally(() => { choosing = null; });

	return choosing;
}

/** "Back to Margin" on a chooser that was opened from the chat: the chat again, with the model keeper as it was. Nothing in server.env or the model files changes. */
let leaving = false;

async function leaveChooser() {
	if (!win || win.isDestroyed() || leaving) return;
	leaving = true;
	try {
		await leaveChooserOnce();
	} finally {
		leaving = false;
	}
}

async function leaveChooserOnce() {
	log('chooser: back to the chat');
	if ((await probe(`${UI_URL}/health`)) === 'down') {
		if (services.partWanted('model')) { await startUp(); return; } // nothing serves the chat page: the normal start (its waiting and failure screens)
		// the person stopped the model (Systems > Chat model > Stop): Back never starts it behind their back, it shows what the menu's Stop shows
		await win.loadFile(path.join(__dirname, 'starting.html'));
		showStatus('The model is stopped', 'Start it again from the menu: Services > Start the model.');

		return;
	}
	await openChat();
	if (!modelWasWatched) modelKeeper.stop();
}

/**
 * A model change the app was closed in the middle of (switch.json is still `pending`): finished or rolled back BEFORE the chat opens, so the person is never left on a
 * half-made switch. Needs the chat store (it holds the record), so that is started first when it is down. Never throws: the chat opens either way.
 */
async function recoverSwitch() {
	return recoverAtStart({
		pendingOnDisk: pendingSwitchOnDisk,
		storeUp: () => ok(`${STORE_URL}/health`),
		ensureStore: () => storeKeeper.ensure(),
		isPaired: () => Boolean(signedInBridge?.isPaired()),
		run: (action, args) => services.run(action, args),
		log
	});
}

/** switch.json says `pending`: the store wrote it before it changed server.env, and the app never got to commit or roll back. */
function pendingSwitchOnDisk() {
	try {
		return JSON.parse(fs.readFileSync(path.join(process.env.MARGIN_DATA_DIR || DATA, 'switch.json'), 'utf8')).state === 'pending';
	} catch {
		return false;
	}
}

/** The model and the store answer: show the chat. */
async function openChat() {
	await readState();
	refresh();
	storeKeeper.watch();
	modelKeeper.watch();
	if (win) await win.loadURL(takePendingHash(UI_URL));
	applyPendingLink();
	void checkStoreBuild();
}

// The folder picker of the chat's "working directory" box: returns the real path of the folder the person
// clicked (the browser's own dialog tells the page only the folder's name), and changes nothing else.
async function pickFolder(options) {
	const title = typeof options?.title === 'string' && options.title.length <= 100 ? options.title : 'Choose the working folder for this chat';
	const result = await dialog.showOpenDialog(win ?? undefined, {
		title,
		properties: ['openDirectory', 'createDirectory'],
		defaultPath: workspace || os.homedir()
	});

	return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
}


const fromChat = (event) => fromChatPage(win, event);

// the folder handlers answer the chat window only, like every other handler here
// a picture of a region of THIS window's side panel for Area and Draw on text (capture.js: the main window only, no screen, no other window)
const capture = createCapture(() => win);
ipcMain.handle('desktop:capture-panel', (event, args) => (fromChat(event) ? capture.panel(event, args) : { ok: false, error: 'not allowed' }));
ipcMain.handle('desktop:explain-kill', (event, name) => (fromChat(event) ? killExplainFrame(event, name) : { ok: false, reason: 'not the chat page' }));
// Show in Finder: the chat page sends the chat's id and a path inside its folder; the store finds the place, and reveal.js checks it again and only ever reveals it (never opens it)
const reveal = createReveal({ fetch: (url, init) => fetch(url, init), storeUrl: STORE_URL, token: () => signedInBridge?.token(), shell, dataDir: DATA, fs });
ipcMain.handle('desktop:reveal', (event, args) => (fromChat(event) ? reveal(args) : { ok: false, error: 'not allowed' }));
ipcMain.handle('desktop:open-folder', (event) => (fromChat(event) ? chooseFolder() : null));
ipcMain.handle('desktop:pick-folder', (event, options) => (fromChat(event) ? pickFolder(options) : null));
ipcMain.handle('desktop:workspace', (event) => (fromChat(event) ? workspace : null));
// the model setup answers the first-run page only (the sender's address is checked in firstrun/bridge.js)
// (the chooser opened from Models has its own handle and window; each answers only the page of its own window, the other answers null)
ipcMain.handle('desktop:firstrun', async (event, action, arg) => {
	const mine = changeChooser ? await changeChooser.handle(event, String(action), arg) : null;

	return mine !== null || !firstRun ? mine : firstRun.handle(event, String(action), arg);
});
// "Set up a model" on the chat page opens the chooser (the first-run page, in this window). Only the chat page may ask, and only with one of these reasons.
const CHOOSER_REASONS = ['no-model', 'missing-file', 'down'];

ipcMain.handle('desktop:models', async (event, action, args) => {
	if (!fromChat(event)) return { ok: false, error: 'not allowed' };
	// Did the desktop watchdog stop restarting the model, AND is the model one the person wants running? A model stopped on purpose (Systems > Chat model > Stop) is
	// never "will not start": the store's own retry countdown cannot tell the two apart, so the page asks here before it says so.
	if (action === 'gaveUp') return { gaveUp: watchdogGaveUp({ keeper: modelKeeper, wanted: () => Boolean(services?.partWanted('model')), quitting }) };
	if (action !== 'openChooser') return { ok: false, error: 'not allowed' };
	if (args?.reason === 'change') return openChangeChooser(); // "Get another model" on Models: a child window, nothing replaces the chat
	const reason = CHOOSER_REASONS.includes(args?.reason) ? args.reason : 'no-model';

	await chooseModel(reason, { canLeave: true });

	return { ok: true };
});
const fromBar = (event) => agentBrowser.isBar(event.sender);

ipcMain.handle('desktop:computer', (event, action, args) => (fromChat(event) && computerControl ? computerControl.run(String(action), args ?? {}) : { ok: false, error: 'not allowed' }));
ipcMain.handle('desktop:services', async (event, action, args) => {
	if (!fromChat(event) || !services) return { ok: false, error: 'not allowed' };
	if (action === 'show' && args?.name === 'browser') {
		agentBrowser.menu.show(); // the agent's visible browser window, brought up from the side panel
		return { ok: true };
	}
	const result = await services.run(String(action), fromPage(args));
	if (result.ok && args?.name === 'logs') shell.openPath(result.path);
	return result;
});
ipcMain.handle('desktop:schedule', (event, action, args) => (fromChat(event) && scheduleJobs ? scheduleJobs.run(String(action), args ?? {}) : { ok: false, error: 'not allowed' }));
ipcMain.handle('desktop:google', (event, action, args) => (fromChat(event) && googleConnect ? googleConnect.run(String(action), args ?? {}) : { ok: false, error: 'not allowed' }));
ipcMain.handle('desktop:browser', (event, action, args) => (fromChat(event) ? agentBrowser.run(String(action), args ?? {}) : { ok: false, error: 'not allowed' }));
ipcMain.handle('bar:get-state', (event) => (fromBar(event) ? agentBrowser.state() : null));
/** @type {[string, (arg: string) => void][]} what each message from the browser bar does; the argument is checked or converted inside */
const BAR_ACTIONS = [
	['bar:navigate', (url) => agentBrowser.bar.navigate(url)],
	['bar:new-tab', () => agentBrowser.bar.newTab()],
	['bar:switch-tab', (id) => agentBrowser.bar.switchTab(Number(id))],
	['bar:close-tab', (id) => agentBrowser.bar.closeTab(Number(id))],
	['bar:back', () => agentBrowser.bar.back()],
	['bar:reload', () => agentBrowser.bar.reload()],
	['bar:paused', (value) => agentBrowser.bar.setPaused(value)]
];

for (const [channel, act] of BAR_ACTIONS) {
	ipcMain.on(channel, (event, arg) => fromBar(event) && act(arg));
}



// ---- margin:// links: a notification's click opens or raises Margin and lands on the item ----
let pendingHash = null; // a link that arrived before the page could take it (cold start, or the model's page still loading)

/** The page is the real app (not the starting or first-run page), so a route can be set now. */
const pageReady = () => Boolean(win && !win.isDestroyed() && win.webContents.getURL().startsWith(UI_URL) && !win.webContents.isLoading());

async function openLink(link) {
	const hash = parseLink(link);

	if (!hash) return false;

	log(`link: ${link.split('?')[0]}`);
	showWindow(win);

	if (pageReady()) return goTo(win, hash);

	pendingHash = hash;

	return true;
}

/** The page address for a load: the waiting link's route on the end, once. */
function takePendingHash(base) {
	const hash = pendingHash;

	pendingHash = null;

	return hash ? `${base}/${hash}` : base;
}

function applyPendingLink() {
	if (!pendingHash || !pageReady()) return;

	const hash = pendingHash;

	pendingHash = null;
	void goTo(win, hash);
}

app.on('open-url', (event, url) => { // macOS: a margin:// link, also before the window exists
	event.preventDefault();
	void openLink(url);
});
if (!process.env.MARGIN_TEST_OFFSCREEN && !app.isDefaultProtocolClient('margin')) {
	app.setAsDefaultProtocolClient('margin');
}

const single = app.requestSingleInstanceLock();

if (!single) {
	app.quit();
} else {
	app.on('second-instance', (_event, argv) => {
		if (win) {
			if (win.isMinimized()) win.restore();
			win.focus();
		}
		const link = linkFromArgv(argv);

		if (link) void openLink(link);

		const folder = folderFromArgv(argv);

		if (folder) void askArgvFolder(folder).then((ok) => ok && setWorkspace(folder).catch((e) => log(`open failed: ${e.message}`)));
	});

	app.whenReady().then(async () => {
		computerControl = createComputerController({ parent: () => win, onLog: (line) => log(line), onStateChange: () => buildMenu() });
		scheduleJobs = createScheduleController({ keyDir: app.getPath('userData'), storeUrl: STORE_URL, parent: () => win, onLog: (line) => log(line), token: () => signedInBridge?.token() });
		scheduleJobs.start();
		signedInBridge = createSignedInBridge({ storeUrl: STORE_URL, browser: agentBrowser, onLog: (line) => log(line) });
		signedInBridge.start();
		googleConnect = createGoogleController({ storeUrl: STORE_URL, token: () => signedInBridge.token(), openUrl: (url) => shell.openExternal(url), onLog: (line) => log(line) });
		services = createServicesController({
			runSh: RUN_SH,
			logDir: path.join(DATA, 'logs'),
			uiUrl: UI_URL,
			storeUrl: STORE_URL,
			configFile: process.env.SERVER_ENV || path.join(DATA, 'server.env'), // run.sh reads the same variable
			bridgeToken: () => signedInBridge?.token(), // the pairing token only this app holds: a model switch needs it, so a web page cannot start one
			modelSwitchTimes: { readyTimeoutMs: READY_TIMEOUT_MS },
			// a model switch (services/model-switch.js): the loading screen says what is happening, then the chat comes back by itself (the store keeps the sentence of a rollback for Home)
			modelSwitchScreen: {
				begin: (label) => { if (win) void win.loadFile(path.join(__dirname, 'starting.html')).then(() => showStatus(`Switching to ${label}`, 'Stopping the current model. Margin goes back to it if the new one does not start.')); },
				progress: (title, detail) => showStatus(title, detail),
				done: () => { if (win && !win.isDestroyed()) void win.loadURL(`${UI_URL}/#/home`); },
				failed: (title, detail, options) => void showFailedView(title, detail, options)
			},
			openUrl: (url) => void shell.openExternal(url), // Phoenix's address, in the person's own browser
			log,
			// llama-server also serves the page: show the loading screen while it is away, and come back by itself
			onModelGone: (action) => {
				if (win) void win.loadFile(path.join(__dirname, 'starting.html')).then(() => showStatus(action === 'stop' ? 'The model is stopped' : 'Restarting the model', action === 'stop' ? 'Start it again from the menu: Services > Start the model.' : 'Loading the model takes a minute or two.'));
			},
			onModelBack: () => void waitForModel(),
			expectedBuild: () => (expectedBuild === undefined ? (expectedBuild = expectedBuildId(ROOT)) : expectedBuild)
		});
		const keep = (name, label, url, graceMs, gaveUpDetail, chooser = false) =>
			createServiceKeeper({
				label,
				probe: () => probe(`${url}/health`),
				start: async () => {
					await services.startPart(name); // the control panel's own start: ONLY=<name> run.sh
				},
				wanted: () => !quitting && services.partWanted(name),
				graceMs,
				log,
				onGiveUp: () => {
					showStatus(`The ${label} keeps stopping`, gaveUpDetail);
					if (chooser) showChooseLink(); // the way out that is not "wait": a model that keeps stopping may be one this Mac cannot run
				}
			});

		storeKeeper = keep('store', 'chat store', STORE_URL, 0, `Margin restarted it 3 times in 10 minutes and will not try again for now. See ${path.join(DATA, 'logs', 'store.log')} and ${LOG}.`);
		modelKeeper = keep('model', 'chat model', UI_URL, Math.min(READY_TIMEOUT_MS, MODEL_GRACE_MS), `Margin restarted it 3 times in 10 minutes and will not try again for now. See ${path.join(DATA, 'logs', 'llama-server.log')} and ${LOG}.`, true);
		buildMenu();
		await readState();
		const requested = folderFromArgv(process.argv);

		// Opening the app without a folder starts with none. A folder left over from the last time is never
		// carried silently into new chats (that is how every chat ended up working in the program's own source).
		if (!requested && workspace) await setWorkspace(null).catch(() => {});

		const startLink = linkFromArgv(process.argv);

		if (startLink) pendingHash = parseLink(startLink); // the first load of the page starts on the item (a route set after the load loses to the app's own redirect to Home)
		// For the end-to-end test only: lets a script drive the same functions the menu uses (set BEFORE the window starts up, which can wait for the model for minutes).
		global.__desktop = { makeBrowser: (extra) => (global.__testBrowser = createBrowserController({ ...browserOptions, ...extra })), showChooseLink, chooseModel, keepers: () => ({ model: modelKeeper?.watching(), store: storeKeeper?.watching(), modelGaveUp: modelKeeper?.gaveUp() }), openLink, checkStoreBuild, agentBrowser, computerControl, scheduleJobs, signedInBridge, services, setWorkspace, chooseFolder, state: () => ({ workspace, recent, startedServers: Boolean(child) }) };
		await createWindow();
		if (requested && (await askArgvFolder(requested))) await setWorkspace(requested).catch((e) => dialog.showErrorBox('Could not open that folder', String(e.message || e)));

	});

	app.on('before-quit', () => {
		quitting = true;
		firstRun?.stop();
		storeKeeper?.stop();
		modelKeeper?.stop();
		agentBrowser.dispose();
		computerControl?.dispose();
		scheduleJobs?.dispose();
		signedInBridge?.dispose();
		if (child) services?.dispose(); // parts restarted from the control panel go with the app only if the app started them
		stopServers();
	});
	app.on('window-all-closed', () => app.quit());
}
