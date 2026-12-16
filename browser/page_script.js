// One function expression, shared by both browsers (the headless one in a container and the in-app one in Electron).
// It runs INSIDE the page and is called as (<this file>)(action, arg). It returns a JSON string.
//
//   snapshot       tags the visible things you can click or type into with numbers and describes the page
//   rect <n>       scrolls element n into view and says where its middle is (the caller clicks there)
//   box <n>        where element n is now, with no scrolling (the app's agent pointer)
//   focus <n>      focuses element n and selects its text (the caller then types)
//   value <n>      the text now in element n (so a typed answer can be checked)
//   position       where the page is scrolled to: { y, page, view }
//   scroll <arg>   scrolls by arg.amount pixels (negative: up) or to arg.to ("top" or "bottom"), then says the position
//   find <text>    tags up to 20 visible elements whose words hold the text (the numbers continue after the snapshot's), scrolls the first into view
//   check <arg>    wait's question: { for: "load" | "text" | "ref", text, ref } -> true or false
//   visible        is the page on screen (document.visibilityState is "visible")? A hidden page gets no pointer
//   hovered <n>    is the pointer over element n now (:hover)? hover asks it after it moved, so it can say honestly that nothing happened
//   info <n>       what element n is: tag and input type (upload checks it is a file box)
//   probe          the page size in CSS pixels (Mark up asks this BEFORE it takes a picture)
//   context <arg>  Mark up: for each mark ({id, kind: point|box, x, y, w, h} in CSS pixels; origin viewport|page) the words under it,
//                  the page title and address, and the words the person had selected.
//                  `max` (default 600, at most 4000) is how many characters of words each mark may give back.
//   selection      Ask about a selection: ONLY the words the person selected (clipped to 4,000), never the page's own address or title (the
//                  desktop app takes those from the tab).
// A page with a password box works like any other page (owner decision, 2026-12-16: docs/SECURITY.md). The ONE rule that stays: the VALUE of a password field is never read.
// A password field is an input of type password, or one that says it is for a password (the "show password" eye flips the type to text); its value is never put in an
// answer: a selection inside it, a mark on it and its line in a snapshot say PASSWORD_PLACEHOLDER instead. Words of the page itself (text nodes) never hold a field's value.
function (action, arg) {
	var MAX_ELEMENTS = 80;
	var MAX_TEXT = 6000;
	var PASSWORD_PLACEHOLDER = '[password field, value not read]';
	var SECRET_WORDS = /passw(or)?d|passcode|passphrase|pwd|passwort|kennwort|mot ?de ?passe|motdepasse|contrase[nñ]a|senha|wachtwoord|пароль|hasło|haslo|パスワード|密码|密碼|şifre|lösenord|losenord|salasana|cvv2?|cvc2?|security[-_ ]?code|one[-_ ]?time[-_ ]?(code|pass)|api[-_ ]?key|apikey/i;
	var SECRET_COMPOUND = /(client|app|api|access|auth|refresh|bearer|session|private|shared|secret)[-_ ]?(secret|token|key)|(secret|token)[-_ ]?(key|answer)/i;
	var SECRET_OTP = /(^|[^a-z0-9])otp($|[^a-z0-9])/i;
	var TEXT_LIKE = { '': 1, text: 1, password: 1, email: 1, tel: 1, search: 1, url: 1, number: 1, hidden: 1 };
	var SECRET_BARE = /(^|[^a-z0-9])(secret|token)($|[^a-z0-9])/i;
	var SECRET_CARD = /(^|[^a-z])(card[-_ ]?num(ber)?|cc[-_ ]?num(ber)?|verification[-_ ]?code|social[-_ ]?security|ssn)($|[^a-z])/i;
	var SECRET_PASS = /(^|[^a-z0-9])pass($|[^a-z0-9])/i;
	var SECRET_PIN = /(^|[^a-z0-9])pin($|[^a-z0-9])/i;
	var CLICKABLE =
		'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=menuitem],[role=option],[onclick],[contenteditable=""],[contenteditable=true]';

	function visible(el) {
		var r = el.getBoundingClientRect();
		var s = getComputedStyle(el);
		return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
	}

	// The first `end` UTF-16 units of `text`, but never ending in half an emoji: a lone half is not valid JSON text and the model server refuses the whole request.
	function cut(text, end) {
		var last = end > 0 ? text.charCodeAt(end - 1) : 0;

		return text.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end);
	}

	function clip(text, n) {
		text = String(text || '').replace(/\s+/g, ' ').trim();
		return text.length > n ? cut(text, n - 1) + '…' : text;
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
			if (isSecretField(el)) out += el.value ? ' (filled)' : ' (empty)';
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

	// A "secret field" (docs/SECURITY.md), ONE rule for every route (the selection, a mark, a point mark, the agent's snapshot and its `value` action). It applies ONLY to
	// text-like inputs (text, password, email, tel, search, url, number, hidden, or no type) and textareas, never to a checkbox, radio, select, range, file, colour or button: their
	// state is not a secret ("Remember password", "Pin to top"). A text-like field is secret when it is of type password (the "show password" eye flips the type to text, so the
	// type alone is not enough), or its autocomplete says so (current-password, new-password, one-time-code, a card number, expiry or code), or its name, id, aria-label,
	// placeholder or label says so: words (password, passcode, passphrase, pwd, passwort, kennwort, mot de passe, contraseña, senha, wachtwoord, пароль, hasło, パスワード, 密码,
	// 密碼, şifre, lösenord, salasana, cvv, cvc, security code, one-time code, api key), compounds (clientSecret, access_token, secret key), and the whole words `otp`, `pass` and
	// `pin` (never inside another word: passenger, compass, spinner; `pass` and `pin` only in a name, id, aria-label or placeholder, not in free label text such as "Boarding pass
	// number"; `pin` is not read as secret when the field is a postal code), and the bare words `secret` and `token` only as a name or id. camelCase is read apart (userPass).
	// Only its VALUE is ever withheld (PASSWORD_PLACEHOLDER); the page, its words and its picture are the person's to ask about. Checked at the moment of reading, so a type or
	// name a script changes later still counts. A name in a language that is not listed is NOT recognised. This script runs in an ISOLATED world for the ask routes
	// (ask.js createAskScript), so the page cannot change the functions it uses.

	function spaced(text) {
		// camelCase apart: userPass -> "user Pass", passWord -> "pass Word" (then "pass" is a whole word and "password" is rejoined by the word list)
		return String(text || '').replace(/([a-z])([A-Z])/g, '$1 $2');
	}

	/** The secret rule on an element's own hints (name, id, aria-label, placeholder, label text, and with `loose` any data- attribute and title), without looking at its type. */
	function secretHints(el, labelText, loose) {
		var nameId = spaced([el.name, el.id].join(' '));
		var soft = spaced([el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('aria-placeholder')].join(' '));
		var extra = '';

		if (loose) {
			extra = String(el.getAttribute('title') || '');

			try {
				for (var i = 0; el.attributes && i < el.attributes.length && i < 40; i++) if (/^data-/.test(el.attributes[i].name)) extra += ' ' + el.attributes[i].value + ' ' + el.attributes[i].name.replace(/^data-/, '');
			} catch (e) {
				/* no attribute list */
			}
		}

		var all = [nameId, soft, spaced(labelText), spaced(extra)].join(' ');
		var collapsed = all.replace(/[\s_-]+/g, '');

		if (SECRET_WORDS.test(all) || SECRET_WORDS.test(collapsed) || SECRET_COMPOUND.test(all) || SECRET_COMPOUND.test(collapsed)) return true;
		if (SECRET_OTP.test(all) || SECRET_CARD.test(all)) return true;

		// the whole words secret, token and pin in ANY hint (a label "PIN", an aria-label "Token", a placeholder "Paste your token", "Answer to your secret question");
		// not "token count/limit/usage/budget", and not `pin` in a postal-code field ("PIN code" in India)
		var plain = all.replace(/token[-_ ]?(count|limit|usage|budget)s?/gi, ' ');

		if (SECRET_BARE.test(plain)) return true;

		if (SECRET_PIN.test(plain)) return !(/postal-code/.test(String(el.getAttribute('autocomplete') || '').toLowerCase()) || /zip|postal|post[-_ ]?code/i.test(all));

		// `pass` as a whole word only in a name, id, aria-label, placeholder or data- hint (not free label text), and not as "boarding pass", "bus pass", "pass number"
		var loud = [nameId, soft, spaced(extra)].join(' ').replace(/(boarding|bus|season|day|gate|free|press|guest|parking)[-_ ]?pass|pass[-_ ]?(number|no|id|type|through|code word)/gi, ' ');

		return SECRET_PASS.test(loud);
	}

	function isSecretField(el) {
		var tag = el.tagName;

		if (tag !== 'TEXTAREA' && tag !== 'INPUT') return false;

		var type = String(el.type || el.getAttribute('type') || '').toLowerCase();

		if (tag === 'INPUT' && !TEXT_LIKE[type]) return false;
		if (type === 'password') return true;

		var auto = String(el.getAttribute('autocomplete') || '').toLowerCase();

		if (/(^|\s)(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year)(\s|$)/.test(auto)) return true;

		var labelText = '';

		try {
			var labels = el.labels || [];

			for (var l = 0; l < labels.length && l < 5; l++) labelText += ' ' + String(labels[l].textContent || '');
		} catch (e) {
			/* no labels */
		}

		return secretHints(el, labelText, false);
	}

	/**
	 * Text a page makes look like a secret without a field: anything drawn as dots with -webkit-text-security, or a contenteditable box that ALSO says it is for a secret (an aria-label,
	 * placeholder, title, name, id or data- attribute on it or on its editing host that matches the secret rule). A plain editor (a mail composer, a notes page, a comment box) is
	 * ordinary text and is read. Its words are never read when it is secret.
	 */
	function fakeSecret(el) {
		if (!el || el.nodeType !== 1) return false;

		try {
			var ts = getComputedStyle(el).webkitTextSecurity;

			if (typeof ts === 'string' && ts !== '' && ts !== 'none') return true;

			if (el.isContentEditable !== true) return false;

			var host = (el.closest && el.closest('[contenteditable]:not([contenteditable=false])')) || el;

			return secretHints(host, '', true);
		} catch (e) {
			return false;
		}
	}

	/** The words of an element without any field's or fake secret's text in it (innerText would carry a contenteditable box's words). */
	function safeText(el) {
		var kids = typeof el.querySelectorAll === 'function' ? el.querySelectorAll('*') : [];
		var risky = fakeSecret(el);

		for (var i = 0; i < kids.length && i < 400 && !risky; i++) if (fakeSecret(kids[i]) || /^(TEXTAREA|INPUT|SELECT)$/.test(kids[i].tagName)) risky = true;

		if (!risky) return String(el.innerText || '');

		var out = '';
		var all = [el].concat(Array.prototype.slice.call(kids, 0, 400));

		for (var j = 0; j < all.length; j++) if (!fakeSecret(all[j]) && !/^(TEXTAREA|INPUT|SELECT)$/.test(all[j].tagName) && !(all[j].closest && all[j].closest('textarea,input,select'))) out += ' ' + ownText(all[j]);

		return out;
	}

	function isField(el) {
		return Boolean(el && el.tagName && /^(INPUT|TEXTAREA)$/.test(el.tagName));
	}

	/** The element that has the keyboard, looking into open shadow roots and same-origin frames (a field inside them is the focus, not its host). */
	function focused() {
		var doc = document;
		var el = doc.activeElement;

		for (var depth = 0; el && depth < 8; depth++) {
			if (el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
			else if (/^(IFRAME|FRAME)$/.test(el.tagName || '')) {
				try {
					var inner = el.contentDocument && el.contentDocument.activeElement;

					if (!inner) break;
					el = inner;
				} catch (e) {
					break; // another origin: its words are not ours to read
				}
			} else break;
		}

		return el;
	}

	/** What the person has selected, clipped: PASSWORD_PLACEHOLDER (when anything is selected) when the keyboard is in a password field, never the field's value. */
	function selectedWords(max) {
		var held = focused();
		var sel = String(window.getSelection ? window.getSelection().toString() : '');
		var anchor = null;

		try {
			var an = window.getSelection().anchorNode;

			anchor = an && (an.nodeType === 1 ? an : an.parentElement);
		} catch (e) {
			/* no selection object */
		}

		// a contenteditable box or text drawn as dots is a password box in disguise: its words are never read
		if (fakeSecret(held) || fakeSecret(anchor)) return sel.trim() ? PASSWORD_PLACEHOLDER : '';

		if (isField(held) && isSecretField(held)) {
			var inField = false;

			try {
				inField = held.selectionStart !== held.selectionEnd;
			} catch (e) {
				/* a type that has no selection */
			}

			return inField || sel.trim() ? PASSWORD_PLACEHOLDER : '';
		}

		return sel;
	}

	function ownText(el) {
		var out = '';
		var nodes = el.childNodes;

		for (var i = 0; i < nodes.length; i++) if (nodes[i].nodeType === 3) out += ' ' + nodes[i].nodeValue;

		return out.replace(/\s+/g, ' ').trim();
	}

	if (action === 'probe') {
		return JSON.stringify({
			width: window.innerWidth,
			height: window.innerHeight,
			pageWidth: document.documentElement.scrollWidth,
			pageHeight: document.documentElement.scrollHeight,
			scale: window.devicePixelRatio || 1,
			scrollX: Math.round(window.scrollX),
			scrollY: Math.round(window.scrollY)
		});
	}

	if (action === 'selection') {
		var chosen = selectedWords(4000);

		return JSON.stringify({ masked: chosen === PASSWORD_PLACEHOLDER, text: cut(chosen, 4000) });
	}

	if (action === 'context') {
		var MAX_WORDS = Math.max(1, Math.min(4000, Number(arg && arg.max) || 600));
		var wanted = arg && Array.isArray(arg.marks) ? arg.marks : [];
		var pageMode = arg && arg.origin === 'page';
		var results = [];

		// the nearest thing that has words of its own (not a big wrapper that happens to contain the whole page)
		function meaningful(el) {
			for (var up = 0; el && up < 4; up++, el = el.parentElement) {
				if (el === document.body || el === document.documentElement) return null;
				if (fakeSecret(el) || /^(TEXTAREA|INPUT|SELECT|OPTION)$/.test(el.tagName)) return null;
				var r = el.getBoundingClientRect();
				if (r.width * r.height > window.innerWidth * window.innerHeight * 0.6) return null;
				if (ownText(el) || (!el.children || el.children.length === 0) && String(el.innerText || '').trim()) return el;
			}

			return null;
		}

		// the smallest visible element whose box (in PAGE coordinates) holds the point, found by measuring and not by scrolling there
		function elementAtPagePoint(x, y) {
			var nodes = document.querySelectorAll('body *');
			var best = null;
			var bestArea = Infinity;

			for (var i = 0; i < nodes.length && i < 20000; i++) {
				var r = nodes[i].getBoundingClientRect();
				var left = r.left + window.scrollX;
				var top = r.top + window.scrollY;

				if (x < left || x > left + r.width || y < top || y > top + r.height || r.width * r.height >= bestArea || !visible(nodes[i])) continue;
				best = nodes[i];
				bestArea = r.width * r.height;
			}

			return best;
		}

		function words(box) {
			var found = [];
			var nodes = document.querySelectorAll('body *');
			var dy = pageMode ? window.scrollY : 0;
			var dx = pageMode ? window.scrollX : 0;

			for (var i = 0; i < nodes.length; i++) {
				if (/^(TEXTAREA|INPUT|SELECT|OPTION)$/.test(nodes[i].tagName) || fakeSecret(nodes[i]) || (nodes[i].closest && nodes[i].closest('textarea,input,select'))) continue; // never a field's text, never a fake secret's

				var text = ownText(nodes[i]);

				if (!text || !visible(nodes[i])) continue;
				var r = nodes[i].getBoundingClientRect();
				var top = r.top + dy;
				var left = r.left + dx;

				if (left < box.x + box.w && left + r.width > box.x && top < box.y + box.h && top + r.height > box.y) found.push({ top: top, left: left, text: text });
			}
			found.sort(function (a, b) { return a.top - b.top || a.left - b.left; });

			return found.map(function (f) { return f.text; }).join(' ');
		}

		try {
			for (var k = 0; k < wanted.length && k < 40; k++) {
				var m = wanted[k];
				var entry = { id: String(m.id), tag: '', href: '', text: '' };

				if (m.kind === 'box') {
					entry.text = clip(words({ x: Number(m.x) || 0, y: Number(m.y) || 0, w: Number(m.w) || 0, h: Number(m.h) || 0 }), MAX_WORDS);
				} else {
					var px = Number(m.x) || 0;
					var py = Number(m.y) || 0;

					var hit = pageMode ? elementAtPagePoint(px, py) : document.elementFromPoint(px, py);
					var secret = isField(hit) && isSecretField(hit);
					var found1 = secret ? null : meaningful(hit);

					if (secret) {
						entry.tag = hit.tagName.toLowerCase();
						entry.text = PASSWORD_PLACEHOLDER;
					} else if (found1) {
						var link = found1.closest('a[href]');

						entry.tag = found1.tagName.toLowerCase();
						entry.href = link ? clip(link.href, 200) : '';
						entry.text = clip(safeText(found1), MAX_WORDS);
					}
				}
				results.push(entry);
			}
		} finally {
			// nothing to put back: the page is never scrolled (a page could watch the scroll and learn where the person pointed)
		}

		return JSON.stringify({
			title: clip(document.title, 200),
			url: location.href,
			selection: clip(selectedWords(MAX_WORDS), MAX_WORDS),
			marks: results
		});
	}

	function position() {
		return { y: Math.round(window.scrollY), page: document.documentElement.scrollHeight, view: window.innerHeight };
	}

	if (action === 'position') return JSON.stringify(position());

	if (action === 'visible') return JSON.stringify(document.visibilityState === 'visible');

	if (action === 'scroll') {
		var to = arg && arg.to;
		var by = Math.max(-20000, Math.min(20000, Number(arg && arg.amount) || 0));

		if (to === 'top') window.scrollTo(0, 0);
		else if (to === 'bottom') window.scrollTo(0, document.documentElement.scrollHeight);
		else window.scrollBy(0, by);

		return JSON.stringify(position());
	}

	if (action === 'check') {
		var what = (arg && arg.for) || 'load';

		if (what === 'load') return JSON.stringify(document.readyState === 'complete');
		if (what === 'text') return JSON.stringify(String(document.body ? document.body.innerText : '').toLowerCase().indexOf(String(arg.text || '').toLowerCase()) !== -1 && String(arg.text || '') !== '');

		var waited = byRef(arg && arg.ref);

		return JSON.stringify(Boolean(waited && visible(waited)));
	}

	if (action === 'find') {
		var needle = String(arg || '').toLowerCase().slice(0, 200);

		if (!needle.trim()) return JSON.stringify({ count: 0, items: [] });

		var top = 0;

		document.querySelectorAll('[data-agent-ref]').forEach(function (e) {
			top = Math.max(top, Number(e.getAttribute('data-agent-ref')) || 0);
		});

		var hits = [];
		var seen = [];
		var pool = document.querySelectorAll('body *');

		for (var f = 0; f < pool.length && f < 20000 && hits.length < 20; f++) {
			var cand = pool[f];

			if (!visible(cand)) continue;
			var said = ownText(cand).toLowerCase();

			if (said.indexOf(needle) === -1 && !(cand.matches(CLICKABLE) && label(cand).toLowerCase().indexOf(needle) !== -1)) continue;
			var target = cand.closest(CLICKABLE) || cand;

			if (seen.indexOf(target) !== -1) continue;
			seen.push(target);
			hits.push(target);
		}

		var lines = hits.map(function (h) {
			var have = h.getAttribute('data-agent-ref');

			if (!have) {
				top += 1;
				have = String(top);
				h.setAttribute('data-agent-ref', have);
			}

			return describe(h, have);
		});

		if (hits.length) hits[0].scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });

		return JSON.stringify({ count: hits.length, items: lines, scroll: position() });
	}

	var el = byRef(arg);

	if (!el) return JSON.stringify(null);

	if (action === 'hovered') return JSON.stringify(el.matches(':hover'));
	if (action === 'info') return JSON.stringify({ tag: el.tagName.toLowerCase(), type: el.type || '', disabled: Boolean(el.disabled), multiple: Boolean(el.multiple) });

	if (action === 'rect') {
		el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
		var r = el.getBoundingClientRect();

		return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, tag: el.tagName.toLowerCase(), type: el.type || '' });
	}
	if (action === 'box') { // where the element is NOW, with no scrolling (the agent's pointer, after a focus)
		var b = el.getBoundingClientRect();

		return JSON.stringify({ x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height });
	}
	if (action === 'focus') {
		el.focus();
		if (typeof el.select === 'function') el.select();
		else if (el.isContentEditable) window.getSelection().selectAllChildren(el);

		return JSON.stringify(true);
	}
	if (action === 'value') return JSON.stringify(isField(el) && isSecretField(el) ? PASSWORD_PLACEHOLDER : el.value !== undefined ? el.value : el.innerText);

	return JSON.stringify(null);
}
