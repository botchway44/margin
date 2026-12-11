// The first-run page's view code. Focus order: Back, then the title (focused when a screen opens), then the rows, then the buttons, so Tab from the
// title goes straight to the choices and Shift+Tab reaches Back.
//  It draws what the machine says (through copy.js) and sends the person's clicks to the bridge. No decisions here:
// which screen, which buttons and what they say all come from firstrun/machine.js and firstrun/copy.js.
'use strict';

// the actions the bridge has its own call for; every other click only changes the screen and goes through `go`
const DIRECT = ['start', 'pause', 'resume', 'cancel', 'skip', 'pickFile', 'checkAgain'];
const el = (id) => document.getElementById(id);
const bridge = () => window.desktop && window.desktop.firstrun;
let shown = '';
let screenName = '';
let busy = false;

function make(tag, className, text) {
	const node = document.createElement(tag);

	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;

	return node;
}

async function act(name, arg) {
	const b = bridge();

	if (!b || busy) return;
	busy = true;
	el('error').hidden = true;
	try {
		const answer = DIRECT.includes(name) ? await b[name](arg) : await b.go(name, arg);

		if (answer && answer.ok === false) {
			el('error').textContent = 'That did not work. Please try again.';
			el('error').hidden = false;
		}
	} finally {
		busy = false;
	}
	await refresh();
}

function control(item, kind) {
	const node = make('button', kind, '');

	node.type = 'button';
	node.setAttribute('data-testid', `${kind === 'row' ? 'row' : 'btn'}-${item.arg || item.act}`);
	if (kind === 'row') {
		node.append(make('span', 'row-label', item.label), make('span', 'row-line', item.line));
	} else {
		node.textContent = item.label;
		if (item.primary) node.classList.add('primary');
	}
	// aria-disabled, not disabled: the reason stays readable and the control stays in the tab order
	if (item.disabled) node.setAttribute('aria-disabled', 'true');
	node.addEventListener('click', () => { if (!item.disabled) void act(item.act, item.arg); });

	return node;
}

function render(state) {
	const v = window.FirstRunCopy.view(state);
	const key = JSON.stringify([state.screen, v]);

	if (key === shown) return;
	const focused = document.activeElement && document.activeElement.getAttribute('data-testid');
	const changed = screenName !== state.screen;

	shown = key;
	screenName = state.screen;
	document.body.setAttribute('data-screen', state.screen);
	el('title').textContent = v.title;
	el('card').hidden = !v.card;
	el('card').replaceChildren(...(v.card ? [make('div', 'card-label', v.card.label), make('div', 'card-line', v.card.line)] : []));
	el('lines').replaceChildren(...v.lines.map((l) => make('p', `line ${l.tone}`, l.text)));
	el('rows').hidden = v.rows.length === 0; // an empty list is not read out
	el('rows').replaceChildren(...v.rows.map((r) => { const li = make('li'); li.append(control(r, 'row')); return li; }));
	el('back').replaceChildren(...v.buttons.filter((b) => b.act === 'back').map((b) => control(b, 'quiet')));
	el('buttons').replaceChildren(...v.buttons.filter((b) => b.act !== 'back').map((b) => control(b, 'btn')));
	if (changed) {
		window.scrollTo(0, 0);
		el('title').focus({ preventScroll: true });
	} else if (focused) {
		const same = document.querySelector(`[data-testid="${focused}"]`);

		if (same instanceof HTMLElement) same.focus({ preventScroll: true });
	}
}

async function refresh() {
	const b = bridge();

	if (!b || window.firstrunFreeze) return;
	const state = await b.state();

	if (state) render(state);
}

window.firstrunRender = render; // (and window.firstrunFreeze = true stops the refresh) lets a test draw a screen the machine cannot reach on this Mac (for example "move to Applications")
void refresh();
setInterval(() => void refresh(), 1000);
