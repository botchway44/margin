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
	const tabs = new Map([
		[1, { hidden: false, view: { webContents: { id: 101 } } }],
		[2, { hidden: true, view: { webContents: { id: 102 } } }]
	]);
	const access = createLocalAccess({ dataDir: dir, tabs, resolveName: async (host) => names[host] ?? [] });

	write('state.json', { switches: { browser_local: on }, ports });

	return { access, dir, flip: (value) => write('state.json', { switches: { browser_local: value }, ports }), write };
}

const req = (url, wc, type = 'xhr') => ({ resourceType: type, url, webContentsId: wc });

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
		for (const port of [8123, 8124, 6026, 51111, 51222]) {
			const verdict = await access.check(`http://${host}:${port}/`, { kind: 'model' });

			assert.equal(verdict.ok, false, `${host}:${port}`);
			assert.equal(verdict.text, TEXT.own(`http://${host}:${port}/`));
		}
	}
	for (const url of ['http://0.0.0.0:3000/', 'http://169.254.169.254/', 'http://[fd00:ec2::254]/', 'http://100.108.1.1/', 'http://0.250.250.254/', 'http://224.0.0.1/']) {
		assert.equal((await access.check(url, { kind: 'model' })).text, TEXT.never(url), url);
	}
});

test('schemes other than http and https never open', async () => {
	const { access } = world();

	for (const url of ['file:///etc/passwd', 'chrome://settings', 'devtools://devtools', 'view-source:http://localhost/', 'javascript:alert(1)', 'data:text/html,hi', 'blob:http://localhost/x', 'ws://localhost:3000/']) {
		assert.equal((await access.check(url, { kind: 'model' })).ok, false, url);
	}
	assert.equal((await access.check('about:blank', { kind: 'model' })).ok, true);
});

test('a public page never reaches local, by anything it loads or any redirect (D5)', async () => {
	const { access } = world();

	assert.equal(await access.request(req('http://8.8.8.8/', 101, 'mainFrame')), true); // the tab is on a public page
	for (const type of ['xhr', 'image', 'script', 'subFrame', 'webSocket', 'other']) assert.equal(await access.request(req('http://localhost:3000/x', 101, type)), false, type);
	assert.equal(await access.request(req('http://localhost:3000/', 101, 'mainFrame')), false, 'a page-started navigation or redirect to local');
	assert.equal(await access.request(req('http://localhost:3000/x', undefined, 'xhr')), false, 'a request with no tab (a service worker)');
	assert.equal(await access.request(req('http://localhost:3000/x', 999, 'xhr')), false, 'a tab this controller does not know');
});

test('an address the model opens is let through once, and its page may reach local addresses', async () => {
	const { access } = world();

	assert.equal((await access.check('http://localhost:3000/', { kind: 'model', tab: 1 })).ok, true);
	assert.equal(await access.request(req('http://localhost:3000/other', 101, 'mainFrame')), false, 'only exactly the address that was approved');
	assert.equal(await access.request(req('http://localhost:3000/', 101, 'mainFrame')), true);
	assert.equal(await access.request(req('http://localhost:3000/', 101, 'mainFrame')), true, 'a reload or redirect inside the local page');
	assert.equal(await access.request(req('http://localhost:8000/api', 101, 'xhr')), true, 'the dev app calls its own API');
	assert.equal(await access.request(req('http://10.0.0.5:9000/x', 101, 'image')), true);
	assert.equal(await access.request(req('http://localhost:8124/api/chats', 101, 'xhr')), false, "even a local page never reaches Margin's own port");
	assert.equal(await access.request(req('http://169.254.169.254/latest', 101, 'xhr')), false);
	assert.equal(await access.request(req('http://8.8.8.8/', 101, 'xhr')), true, 'public subresources are fine as before');
	assert.equal(await access.request(req('http://localhost:3000/x', 102, 'xhr')), false, "another tab's page is not this one");
});

test('leaving the local page for a public one ends it: the public page reaches nothing local', async () => {
	const { access } = world();

	await access.check('http://localhost:3000/', { kind: 'model', tab: 1 });
	await access.request(req('http://localhost:3000/', 101, 'mainFrame'));
	assert.equal(await access.request(req('http://8.8.8.8/', 101, 'mainFrame')), true);
	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'xhr')), false);
	assert.equal(await access.request(req('http://localhost:3000/', 101, 'mainFrame')), false, 'a redirect back to local from the public page');
});

test('a link or pop-up from a page is a page request: local only from a local page', async () => {
	const { access } = world();

	assert.equal((await access.check('http://localhost:3000/', { kind: 'page', tab: 1 })).text, TEXT.page('http://localhost:3000/'));
	await access.check('http://localhost:3000/', { kind: 'model', tab: 1 });
	await access.request(req('http://localhost:3000/', 101, 'mainFrame'));
	assert.equal((await access.check('http://localhost:3001/', { kind: 'page', tab: 1 })).ok, true);
});

test('a scheduled job acts as if every switch were off, even for an address a person could open', async () => {
	const { access } = world();

	assert.equal((await access.check('http://localhost:3000/', { kind: 'job' })).text, TEXT.off('http://localhost:3000/'));
	assert.equal((await access.check('http://localhost:3000/', { kind: 'model', tab: 2 })).ok, false, 'a hidden tab is a job tab');
	await access.check('http://localhost:3000/', { kind: 'model', tab: 1 });
	assert.equal(await access.request(req('http://localhost:3000/', 102, 'mainFrame')), false);
});

test('a flip takes effect on the next request with no restart, and a broken file means off', async () => {
	const { access, dir, flip } = world();

	await access.check('http://localhost:3000/', { kind: 'model', tab: 1 });
	await access.request(req('http://localhost:3000/', 101, 'mainFrame'));
	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'xhr')), true);
	flip(false);
	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'xhr')), false);
	flip(true);
	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'xhr')), true);
	fs.writeFileSync(path.join(dir, 'local-access', 'state.json'), '{"switches": {"browser_');
	fs.utimesSync(path.join(dir, 'local-access', 'state.json'), 1, 999);
	assert.equal(await access.request(req('http://localhost:3000/x', 101, 'xhr')), false);
	assert.equal(createLocalAccess({ dataDir: null, tabs: new Map() }) && (await createLocalAccess({ dataDir: null, tabs: new Map() }).check('http://localhost/', { kind: 'model' })).ok, false, 'no data folder: off');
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
