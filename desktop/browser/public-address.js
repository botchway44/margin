'use strict';
// What pages of the in-app browser may reach: only http(s), and every address the name resolves to must be a public internet address.
// localhost, the LAN, cloud metadata and file: are refused (the same limits as the sandbox's proxy). Used by controller.js.
const dns = require('node:dns').promises;
const net = require('node:net');

/** The 16 bytes of an IPv6 address, or null. Handles "::" and a trailing dotted IPv4 part. */
function ipv6Bytes(address) {
	let text = address.toLowerCase().split('%')[0];
	const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);

	if (dotted) {
		const o = dotted[1].split('.').map(Number);

		text = text.slice(0, -dotted[1].length) + ((o[0] << 8) | o[1]).toString(16) + ':' + ((o[2] << 8) | o[3]).toString(16);
	}
	const [head, tail, extra] = text.split('::');

	if (extra !== undefined) return null;
	const left = head ? head.split(':') : [];
	const right = tail ? tail.split(':') : [];
	const missing = 8 - left.length - right.length;

	if ((tail === undefined && left.length !== 8) || missing < (tail === undefined ? 0 : 1)) return null;
	const groups = tail === undefined ? left : [...left, ...Array(missing).fill('0'), ...right];
	const bytes = [];

	for (const g of groups) {
		const v = parseInt(g, 16);

		if (!/^[0-9a-f]{1,4}$/.test(g) || Number.isNaN(v)) return null;
		bytes.push(v >> 8, v & 255);
	}

	return bytes.length === 16 ? bytes : null;
}

/** Is this address NOT on the public internet? An address that cannot be read counts as private. */
function isPrivateAddress(address) {
	if (!net.isIP(address)) return true; // not an address at all: refuse
	if (net.isIPv6(address)) {
		const b = ipv6Bytes(address);

		if (!b) return true;
		const zeros = (n) => b.slice(0, n).every((x) => x === 0);
		// IPv4 hidden in IPv6: mapped ::ffff:a.b.c.d, compatible ::a.b.c.d, NAT64 64:ff9b::a.b.c.d, 6to4 2002:aabb:ccdd::
		if (zeros(10) && b[10] === 255 && b[11] === 255) return isPrivateAddress(b.slice(12).join('.'));
		if (zeros(12)) return b.slice(12).join('.') === '0.0.0.1' || isPrivateAddress(b.slice(12).join('.'));
		if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0)) return isPrivateAddress(b.slice(12).join('.'));
		if (b[0] === 0x20 && b[1] === 0x02) return isPrivateAddress(b.slice(2, 6).join('.'));
		if (b[0] === 0xff) return true; // multicast
		if (b[0] === 0xfe && (b[1] & 0xc0) >= 0x80) return true; // link-local fe80::/10 and site-local fec0::/10
		if ((b[0] & 0xfe) === 0xfc) return true; // unique local fc00::/7

		return false;
	}
	const [a, b] = address.split('.').map(Number);

	return (
		a === 0 || a === 10 || a === 127 ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && (b === 168 || b === 0)) ||
		(a === 198 && (b === 18 || b === 19)) ||
		a >= 224
	);
}

const hostCache = new Map(); // host -> { ok, until }

/** Is this host a public internet address (every address it resolves to)? */
async function hostAllowed(host) {
	if (!host) return false;
	const cached = hostCache.get(host);

	if (cached && cached.until > Date.now()) return cached.ok;
	let ok;

	try {
		if (net.isIP(host)) ok = !isPrivateAddress(host);
		else if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) ok = false;
		else {
			const all = await dns.lookup(host, { all: true });

			ok = all.length > 0 && all.every((r) => !isPrivateAddress(r.address));
		}
	} catch {
		ok = false;
	}
	hostCache.set(host, { ok, until: Date.now() + 60_000 });

	return ok;
}

async function urlAllowed(raw) {
	let u;

	try {
		u = new URL(raw);
	} catch {
		return false;
	}
	if (raw === 'about:blank') return true;
	if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;

	return hostAllowed(u.hostname.replace(/^\[|\]$/g, ''));
}

module.exports = { hostAllowed, ipv6Bytes, isPrivateAddress, urlAllowed };
