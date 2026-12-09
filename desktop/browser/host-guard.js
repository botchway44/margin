'use strict';
// The site a person approved for a signed-in browser call, checked by the browser itself at the moment the call runs. The card in the chat names
// one site, but a page can redirect, or change its own address a moment later: a call approved for one site must never act on or read another.
// No Electron in here, so it is tested with plain objects (test/host-guard.test.js). `expect` is the host the chat sent ('' for "a page with no
// site", which only about:blank is), or undefined for a call that carries none (a scheduled job: its approval was signed over its whole access).

/**
 * The site of an address: its host without a leading "www." (lower case), '' for about:blank, the page's own site for a blob: address, and null
 * for everything with no site of its own (data:, file:, javascript:, other about: pages, text that is no address). null never matches any approved site.
 */
function siteOf(url) {
	try {
		let u = new URL(String(url));

		if (u.protocol === 'about:') return u.href === 'about:blank' ? '' : null;
		if (u.protocol === 'blob:') u = new URL(u.pathname); // blob:https://site/uuid belongs to the page that made it
		if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;

		return u.hostname.replace(/^www\./i, '').toLowerCase();
	} catch {
		return null;
	}
}

const wanted = (expect) => String(expect).replace(/^www\./i, '').toLowerCase();

/** Is the page now on a site other than the approved one? Always false when the call carries no approved site. */
function movedAway(url, expect) {
	return typeof expect === 'string' && siteOf(url) !== wanted(expect);
}

/** What the model is told when it is: nothing was done or read, and how to get the new page asked about. */
function movedText(url, expect) {
	const now = siteOf(url);

	return `This tab is on ${now || 'another page'} now, not ${expect || 'the site the person approved'}. Nothing was done or read. To use the new page, call browser_open with where="app" for it, so the person is asked about it.`;
}

/** After an open: the page that loaded is on another site than the approved one (a redirect). The tab is closed and the text says why. */
function redirectedText(url, expect) {
	const now = siteOf(url);

	return `${expect} sent the browser to ${now || 'another page'}, which the person did not approve. The tab was closed and nothing was read. To use it, call browser_open with where="app" for ${now || 'that page'}, so the person is asked.`;
}

/** After an open: the reply to give. A redirect to another site closes the tab (`closeTab(id)`) and hands back nothing of the page. */
function guardOpen(opened, expect, closeTab) {
	if (!movedAway(opened.url, expect)) return { ok: true, ...opened };
	closeTab(opened.tab);

	return { ok: false, error: redirectedText(opened.url, expect) };
}

/**
 * After a read (snapshot, screenshot, eval): `value` counts only if the page is STILL on the approved site once it has settled, because a page can
 * start leaving a moment after it was read. `settle()` waits for a navigation that has begun.
 */
async function guardRead(wc, expect, settle, value) {
	if (typeof expect !== 'string') return value;
	await settle();

	return movedAway(wc.getURL(), expect) ? { ok: false, error: movedText(wc.getURL(), expect) } : value;
}

/** After a click, a key or a typed text: if the page went to another site, say so without handing back that page's address or title. */
function guardAct(here, expect) {
	if (!movedAway(here.url, expect)) return { ok: true, ...here };

	return { ok: false, error: 'That was done, but the page then went to another site. Nothing of it is shown: to use it, call browser_open with where="app" for it so the person is asked.' };
}

/** Right before every input event: refuse if the tab is on another site now, or is in the middle of loading a page (where it is going is not known yet). */
function guardInput(wc, expect) {
	if (typeof expect !== 'string') return;
	if (movedAway(wc.getURL(), expect)) throw new Error(movedText(wc.getURL(), expect));
	if (wc.isLoading()) throw new Error('The page is still loading, so nothing was done: where it ends up is not known yet. Take a new snapshot and try again.');
}

module.exports = { guardAct, guardInput, guardOpen, guardRead, movedAway, movedText, redirectedText, siteOf };
