// Placeholder view code for the first-run page: shows the machine's answer as text until the screens exist (steps 4 and 5).
'use strict';

async function refresh() {
	const bridge = window.desktop && window.desktop.firstrun;

	if (!bridge) return;
	document.getElementById('state').textContent = JSON.stringify(await bridge.state());
}

refresh();
setInterval(refresh, 1000);
