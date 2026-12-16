// The ONE way a desktop spec opens things in the side panel (docs/plans/panel-tabs.md): the panel is one tab strip, so a view (Files, Tasks, Context, Logs, Runs) is chosen from the
// views button and the browser is a tab made by the + (or the one already open). Every helper opens the panel first when it is closed, and works at every width (under 1024 px the tabs
// are one button with a list). The strip reports its tabs by name in `data-tabs` and the active one in `data-active`, so a spec asserts STATE at any width.
export async function ensurePanel(page) {
	if (await page.getByTestId('side-panel').count()) return;

	await page.getByTestId('side-panel-toggle').click();
	await page.getByTestId('side-panel').waitFor({ timeout: 10000 });
}

/** the active tab's name ('' for the empty state) */
export async function activeTab(page) {
	return (await page.getByTestId('side-strip').getAttribute('data-active')) ?? '';
}

/** the names of the open tabs, in order */
export async function openTabs(page) {
	return ((await page.getByTestId('side-strip').getAttribute('data-tabs')) ?? '').split(' ').filter(Boolean);
}

/** Opens (or selects) a view as a tab: 'files' | 'tasks' | 'context' | 'logs' | 'runs'. */
export async function openView(page, view) {
	await ensurePanel(page);
	await page.getByTestId('panel-views').click();
	await page.getByTestId(`panel-view-${view}`).click();
}

/** The Files view with the "All files" switch on: the whole sandbox folder, which is where these specs put their files (a chat's own Files view lists only that chat's own folder). */
export async function openAllFiles(page) {
	await openView(page, 'files');
	await showAllFiles(page);
}

/** Turns "All files" on in the Files view that is on screen (it is off by default). */
export async function showAllFiles(page) {
	const toggle = page.getByTestId('files-all-toggle');

	await toggle.waitFor({ timeout: 10000 });

	if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
}

/** The Files view's Recent list (newest first, with the project group), which is where a spec looks for "what this chat made, flat"; the Folders view is the default. */
export async function showRecentFiles(page) {
	const recent = page.getByTestId('files-view-recent');

	await recent.waitFor({ timeout: 10000 });

	if ((await recent.getAttribute('aria-pressed')) !== 'true') await recent.click();
}

/** A new blank browser tab from the + (the panel opens first when it is closed): it is the tab on show. */
export async function newBrowserTab(page) {
	await ensurePanel(page);
	await page.getByTestId('panel-new').click();
	await page.getByTestId('panel-new-browser').click();
}

/** Shows a browser tab: the one already open (the last), else a new blank one from the +. */
export async function showBrowser(page) {
	await ensurePanel(page);

	if (!(await openTabs(page)).includes('browser')) {
		await page.getByTestId('panel-new').click();
		await page.getByTestId('panel-new-browser').click();

		return;
	}

	if ((await activeTab(page)) === 'browser') return;

	if (await page.getByTestId('side-tabs').count()) await page.locator('[data-testid=side-tab-browser]').last().click();
	else {
		await page.getByTestId('side-tabs-button').click();
		await page.locator('[data-tab^="b"]').last().click();
	}
}

/** The hidden browser (the one scheduled jobs use), shown as pictures: a row of the browser's three-dots menu. */
export async function hiddenBrowser(page) {
	await showBrowser(page);
	await page.getByTestId('live-more').click();
	await page.getByTestId('live-more-hidden').click();
}
