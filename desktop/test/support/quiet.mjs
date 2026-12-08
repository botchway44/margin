// Keeps a test's Electron windows off the person's screen: no Dock icon, every window hidden the moment it is created or shown,
// and moved far off-screen as a second guard. The page still renders and can be driven and screenshotted.
export async function keepOffScreen(app) {
	await app.evaluate(({ app: electronApp, BrowserWindow }) => {
		electronApp.dock?.hide();
		const hide = (w) => { w.setPosition(-4000, -4000); w.hide(); w.on('show', () => { w.setPosition(-4000, -4000); w.hide(); }); };
		BrowserWindow.getAllWindows().forEach(hide);
		electronApp.on('browser-window-created', (_event, w) => hide(w));
	});
}
