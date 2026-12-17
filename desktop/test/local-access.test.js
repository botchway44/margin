// C-422 Slice 2: the page-by-page address rule (browser/local-access.js) and the shared address table. No Electron, no network: tabs are fakes, names resolve from a table.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TEXT, classifyHost, createLocalAccess } = require('../browser/local-access');

const TABLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'store', 'tests', 'fixtures', 'local-addresses.json'), 'utf8')).cases;

test('the shared address table gives the same class as the store gives it', () => {
	for (const c of TABLE) {
		if (c.url === null) continue;

		assert.equal(classifyHost(new URL(c.url).hostname), c.class, c.url);
	}
});

function world({ on = true, ports = [8123, 8124, 6026], names = {} } = {}) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-access-'));
	let tick = 1;
	const write = (name, value) => {
		fs.mkdirSync(path.join(dir, 'local-access'), { recursive: true });
		const file = path.join(dir, 'local-access', name);

		fs.writeFileSync(file, JSON.stringify(value));
		fs.utimesSync(file, 1, tick++); // a rewrite within one clock tick must still be seen
	};
	const urls = { 1: 'about:blank', 2: 'about:blank' }; // what each tab's page is showing NOW (committed)
	const origins = {}; // a frame's origin when it is not the address's own (an error page: 'null')
	const tab = (n, wc, hidden) => ({ hidden, view: { webContents: { getURL: () => urls[n], id: wc, mainFrame: { get origin() { return origins[n] ?? new URL(urls[n]).origin; } } } } });
	const tabs = new Map([[1, tab(1, 101, false)], [2, tab(2, 102, true)]]);
	const access = createLocalAccess({ dataDir: dir, tabs, resolveName: async (host) => names[host] ?? [] });

	write('state.json', { switches: { browser_local: on }, ports });

	return { access, dir, flip: (value) => write('state.json', { switches: { browser_local: value }, ports }), show: (n, url, origin) => { urls[n] = url; if (origin) origins[n] = origin; else delete origins[n]; }, write };
}

const req = (url, wc, type = 'xhr', frame = undefined) => ({ frame, resourceType: type, url, webContentsId: wc });
/** The frames of a request: the page's top address, and the frame that makes it (the top itself unless `frameUrl` says another). */
const from = (top, frameUrl = top) => ({ parent: { url: top }, top: { url: top }, url: frameUrl });

test('with the switch off nothing local opens for anyone, and the refusal names the setting', async () => {
	const { access } = world({ on: false });
	const verdict = await access.check('http://localhost:3000/', { kind: 'model' });

	assert.equal(verdict.ok, false);
	assert.equal(verdict.text, TEXT.off('http://localhost:3000/'));
	assert.match(verdict.text, /Settings > Tools > This is my own Mac/);
	assert.equal((await access.check('http://localhost:3000/', { kind: 'person', tab: 1 })).ok, false);
});

test('with the switch on the model and the person can open local addresses (positive control)', async () => {
	const { access } = world();

	for (const kind of ['model', 'person']) {
		for (const url of ['http://localhost:3000/', 'http://127.1:5173/', 'http://192.168.1.20:8080/', 'http://[::1]:3000/']) assert.equal((await access.check(url, { kind })).ok, true, `${kind} ${url}`);
	}
});

test("Margin's own ports and the never ranges are refused with the switch on, on every local address", async () => {
	const { access, write } = world({ ports: [8123, 8124, 6026] });

	write('desktop-ports.json', { oauth: 51222, proxy: 51111 });
	for (const host of ['localhost', '127.0.0.1', '127.1', '[::1]', '192.168.1.20', '10.0.0.5', '[::ffff:127.0.0.1]']) {
		for (const port of [8123, 8124, 6026, 8888, 51111, 51222]) {
			const verdict = await access.check(`http://${host}:${port}/`, { kind: 'model' });

			assert.equal(verdict.ok, false, `${host}:${port}`);
			assert.equal(verdict.text, TEXT.own(`http://${host}:${port}/`));
		}
	}
	for (const url of ['http://0.0.0.0:3000/', 'http://169.254.169.254/', 'http://[fd00:ec2::254]/', 'http://100.108.1.1/', 'http://0.250.250.254/', 'http://224.0.0.1/']) {
		assert.equal((await access.check(url, { kind: 'model' })).text, TEXT.never(url), url);
	}
});

