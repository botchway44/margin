'use strict';
// Notify-only mode: `Margin --notify-only --title T --body B --link margin://open?...`. The chat store runs this when the desktop app is NOT
// running, so the banner still belongs to Margin (its name and icon, not Script Editor's) and a click opens Margin on the item:
// the click runs shell.openExternal(link), and macOS launches Margin (or raises it) with that margin:// link. It shows no window and no
// Dock icon, takes no single-instance lock, and quits on a click or after MARGIN_NOTIFY_HELPER_LIFETIME_MS (30 minutes).
// macOS lets an app notify only after the person allowed it once (System Settings > Notifications > Margin).
const { parseLink } = require('./deeplink');

const LIFETIME_MS = Number(process.env.MARGIN_NOTIFY_HELPER_LIFETIME_MS || 30 * 60 * 1000);

function readArgs(argv) {
	const out = { title: 'Margin', body: '', link: '' };

	for (let i = 0; i < argv.length; i += 1) {
		const key = argv[i].startsWith('--') ? argv[i].slice(2) : '';

		if (key in out && i + 1 < argv.length) out[key] = String(argv[(i += 1)]);
	}

	out.title = out.title.slice(0, 100);
	out.body = out.body.slice(0, 240);
	out.link = parseLink(out.link) ? out.link : '';

	return out;
}

function run(electron, argv = process.argv) {
	const { app, Notification, shell } = electron;
	const { title, body, link } = readArgs(argv);

	app.setName('Margin');
	if (process.platform === 'darwin') {
		app.setActivationPolicy('accessory');
		app.dock?.hide();
	}

	app.whenReady().then(() => {
		if (!Notification.isSupported()) return app.quit();

		const note = new Notification({ title, body, ...(link ? { actions: [{ type: 'button', text: 'Show' }] } : {}) });
		const open = () => {
			Promise.resolve(link ? shell.openExternal(link) : shell.openExternal('margin://open')).catch(() => {}).finally(() => app.quit());
		};

		note.on('click', open);
		note.on('action', open);
		note.show();
		setTimeout(() => app.quit(), LIFETIME_MS).unref();
	});
	app.on('window-all-closed', () => {}); // there are no windows: only the timer or a click ends this
}

module.exports = { run, readArgs };
