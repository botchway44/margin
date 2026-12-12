// C-314: what a Margin.app must say about itself so macOS attributes its notifications to Margin: the bundle id, an icon file named in
// Info.plist, and that icns inside Resources. Read-only: it never writes into the bundle (a signed app must stay sealed).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Problems with the app's identity, as sentences. An empty list means the id and icon are right. */
export function identityProblems(app, expectedId) {
	const plist = path.join(app, 'Contents/Info.plist');

	if (!fs.existsSync(plist)) return [`no Info.plist at ${plist}`];

	const read = spawnSync('plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' });
	let info;

	try { info = JSON.parse(read.stdout); } catch { return [`Info.plist cannot be read: ${read.stderr.trim()}`]; }
	const problems = [];

	if (info.CFBundleIdentifier !== expectedId) problems.push(`CFBundleIdentifier is ${info.CFBundleIdentifier}, expected ${expectedId}`);

	if (!info.CFBundleIconFile) problems.push('CFBundleIconFile is not set');
	else {
		const name = String(info.CFBundleIconFile);
		const file = path.join(app, 'Contents/Resources', name.endsWith('.icns') ? name : `${name}.icns`);

		if (!fs.existsSync(file)) problems.push(`the icon file ${path.basename(file)} named by CFBundleIconFile is not in Resources`);
	}

	return problems;
}