test('the fixed ports hold when the store lists none (B5: emptying FIXED_PORTS must go red)', async () => {
	const { access } = world({ ports: [] });

	for (const port of [8123, 8124, 6026, 8888]) assert.equal((await access.check(`http://localhost:${port}/`, { kind: 'model' })).text, TEXT.own(`http://localhost:${port}/`), String(port));
	assert.equal((await access.check('http://localhost:8889/', { kind: 'model' })).ok, true, 'the next port opens');
});

test('schemes other than http and https never open', async () => {
	const { access } = world();

	for (const url of ['file:///etc/passwd', 'chrome://settings', 'devtools://devtools', 'view-source:http://localhost/', 'javascript:alert(1)', 'data:text/html,hi', 'blob:http://localhost/x', 'ws://localhost:3000/']) {
		assert.equal((await access.check(url, { kind: 'model' })).ok, false, url);
	}
	assert.equal((await access.check('about:blank', { kind: 'model' })).ok, true);
});

test('a public page never reaches local, by anything it loads or any redirect (D5)', async () => {
	const { access, show } = world();

	show(1, 'http://8.8.8.8/');
	assert.equal(await access.request(req('http://8.8.8.8/', 101, 'mainFrame')), true);
	for (const type of ['xhr', 'image', 'script', 'subFrame', 'webSocket', 'other']) assert.equal(await access.request(req('http://localhost:3000/x', 101, type, from('http://8.8.8.8/'))), false, type);
	assert.equal(await access.request(req('http://localhost:3000/', 101, 'mainFrame')), false, 'a page-started navigation or redirect to local');
	assert.equal(await access.request(req('http://localhost:3000/x', undefined, 'xhr')), false, 'a request with no tab (a service worker)');
	assert.equal(await access.request(req('http://localhost:3000/x', 999, 'xhr')), false, 'a tab this controller does not know');
});

test('an address the model opens is let through once, with exactly the redirect hops it makes, and its page may reach local addresses', async () => {
	const { access, show } = world();

	assert.equal((await access.check('http://localhost:3000/', { kind: 'model', tab: 1 })).ok, true);
	assert.equal(await access.request(req('http://localhost:3000/other', 101, 'mainFrame')), false, 'only exactly the address that was approved');
	assert.equal(await access.request(req('http://localhost:3000/', 101, 'mainFrame')), true);
	assert.equal(await access.request(req('http://localhost:3000/login', 101, 'mainFrame')), false, 'a hop nobody redirected to is not part of the chain');
	access.redirected({ redirectURL: 'http://localhost:3000/login', resourceType: 'mainFrame', url: 'http://localhost:3000/', webContentsId: 101 });
	assert.equal(await access.request(req('http://localhost:3000/login', 101, 'mainFrame')), true, 'a redirect of that navigation');
	show(1, 'http://localhost:3000/login'); // it loaded: the tab shows the local page
	access.settled(1);
	const mine = from('http://localhost:3000/login');

	assert.equal(await access.request(req('http://localhost:3000/', 101, 'mainFrame')), true, 'a reload or a link inside the local page');
	assert.equal(await access.request(req('http://localhost:8000/api', 101, 'xhr', mine)), true, 'the dev app calls its own API');
	assert.equal(await access.request(req('http://10.0.0.5:9000/x', 101, 'image', mine)), true);
	assert.equal(await access.request(req('http://localhost:8124/api/chats', 101, 'xhr', mine)), false, "even a local page never reaches Margin's own port");
	assert.equal(await access.request(req('http://169.254.169.254/latest', 101, 'xhr', mine)), false);
	assert.equal(await access.request(req('http://8.8.8.8/', 101, 'xhr', mine)), true, 'public subresources are fine as before');
	assert.equal(await access.request(req('http://localhost:3000/x', 102, 'xhr', mine)), false, "another tab's page is not this one");
});

test('B1: a local open that never loads leaves the public page where it was, with no local reach', async () => {
	const { access, show } = world();

	show(1, 'http://8.8.8.8/'); // the tab shows a public page
	assert.equal((await access.check('http://localhost:3000/x', { kind: 'model', tab: 1 })).ok, true); // the model's goto: the request goes out ...
	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'mainFrame')), true);
	// ... and it answers 204, fails or becomes a download: nothing commits, the tab still shows the public page
	for (const url of ['http://localhost:5000/admin', 'http://127.0.0.1:5000/admin']) assert.equal(await access.request(req(url, 101, 'xhr', from('http://8.8.8.8/'))), false, url);
	access.settled(1);
	assert.equal(await access.request(req('http://localhost:3000/y', 101, 'mainFrame')), false, 'the chain ended with the navigation');
});

