const test = require('node:test');
const assert = require('node:assert/strict');
const { groupCookies, siteOf, listLogins, signOut, signOutAll } = require('../browser/logins');

function fakeSession(initial) {
	const jar = initial.map((c) => ({ path: '/', secure: true, ...c }));
	const calls = { cleared: [] };

	return {
		calls,
		jar,
		cookies: {
			get: async () => jar.map((c) => ({ ...c })),
			remove: async (url, name) => {
				const host = new URL(url).hostname;
				const i = jar.findIndex((c) => c.name === name && c.domain.replace(/^\./, '') === host);

				if (i >= 0) jar.splice(i, 1);
			}
		},
		clearStorageData: async (opts) => {
			calls.cleared.push(opts);
			if (!opts.origins) jar.length = 0;
		}
	};
}

const JAR = () => [
	{ domain: '.google.com', name: 'SID', value: 'secret1', expirationDate: 1000 },
	{ domain: 'mail.google.com', name: 'a', value: 'secret2', expirationDate: 3000 },
	{ domain: 'accounts.google.com', name: 'b', value: 'secret3', expirationDate: 2000 },
	{ domain: '.bbc.co.uk', name: 'c', value: 'secret4', expirationDate: 500 }
];

test('hosts of one site group together, newest first', () => {
	const sites = groupCookies(JAR());

	assert.deepEqual(sites[0], { site: 'google.com', hosts: 3, cookies: 3, newest: 3000 });
	assert.deepEqual(sites[1], { site: 'bbc.co.uk', hosts: 1, cookies: 1, newest: 500 });
});

test('co.uk style suffixes, IPs and localhost', () => {
	assert.equal(siteOf('www.bbc.co.uk'), 'bbc.co.uk');
	assert.equal(siteOf('a.b.example.com'), 'example.com');
	assert.equal(siteOf('127.0.0.1'), '127.0.0.1');
	assert.equal(siteOf('localhost'), 'localhost');
	assert.equal(siteOf('.Example.COM'), 'example.com');
});

test('the list carries no names or values', async () => {
	const out = JSON.stringify(await listLogins(fakeSession(JAR())));

	assert.ok(!/secret|SID/.test(out));
});

test('signout removes only that site, and clears its storage', async () => {
	const ses = fakeSession(JAR());
	const reply = await signOut(ses, 'google.com');

	assert.deepEqual(reply, { ok: true, removed: 3 });
	assert.deepEqual(ses.jar.map((c) => c.domain), ['.bbc.co.uk']);
	assert.ok(ses.calls.cleared[0].origins.includes('https://mail.google.com'));
	assert.ok(ses.calls.cleared[0].storages.includes('indexdb'));
	assert.ok(!ses.calls.cleared[0].storages.includes('cookies'));
});

test('signout refuses bad site names and touches nothing', async () => {
	const ses = fakeSession(JAR());

	for (const bad of ['', 'Google.com', '../x', 'a b', 'x'.repeat(101), undefined, {}]) assert.equal((await signOut(ses, bad)).ok, false);
	assert.equal(ses.jar.length, 4);
	assert.equal(ses.calls.cleared.length, 0);
});

test('signout of an unknown site removes nothing', async () => {
	const ses = fakeSession(JAR());

	assert.deepEqual(await signOut(ses, 'nope.com'), { ok: true, removed: 0 });
	assert.equal(ses.jar.length, 4);
});

test('signout-all clears everything and counts the sites', async () => {
	const ses = fakeSession(JAR());

	assert.deepEqual(await signOutAll(ses), { ok: true, sites: 2 });
	assert.equal(ses.jar.length, 0);
});
