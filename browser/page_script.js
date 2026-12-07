// One function expression, shared by both browsers (the headless one in a container and the in-app one in Electron).
// It runs INSIDE the page and is called as (<this file>)(action, arg). It returns a JSON string.
//
//   snapshot       tags the visible things you can click or type into with numbers and describes the page
//   rect <n>       scrolls element n into view and says where its middle is (the caller clicks there)
//   focus <n>      focuses element n and selects its text (the caller then types)
//   value <n>      the text now in element n (so a typed answer can be checked)
function (action, arg) {
	var MAX_ELEMENTS = 80;
	var MAX_TEXT = 6000;
	var CLICKABLE =
		'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=menuitem],[role=option],[onclick],[contenteditable=""],[contenteditable=true]';

	function visible(el) {
		var r = el.getBoundingClientRect();
		var s = getComputedStyle(el);
		return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
	}

	function clip(text, n) {
		text = String(text || '').replace(/\s+/g, ' ').trim();
		return text.length > n ? text.slice(0, n - 1) + '…' : text;
	}

	function label(el) {
		var tag = el.tagName.toLowerCase();
		var text = el.getAttribute('aria-label') || '';

		if (!text && el.id) {
			var l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');

			if (l) text = l.innerText;
		}
		if (!text) {
			var wrap = el.closest('label');

			if (wrap) text = wrap.innerText;
		}
		if (!text && (tag === 'input' || tag === 'textarea' || tag === 'select')) text = el.placeholder || el.name || el.title || '';
		if (!text && tag === 'input' && /button|submit|reset/.test(el.type)) text = el.value;
		if (!text) text = el.innerText || el.title || el.alt || '';
		if (!text) {
			var img = el.querySelector('img[alt]');

			if (img) text = img.alt;
		}

		return clip(text, 80);
	}

	function describe(el, n) {
		var tag = el.tagName.toLowerCase();
		var kind = tag;

		if (tag === 'a') kind = 'link';
		else if (tag === 'input') kind = 'input:' + (el.type || 'text');
		else if (el.getAttribute('role')) kind = el.getAttribute('role');

		var out = '[' + n + '] ' + kind + ' "' + label(el) + '"';

		if (tag === 'a' && el.href) out += ' -> ' + clip(el.href, 120);
		if (tag === 'input' || tag === 'textarea' || tag === 'select') {
			if (el.type === 'password') out += el.value ? ' (filled)' : ' (empty)';
			else if (el.type === 'checkbox' || el.type === 'radio') out += el.checked ? ' (checked)' : ' (unchecked)';
			else if (el.value) out += ' value="' + clip(el.value, 60) + '"';
		}
		if ((tag === 'input' || tag === 'textarea' || tag === 'select') && el.name) out += ' name=' + el.name;
		if (tag === 'select') out += ' options=[' + Array.prototype.map.call(el.options, function (o) { return clip(o.text, 30); }).slice(0, 12).join(' | ') + ']';
		if (el.disabled) out += ' (disabled)';

		return out;
	}

	function byRef(n) {
		return document.querySelector('[data-agent-ref="' + String(n).replace(/[^0-9]/g, '') + '"]');
	}

	if (action === 'snapshot') {
		document.querySelectorAll('[data-agent-ref]').forEach(function (e) {
			e.removeAttribute('data-agent-ref');
		});
		var items = [];
		var all = document.querySelectorAll(CLICKABLE);

		for (var i = 0; i < all.length && items.length < MAX_ELEMENTS; i++) {
			if (!visible(all[i])) continue;
			var n = items.length + 1;

			all[i].setAttribute('data-agent-ref', String(n));
			items.push(describe(all[i], n));
		}

		return JSON.stringify({
			title: document.title,
			url: location.href,
			text: clip(document.body ? document.body.innerText : '', MAX_TEXT),
			items: items,
			moreElements: all.length > MAX_ELEMENTS,
			scroll: { y: Math.round(window.scrollY), page: document.documentElement.scrollHeight, view: window.innerHeight }
		});
	}

	var el = byRef(arg);

	if (!el) return JSON.stringify(null);

	if (action === 'rect') {
		el.scrollIntoView({ block: 'center', inline: 'center' });
		var r = el.getBoundingClientRect();

		return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName.toLowerCase(), type: el.type || '' });
	}
	if (action === 'focus') {
		el.focus();
		if (typeof el.select === 'function') el.select();
		else if (el.isContentEditable) window.getSelection().selectAllChildren(el);

		return JSON.stringify(true);
	}
	if (action === 'value') return JSON.stringify(el.value !== undefined ? el.value : el.innerText);

	return JSON.stringify(null);
}