test('B-R1: while the model\'s local navigation is loading, a public page cannot send its own tab to a local address (timer, link, form POST)', async () => {
	const { access, show } = world();

	show(1, 'http://8.8.8.8/'); // evil.test is showing
	assert.equal((await access.check('http://localhost:3000/slow', { kind: 'model', tab: 1 })).ok, true);
	assert.equal(await access.request(req('http://localhost:3000/slow', 101, 'mainFrame')), true, 'the model\'s navigation, still loading');
	// 1.2 s later the page runs location.href = ... or form.submit(): main-frame requests the model never asked for
	for (const url of ['http://localhost:3999/hit', 'http://127.0.0.1:3000/slow', 'http://localhost:3000/slow?other=1', 'http://localhost:3000/slow/']) {
		assert.equal(await access.request(req(url, 101, 'mainFrame')), false, `${url}: not the approved address nor a hop of it`);
	}
	assert.equal(await access.request(req('http://localhost:3999/hit', 101, 'mainFrame', from('http://8.8.8.8/'))), false, 'also with the page\'s frame named');
	access.settled(1);
	assert.equal(await access.request(req('http://localhost:3999/hit', 101, 'mainFrame')), false, 'and with no navigation in flight (the control)');
});

test('B-R2: a public hop taints the navigation: a later local hop is refused even from a local page', async () => {
	const { access, show } = world();

	show(1, 'http://localhost:3000/docs'); // the dev app's docs page
	assert.equal(await access.request(req('http://8.8.8.8/out', 101, 'mainFrame')), true, 'the link out to a public site');
	access.redirected({ redirectURL: 'http://localhost:5000/admin', resourceType: 'mainFrame', url: 'http://8.8.8.8/out', webContentsId: 101 }); // ... which answers 302 to localhost
	assert.equal(await access.request(req('http://localhost:5000/admin', 101, 'mainFrame')), false);
	access.settled(1);
	assert.equal(await access.request(req('http://localhost:3000/next', 101, 'mainFrame')), true, 'control: a plain link inside the local page, once the navigation ended');
	access.redirected({ redirectURL: 'http://localhost:3000/next2', resourceType: 'mainFrame', url: 'http://localhost:3000/next', webContentsId: 101 });
	assert.equal(await access.request(req('http://localhost:3000/next2', 101, 'mainFrame')), true, 'a local to local redirect without a public hop');
});

test('B-R4: a blocked navigation leaves an error page whose origin is null: it is not a local page', async () => {
	const { access, show } = world();

	show(1, 'http://localhost:3000/blocked', 'null'); // getURL() answers the blocked address, the frame's origin is null
	assert.equal((await access.check('http://localhost:3001/', { kind: 'page', tab: 1 })).text, TEXT.page('http://localhost:3001/'));
	assert.equal(await access.request(req('http://localhost:8000/x', 101, 'xhr', { parent: { url: 'http://localhost:3000/blocked' }, top: { origin: 'null', url: 'http://localhost:3000/blocked' }, url: 'http://localhost:3000/blocked', origin: 'null' })), false);
	assert.equal(await access.request(req('http://localhost:3002/', 101, 'mainFrame')), false, 'a link from it is not a link from a local page');
	show(1, 'http://localhost:3000/ok'); // control: the same address when the page really loaded
	assert.equal((await access.check('http://localhost:3001/', { kind: 'page', tab: 1 })).ok, true);
});

test('B2: a public frame inside a local page gets no local reach, and a local frame does', async () => {
	const { access, show } = world();

	show(1, 'http://localhost:3000/');
	assert.equal(await access.request(req('http://localhost:8000/x', 101, 'xhr', from('http://localhost:3000/', 'http://8.8.8.8/'))), false, 'a request made by a public iframe');
	assert.equal(await access.request(req('http://localhost:8000/x', 101, 'xhr', from('http://localhost:3000/', 'http://localhost:3000/'))), true);
	assert.equal(await access.request(req('http://localhost:8000/x', 101, 'xhr', from('http://localhost:3000/', ''))), false, 'a frame whose address cannot be read is not local');
	assert.equal(await access.request(req('http://localhost:8000/x', 101, 'xhr')), false, 'no frame at all (a worker)');
});

