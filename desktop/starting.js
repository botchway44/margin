// The starting page: ?view=blocked shows the "macOS blocked a helper" view, ?view=failed the failure view (the app writes its words), instead of the status line. The app writes the status text itself.
'use strict';

const view = new URLSearchParams(location.search).get('view');
const other = view === 'blocked' || view === 'failed' ? view : null;

if (other) {
	const status = document.querySelector('[data-testid="starting"]');
	const shown = document.getElementById(other);

	if (status instanceof HTMLElement) status.hidden = true;
	if (shown) shown.hidden = false;
}
