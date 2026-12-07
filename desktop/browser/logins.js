// What Margin's own browser is signed in to: cookies grouped by site, and the sign-out of one site or of everything.
// No cookie name or value is ever returned: only counts, host counts and a time.

const TWO_PART_SUFFIXES = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'co.jp', 'co.in', 'co.za', 'com.br', 'com.mx', 'com.ng', 'com.gh', 'co.ke', 'com.cn', 'com.hk', 'com.sg']);
const SITE_PATTERN = /^[a-z0-9.-]{1,100}$/;
const STORAGES = ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage'];

/** The host a cookie belongs to: lower case, without the leading dot. */
function hostOf(cookie) {
	return String(cookie.domain ?? '').replace(/^\./, '').toLowerCase();
}

/** The registrable site of a host (eTLD+1, with a short built-in list of two-part suffixes). IPs and single labels stay whole. */
function siteOf(host) {
	const h = String(host).replace(/^\./, '').toLowerCase().replace(/^\[|\]$/g, '');

	if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':')) return h;
	const labels = h.split('.').filter(Boolean);

	if (labels.length <= 2) return labels.join('.');
	const tail2 = labels.slice(-2).join('.');

	return TWO_PART_SUFFIXES.has(tail2) ? labels.slice(-3).join('.') : tail2;
}

/** Sites with how many hosts and cookies, newest first. `newest` is the latest cookie time Electron reports (epoch seconds; 0 if all are session cookies). */
function groupCookies(cookies) {
	const sites = new Map();

	for (const c of cookies) {
		const site = siteOf(hostOf(c));

		if (!site) continue;
		const row = sites.get(site) ?? { hostSet: new Set(), cookies: 0, newest: 0 };
		const time = Number(c.expirationDate ?? 0);

		row.hostSet.add(hostOf(c));
		row.cookies += 1;
		row.newest = Math.max(row.newest, Number.isFinite(time) ? Math.floor(time) : 0);
		sites.set(site, row);
	}

	return [...sites.entries()]
		.map(([site, r]) => ({ site, hosts: r.hostSet.size, cookies: r.cookies, newest: r.newest }))
		.sort((a, b) => b.newest - a.newest || a.site.localeCompare(b.site));
}

function originsOf(hosts) {
	return [...hosts].flatMap((h) => [`https://${h}`, `http://${h}`]);
}

function cookieUrl(c) {
	return `${c.secure ? 'https' : 'http'}://${hostOf(c)}${c.path || '/'}`;
}

/** `ses` is anything with cookies.get/remove and clearStorageData (Electron's session, or a fake in tests). */
async function listLogins(ses) {
	return { ok: true, sites: groupCookies(await ses.cookies.get({})) };
}

async function signOut(ses, site) {
	const name = String(site ?? '');

	if (!SITE_PATTERN.test(name)) return { ok: false, error: 'not a site name' };
	const mine = (await ses.cookies.get({})).filter((c) => siteOf(hostOf(c)) === name);
	const hosts = new Set(mine.map(hostOf));

	for (const c of mine) await ses.cookies.remove(cookieUrl(c), c.name);
	if (hosts.size) await ses.clearStorageData({ origins: originsOf(hosts), storages: STORAGES.filter((x) => x !== 'cookies') }); // cookies were removed one by one above: a cookie clear with origins also reached other sites

	return { ok: true, removed: mine.length };
}

async function signOutAll(ses) {
	const sites = new Set((await ses.cookies.get({})).map((c) => siteOf(hostOf(c))));

	await ses.clearStorageData({ storages: STORAGES });

	return { ok: true, sites: sites.size };
}

module.exports = { groupCookies, listLogins, signOut, signOutAll, siteOf };
