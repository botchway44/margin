'use strict';
// margin:// links: what a notification carries so that clicking it lands on the item itself, whether Margin is open,
// minimised, hidden or not running at all (the OS launches the app with the link).
//   margin://open?update=<id>&job=<id>&run=<key>&task=<id>   ->   the page route  #/open/<update>/<job>/<run>/<task>  ("-" for none; the page decides:
//   a run's chat, a task's page, a job's page: ui/apps/chat/src/routes/open). Path segments, not a query: the hash router reloads the whole page on a query.
// Only these keys and only plain characters get through: a link is text from outside the app, never a command.
const KEYS = ['update', 'job', 'run', 'task'];
const SAFE = /^[A-Za-z0-9._:-]{1,120}$/;
const SCHEME = 'margin';

/** The link for an update-like item ({ id, job, run, task, chat }); values that are not plain are left out. */
function buildLink(fields = {}) {
	const query = new URLSearchParams();
	const names = { update: fields.update ?? fields.id, job: fields.job, run: fields.run, task: fields.task };

	for (const key of KEYS) if (typeof names[key] === 'string' && SAFE.test(names[key])) query.set(key, names[key]);

	return `${SCHEME}://open${query.size ? `?${query}` : ''}`;
}

/** The page's hash route for a margin:// link ("#/open?job=j-1"), or null when it is not one of ours. */
function parseLink(text) {
	let url;

	try {
		url = new URL(String(text));
	} catch {
		return null;
	}

	if (url.protocol !== `${SCHEME}:` || url.hostname !== 'open') return null;

	const part = (key) => {
		const value = url.searchParams.get(key);

		return value && SAFE.test(value) ? value : '-';
	};
	const [update, job, run, task] = KEYS.map(part);

	return job === '-' && task === '-' ? '#/home' : `#/open/${update}/${job}/${run}/${task}`;
}

/** The first margin:// link among command-line arguments (macOS: only on Windows and Linux, and in dev runs; a packaged Mac uses open-url). */
function linkFromArgv(argv = []) {
	return argv.find((a) => typeof a === 'string' && a.startsWith(`${SCHEME}://`) && parseLink(a)) ?? null;
}

module.exports = { buildLink, parseLink, linkFromArgv, SCHEME };
