'use strict';
// The ports this app itself listens on, written to <data>/local-access/desktop-ports.json ({ proxy, oauth }) so the browsers' proxy, the shell's sandbox and the
// browser address rules can refuse them on every local address whatever the "This is my own Mac" switches say (board C-422 D3, D8).
// The browser's egress proxy listener is a pivot (a shell with local ports off could ask it for localhost:3000), and the Google sign-in listener answers
// to anything on loopback while a sign-in waits. One process (the main one) owns this file, so a map in memory is the whole truth.
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'desktop-ports.json';
let folder = null;
const ports = new Map();

/** Where the file goes: <data>/local-access. Before this is called, `set` and `clear` do nothing. */
function configure(dataDir) {
	folder = dataDir ? path.join(dataDir, 'local-access') : null;
	ports.clear();
	write();
}

function write() {
	if (!folder) return;
	try {
		fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
		const tmp = path.join(folder, `.${FILE}.${process.pid}.tmp`);

		fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(ports)), { mode: 0o600 });
		fs.renameSync(tmp, path.join(folder, FILE));
	} catch {
		// a file that cannot be written is read as "no ports": the fixed ones (8123, 8124, the trace viewer) stay refused by the store's own list
	}
}

function set(name, port) {
	if (Number.isInteger(port) && port > 0 && port < 65536) ports.set(name, port);
	else ports.delete(name);
	write();
}

function clear(name) {
	ports.delete(name);
	write();
}

module.exports = { FILE, clear, configure, set };
