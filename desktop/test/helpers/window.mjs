// The ONE way a desktop spec reaches the app's windows and resizes them. Off screen (test-mode.js) the windows are
// QuietWindow subclasses and BrowserWindow.getAllWindows() answers an empty list, so a spec NEVER calls it (the guard test
// test/quiet-specs.test.js fails any spec that does). Windows are found through their web contents (type 'window'), then
// BrowserWindow.fromWebContents; the main window is the one showing the chat page (LLAMA_UI_URL).
//   inApp(app, src, ...args)  runs `src` (a function body) in the app with: main (the chat window), all (every window),
//                             others (all but main), ipcMain (to listen to what a view sends), a (the args array). It may `return` a value and `await`.
//   mainWindow(app)           win(src, ...args): like inApp with `w` = the main window (win('return w.getTitle();'))
//   setViewport(app, page, width, height)   content size of the main window (lifts its minimum), then lets layout settle
//   windowCounts(app)         { total, visible } top-level windows
//   windowUrls(app)           the URL of every window and of every view docked in it
const PRELUDE = `
	const host = new URL(process.env.LLAMA_UI_URL).host;
	const all = [...new Set(webContents.getAllWebContents().filter((x) => x.getType() === 'window').map((x) => BrowserWindow.fromWebContents(x)).filter(Boolean))];
	const main = all.find((x) => x.webContents.getURL().includes(host));
	const others = all.filter((x) => x !== main);
	const w = main;
`;

export const inApp = (app, src, ...args) => app.evaluate(
	({ BrowserWindow, ipcMain, webContents }, [body, a, prelude]) => new (Object.getPrototypeOf(async () => {}).constructor)('BrowserWindow', 'webContents', 'ipcMain', 'a', `${prelude}\n${body}`)(BrowserWindow, webContents, ipcMain, a),
	[src, args, PRELUDE]
);

/** Returns win(src, ...args): runs `src` with `w` (the main BrowserWindow) and `a` (the args array); throws if there is no main window. */
export const mainWindow = (app) => (src, ...args) => inApp(app, `if (!main) throw new Error('the main window (the page at ' + host + ') was not found');\n${src}`, ...args);

export async function setViewport(app, page, width, height, settleMs = 500) {
	await mainWindow(app)('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height);
	await page.waitForTimeout(settleMs);
}

/** Content size of the other window whose URL contains `part` (a child window such as the model chooser). */
export const setChildViewport = (app, part, width, height) => inApp(app, "const c = others.find((x) => x.webContents.getURL().includes(a[0])); c.setMinimumSize(300, 300); c.setContentSize(a[1], a[2]);", part, width, height);

export const windowCounts = (app) => inApp(app, 'return { total: all.length, visible: all.filter((x) => x.isVisible()).length };');

export const windowUrls = (app) => inApp(app, "return all.flatMap((x) => [x.webContents.getURL(), ...x.contentView.children.map((v) => v.webContents?.getURL() ?? '')]);");

/** Starts a download the way a person's click does (no agent call is in flight): of `url`, in the page whose address starts with `base` (the newest such page when `newest`). */
export const downloadIn = (app, base, url, newest = false) => inApp(app, 'const pages = webContents.getAllWebContents().filter((x) => x.getURL().startsWith(a[0])); pages[a[2] ? pages.length - 1 : 0].downloadURL(a[1]);', base, url, newest);
