// The starting page: ?view=blocked shows the "macOS blocked a helper" view instead of the status line. The app writes the status text itself.
'use strict';

if (new URLSearchParams(location.search).get('view') === 'blocked') {
	const status = document.querySelector('[data-testid="starting"]');
	const blocked = document.getElementById('blocked');

	if (status instanceof HTMLElement) status.hidden = true;
	if (blocked) blocked.hidden = false;
}
