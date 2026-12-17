'use strict';
// "This is my own Mac" for the visible browser (board C-422, docs/plans/local-access.md D3 to D7). The page-by-page rule, with the egress proxy (store/src/chatstore/egress_proxy.py)
// as its second line.
//
// An address is local by how it is WRITTEN, never by what a name resolves to (D4): a public-looking name that resolves to a local address stays refused, so a page cannot
// rebind its way in. Only an address the model or the person OPENS counts (D5): a public page never reaches local, not by fetch, image, WebSocket, form, link, redirect or
// service worker. A page that was itself opened on a local address may reach local ones (a dev app on :3000 calling :8000). Scheduled jobs act as if every switch were off (D7).
// Never opened, whatever the switch: Margin's own ports on any local address, cloud metadata and link-local, 100.64/10, 0.0.0.0 and ::, reserved and multicast, and every
// scheme but http, https and about:blank (D3).
const dns = require('node:dns').promises;
const fs = require('node:fs');
const path = require('node:path');
const { hostAllowed, ipv6Bytes, urlAllowed } = require('./public-address');

const FIXED_PORTS = [8123, 8124, 6026, 8888]; // the app, the store, the trace viewer, SearXNG: the store's mirror lists them too (and the summary model's random one); these hold when no mirror can be read
const GRANT_MS = 30_000;
const TEXT = {
	badUrl: (url) => `blocked: ${url} is not a web address (only http and https open here)`,
	never: (url) => `blocked: ${url} is an address that never opens here (cloud metadata, link-local, shared network ranges, reserved), whatever the settings say.`,
	job: (url) => `blocked: ${url} is a local address, and scheduled runs never open local addresses.`,
	off: (url) => `blocked: ${url} is a local address, and local addresses are off. The person can turn them on in Settings > Tools > This is my own Mac.`,
	own: (url) => `blocked: ${url} is one of Margin's own ports: it never opens, whatever the settings say.`,
	rebind: (url) => `blocked: ${url} is a name that points at a local address: use localhost, an IP address or a .local name.`,
	page: (url) => `blocked: ${url} is a local address, and a web page cannot open one on its own.`,
	public: (url) => `blocked: ${url} is not a public web address, or could not be looked up.`
};

function classifyV4(address) {
	const [a, b, c] = address.split('.').map(Number);

	if (a === 0 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19))) return 'never';
	if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'local';

	return 'public';
}

function classifyV6(bytes) {
	const zeros = (n) => bytes.slice(0, n).every((x) => x === 0);
	const v4 = (at) => classifyV4(bytes.slice(at, at + 4).join('.'));

	if (zeros(10) && bytes[10] === 255 && bytes[11] === 255) return v4(12); // mapped ::ffff:a.b.c.d
	if (zeros(12) && bytes.slice(12).some((x) => x !== 0) && bytes.slice(12).join('.') !== '0.0.0.1') return v4(12); // compatible ::a.b.c.d
	if (zeros(0) && bytes.every((x) => x === 0)) return 'never'; // ::
	if (zeros(15) && bytes[15] === 1) return 'local'; // ::1
	if (bytes[0] === 0 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && bytes.slice(4, 12).every((x) => x === 0)) return v4(12); // NAT64
	if (bytes[0] === 0x20 && bytes[1] === 0x02) return v4(2); // 6to4
	if (bytes[0] === 0xff || (bytes[0] === 0xfe && (bytes[1] & 0xc0) >= 0x80)) return 'never'; // multicast, fe80::/10, fec0::/10
	if (bytes[0] === 0xfd && bytes[1] === 0x00 && bytes[2] === 0x0e && bytes[3] === 0xc2) return 'never'; // fd00:ec2::/32 (cloud metadata)
	if ((bytes[0] & 0xfe) === 0xfc) return 'local'; // fc00::/7
	if (bytes[0] === 0x01 && bytes.slice(1, 8).every((x) => x === 0)) return 'never'; // 100::/64
	if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return 'never'; // 2001:db8::/32 (documentation)

	return 'public';
}

/** public, local, local-name or never, by how the host is written. `hostname` is what `new URL(...).hostname` gives (the URL parser already reads 127.1, 0x7f.1, 2130706433 and full-width letters). */
function classifyHost(hostname) {
	const host = String(hostname).toLowerCase().replace(/\.$/, '');

	if (!host) return 'never';
	if (host.startsWith('[')) {
		const bytes = ipv6Bytes(host.slice(1, -1));

		return bytes ? classifyV6(bytes) : 'never';
	}
	if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return classifyV4(host);
	if (host === 'localhost' || host.endsWith('.localhost')) return 'local';
	if (host.endsWith('.local')) return 'local-name';

	return 'public';
}

/** The class of an address a name resolved to (no brackets). */
function classifyAddress(address) {
	return address.includes(':') ? classifyHost(`[${address.split('%')[0]}]`) : classifyHost(address);
}