test('B7: WebSockets to local addresses open only from a local page, never to Margin, never from a public one', async () => {
	const { access, show } = world();

	show(1, 'http://localhost:3000/');
	assert.equal(await access.request(req('ws://localhost:3000/hmr', 101, 'webSocket', from('http://localhost:3000/'))), true, 'hot reload from a local page');
	assert.equal(await access.request(req('ws://127.0.0.1:8124/', 101, 'webSocket', from('http://localhost:3000/'))), false, "Margin's port");
	assert.equal(await access.request(req('wss://example.com/s', 101, 'webSocket', from('http://localhost:3000/'))), false, 'a public WebSocket stays refused');
	assert.equal(await access.request(req('ws://8.8.8.8/s', 101, 'webSocket', from('http://localhost:3000/'))), false, 'also to a public address that needs no lookup (B-R5: this line is the only thing refusing it)');
	show(1, 'http://8.8.8.8/');
	assert.equal(await access.request(req('ws://localhost:3000/hmr', 101, 'webSocket', from('http://8.8.8.8/'))), false, 'from a public page');
	show(2, 'http://localhost:3000/');
	assert.equal(await access.request(req('ws://localhost:3000/hmr', 102, 'webSocket', from('http://localhost:3000/'))), false, "a job's tab");
});

test('B5: the grant for an open expires after 30 seconds', async () => {
	const { access } = world();
	const real = Date.now;

	try {
		await access.check('http://localhost:3000/', { kind: 'model', tab: 1 });
		Date.now = () => real() + 31_000;
		assert.equal(await access.request(req('http://localhost:3000/', 101, 'mainFrame')), false);
		Date.now = real;
		await access.check('http://localhost:3000/', { kind: 'model', tab: 1 });
		Date.now = () => real() + 29_000;
		assert.equal(await access.request(req('http://localhost:3000/', 101, 'mainFrame')), true, 'inside the window it is let through');
	} finally {
		Date.now = real;
	}
});

test('a link or pop-up from a page is a page request: local only from a local page', async () => {
	const { access, show } = world();

	assert.equal((await access.check('http://localhost:3000/', { kind: 'page', tab: 1 })).text, TEXT.page('http://localhost:3000/'));
	show(1, 'http://localhost:3000/');
	assert.equal((await access.check('http://localhost:3001/', { kind: 'page', tab: 1 })).ok, true);
});

test('a scheduled job acts as if every switch were off, with a text of its own', async () => {
	const { access, show } = world();

	assert.equal((await access.check('http://localhost:3000/', { kind: 'job' })).text, TEXT.job('http://localhost:3000/'));
	assert.match(TEXT.job('x'), /scheduled runs never open local addresses/);
	assert.doesNotMatch(TEXT.job('x'), /Settings/);
	assert.equal((await access.check('http://localhost:3000/', { kind: 'model', tab: 2 })).ok, false, 'a hidden tab is a job tab');
	await access.check('http://localhost:3000/', { kind: 'model', tab: 1 });
	show(2, 'http://localhost:3000/');
	assert.equal(await access.request(req('http://localhost:3000/', 102, 'mainFrame')), false);
});

test('a flip takes effect on the next request with no restart, and a broken file means off', async () => {
	const { access, dir, flip, show } = world();

	show(1, 'http://localhost:3000/');
	const mine = from('http://localhost:3000/');

	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'xhr', mine)), true);
	flip(false);
	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'xhr', mine)), false);
	flip(true);
	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'xhr', mine)), true);
	fs.writeFileSync(path.join(dir, 'local-access', 'state.json'), '{"switches": {"browser_');
	fs.utimesSync(path.join(dir, 'local-access', 'state.json'), 1, 999);
	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'xhr', mine)), false);
	assert.equal((await createLocalAccess({ dataDir: null, tabs: new Map() }).check('http://localhost/', { kind: 'model' })).ok, false, 'no data folder: off');
});

test('a .local name must resolve only to local addresses; a public name that resolves local gets the rebinding text', async () => {
	const { access } = world({ names: { 'printer.local': ['192.168.1.20'], 'evil.local': ['93.184.216.34'], 'mixed.local': ['192.168.1.20', '93.184.216.34'], 'rebind.example.com': ['127.0.0.1'] } });

	assert.equal((await access.check('http://printer.local/', { kind: 'model' })).ok, true);
	assert.equal((await access.check('http://evil.local/', { kind: 'model' })).text, TEXT.rebind('http://evil.local/'));
	assert.equal((await access.check('http://mixed.local/', { kind: 'model' })).ok, false);
	assert.equal((await access.check('http://nowhere.local/', { kind: 'model' })).ok, false);
	assert.equal((await access.check('http://rebind.example.com/', { kind: 'model' })).text, TEXT.rebind('http://rebind.example.com/'));
	assert.equal((await access.check('http://localhost:3000@evil.example/', { kind: 'model' })).ok, false, 'the host is evil.example, which is not local and not public here');
});