/** Reads a JSON file again only when its mtime changes. A missing, half-written or odd file reads as `null`. */
function liveJson(file) {
	let stamp = null;
	let value = null;

	return () => {
		try {
			const mtime = fs.statSync(file).mtimeMs;

			if (mtime !== stamp) {
				value = JSON.parse(fs.readFileSync(file, 'utf8'));
				stamp = mtime;
			}

			return value;
		} catch {
			stamp = null;
			value = null;

			return null;
		}
	};
}

const validPorts = (list) => (Array.isArray(list) ? list.filter((p) => Number.isInteger(p) && p > 0 && p < 65536) : []);

/**
 * `dataDir`: where the store keeps local-access/state.json (the switch and its fixed ports) and the desktop writes desktop-ports.json. Without it the switch is off.
 * `tabs`: the controller's Map of tab id -> { view, hidden }. Never the active tab: a background chat's page is not the one in front.
 */
function createLocalAccess({ dataDir = null, tabs, resolveName = (host) => dns.lookup(host, { all: true }).then((all) => all.map((r) => r.address)) }) {
	const state = dataDir ? liveJson(path.join(dataDir, 'local-access', 'state.json')) : () => null;
	const desktop = dataDir ? liveJson(path.join(dataDir, 'local-access', 'desktop-ports.json')) : () => null;
	const per = new Map(); // tab id -> { grant: { url, until }, allowed: the URLs of the navigation that was asked for and its redirect hops, taint: a hop of this navigation was public }
	const of = (id) => per.get(id) ?? per.set(id, { allowed: new Set(), grant: null, taint: false }).get(id);
	const switchOn = () => state()?.switches?.browser_local === true;
	const ownPorts = () => new Set([...FIXED_PORTS, ...validPorts(state()?.ports), ...validPorts(Object.values(desktop() ?? {}))]);
	const portOf = (u) => Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
	const tabOfWebContents = (wcId) => [...tabs.entries()].find(([, t]) => t.view.webContents.id === wcId)?.[0] ?? null;
	const bare = (u) => u.href.split('#')[0];

	/** A local host's verdict for a person or the model opening it (or a page already on a local address): null to allow, else the refusal text. */
	async function localRefusal(url, u, cls, hidden) {
		if (hidden) return TEXT.job(url);
		if (!switchOn()) return TEXT.off(url);
		if (ownPorts().has(portOf(u))) return TEXT.own(url);
		if (cls === 'local-name') {
			try {
				const found = await resolveName(u.hostname);

				if (found.length === 0 || found.some((a) => classifyAddress(a) !== 'local')) return TEXT.rebind(url);
			} catch {
				return TEXT.rebind(url);
			}
		}

		return null;
	}

	/** Is this PUBLIC-looking name refused because it points at a local address? (the rebinding case, so the text can say how to write it) */
	async function pointsLocal(host) {
		try {
			return (await resolveName(host)).some((a) => classifyAddress(a) !== 'public');
		} catch {
			return false;
		}
	}

	/**
	 * May `url` be opened? `kind` is who asks: `model` or `person` (a top-level open or navigation), `page` (a link, a pop-up or a tab revived from a page), `job` (a scheduled job).
	 * With `tab` (the controller's tab id) a yes for a local address also lets THAT tab's next request for exactly that address through (`grant`).
	 * Answers { ok, text }: `text` is what the model reads when it is no.
	 */
	async function check(url, { kind = 'page', tab = null } = {}) {
		if (url === 'about:blank') return { ok: true, text: '' };
		let u;

		try {
			u = new URL(url);
		} catch {
			return { ok: false, text: TEXT.badUrl(url) };
		}
		if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, text: TEXT.badUrl(url) };
		const cls = classifyHost(u.hostname);

		if (cls === 'never') return { ok: false, text: TEXT.never(url) };
		if (cls === 'public') {
			if (await urlAllowed(url)) return { ok: true, text: '' };
			const host = u.hostname.replace(/^\[|\]$/g, '');

			return { ok: false, text: !/^[\d.:]+$/.test(host) && (await pointsLocal(host)) ? TEXT.rebind(url) : TEXT.public(url) };
		}
		const hidden = kind === 'job' || Boolean(tab !== null && tabs.get(tab)?.hidden);
		const refused = await localRefusal(url, u, cls, hidden);

		if (refused) return { ok: false, text: refused };
		if (kind === 'page' && !(tab !== null && isLocalUrl(committed(tab)))) return { ok: false, text: TEXT.page(url) };
		if (tab !== null) grant(tab, url);

		return { ok: true, text: '' };
	}

	/** The next main-frame request of `tab` for exactly `url` is the one the model or the person asked for. A public address needs no grant. */
	function grant(tab, url) {
		try {
			const u = new URL(url);

			if (classifyHost(u.hostname) === 'public') return;
			of(tab).grant = { until: Date.now() + GRANT_MS, url: bare(u) };
		} catch {
			// not an address: nothing to grant
		}
	}

	/**
	 * The URL a tab's page is showing now (committed), never what it is about to show, and '' for an error page: after a blocked navigation `getURL()` still answers the
	 * blocked address, but the frame's ORIGIN is `null`, and an origin that is not the address's own is not a page we can trust to be where it says.
	 */
	function committed(tab) {
		try {
			const wc = tabs.get(tab)?.view.webContents;
			const url = wc?.getURL() ?? '';
			const origin = wc?.mainFrame?.origin;

			if (origin === undefined) return url; // (a stand-in without frames: tests)

			return origin !== 'null' && new URL(url).origin === origin ? url : '';
		} catch {
			return '';
		}
	}

	/** Is `url` an http(s) address written as local? */
	function isLocalUrl(url) {
		try {
			const u = new URL(url);

			return (u.protocol === 'http:' || u.protocol === 'https:') && ['local', 'local-name'].includes(classifyHost(u.hostname));
		} catch {
			return false;
		}
	}

	/** The page the request belongs to (its TOP frame) and the frame that made it, by their own current addresses. A frame we cannot read is not local. */
	function whereFrom(details, tab) {
		try {
			const frame = details.frame;
			const requester = details.resourceType === 'subFrame' ? (frame?.parent ?? frame) : frame;

			const ok = (f) => (f?.origin === 'null' ? '' : (f?.url ?? ''));

			return { frameUrl: ok(requester), topUrl: frame?.top ? ok(frame.top) : committed(tab) };
		} catch {
			return { frameUrl: '', topUrl: committed(tab) };
		}
	}

	/** The `onBeforeRequest` verdict for one request of any page (subresources, redirects and a service worker's included): true to let it go. */
	async function request(details) {
		let u;

		try {
			u = new URL(details.url);
		} catch {
			return false;
		}
		const socket = u.protocol === 'ws:' || u.protocol === 'wss:';

		if (u.protocol !== 'http:' && u.protocol !== 'https:' && !socket) return urlAllowed(details.url); // as before: only about:blank passes; data:, file: and the rest do not
		const cls = classifyHost(u.hostname);
		const tab = tabOfWebContents(details.webContentsId);
		const top = details.resourceType === 'mainFrame';

		if (cls === 'public') {
			if (socket) return false; // a WebSocket to the public internet is refused here, as it always was
			const ok = await urlAllowed(details.url.replace(/^ws(s?):/, 'http$1:')); // (a WebSocket would be judged by its http twin: the line above is what refuses it)

			if (ok && top && tab !== null) of(tab).allowed.clear(); // a public page is loading: nothing of an earlier local navigation carries over
			return ok;
		}
		if (cls === 'never' || tab === null) return false; // (a request with no tab, a service worker's, never reaches local)
		if (await localRefusal(details.url, u, cls, Boolean(tabs.get(tab)?.hidden))) return false;
		const mine = of(tab);

		if (top && !socket) {
			const key = bare(u);

			if (mine.grant && mine.grant.url === key && mine.grant.until > Date.now()) {
				mine.grant = null;
				mine.allowed = new Set([key]); // this navigation: the address that was asked for, and below the redirects IT makes
				mine.taint = false;
				return true;
			}
			if (mine.allowed.has(key)) return true; // exactly a hop of the approved navigation (see `redirected`): never a navigation a page starts
			// a link or a redirect from a local page: only while no hop of this navigation was public (a site you click out to must not bounce you back to a local address)
			return !mine.taint && isLocalUrl(committed(tab));
		}
		// a subresource, a frame or a WebSocket: from the page that is THERE now (not one that is about to be), and only if the frame that makes it is local too
		const here = whereFrom(details, tab);

		return isLocalUrl(here.topUrl) && isLocalUrl(here.frameUrl);
	}

	/**
	 * `onBeforeRedirect` for a main-frame request: a hop of the navigation that was asked for may go on to the address it redirects to; a PUBLIC hop taints the navigation, so no
	 * later hop of it is local (the site you click out to cannot bounce you back to localhost:5000/admin).
	 */
	function redirected(details) {
		const tab = tabOfWebContents(details.webContentsId);

		if (tab === null || details.resourceType !== 'mainFrame') return;
		try {
			const from = new URL(details.url);
			const to = new URL(details.redirectURL);
			const mine = of(tab);

			if (classifyHost(from.hostname) === 'public') mine.taint = true;
			else if (mine.allowed.has(bare(from))) mine.allowed.add(bare(to));
		} catch {
			// an address that does not parse is not a hop we follow
		}
	}

	/** A navigation of this tab ended, however it ended (loaded, failed, aborted, a 204, a download): what it was allowed to chain is over. */
	function settled(tab) {
		const mine = of(tab);

		mine.allowed = new Set();
		mine.taint = false;
	}

	return { check, classifyHost, forget: (tab) => per.delete(tab), grant, redirected, request, settled };
}

/** The old boolean check, for a test that gives the controller its own `network.allow`: everything else about local addresses is then the test's business. */
function fromAllow(allow) {
	return {
		check: async (url) => ({ ok: Boolean(await allow(url)), text: TEXT.public(url) }),
		classifyHost,
		forget: () => {},
		grant: () => {},
		request: async (details) => Boolean(await allow(details.url)),
		redirected: () => {},
		settled: () => {}
	};
}

module.exports = { TEXT, classifyAddress, classifyHost, createLocalAccess, fromAllow };
