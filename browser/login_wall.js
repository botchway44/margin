// Is this page a login wall? One function expression, run INSIDE the page by the headless browser (browser/wall_probe.py) after open, go and snapshot.
// Called as (<this file>)({ status, requested }): `status` is the HTTP status of the page's main response (or null), `requested` the address that was asked for.
// It answers ONE fixed word and never a word of the page: "status", "redirect", "captcha", "password", or "" (not a wall). The first rule that matches wins.
// It never reads the value of a field: only the type of an input and whether it can be seen. A page can fake a login look; the cost is a hint with no page words in it.
function (arg) {
	var SIGN_IN_SEGMENTS = /^(login|log-in|signin|sign-in|sign_in|signon|auth|authenticate|sso|oauth|session|sessions)$/i;
	var SIGN_IN_HOSTS = ['accounts.google.com', 'login.microsoftonline.com', 'login.live.com', 'appleid.apple.com'];
	var SIGN_IN_HOST_ENDS = ['.okta.com', '.auth0.com'];
	var CAPTCHA_TITLE = /^\s*(just a moment|attention required|verify you are human|access denied)/i;
	var CAPTCHA_FRAMES = ['challenges.cloudflare.com', 'hcaptcha.com', 'google.com/recaptcha'];
	var CAPTCHA_MAX_TEXT = 800;
	var PASSWORD_MAX_TEXT = 1500;
	var CHROME = 'header, nav, [role=banner], [role=navigation], dialog:not([open])';

	function bare(url) {
		try { var u = new URL(url); u.hash = ''; return u.href; } catch (e) { return ''; }
	}

	function signInPlace() {
		var requested = bare(arg && arg.requested);
		if (requested === '' || requested === bare(location.href)) return false;
		var host = location.hostname.toLowerCase();
		if (SIGN_IN_HOSTS.indexOf(host) >= 0) return true;
		for (var i = 0; i < SIGN_IN_HOST_ENDS.length; i++) if (host.endsWith(SIGN_IN_HOST_ENDS[i])) return true;
		var parts = location.pathname.split('/');
		for (var j = 0; j < parts.length; j++) if (parts[j] !== '' && SIGN_IN_SEGMENTS.test(parts[j])) return true;
		return false;
	}

	// the words of the page's main part: header, nav, footer, aside and forms (and code) taken away
	function mainTextLength() {
		var root = document.querySelector('main') || document.body;
		if (!root) return 0;
		var copy = root.cloneNode(true);
		var drop = copy.querySelectorAll('header, nav, footer, aside, form, script, style, noscript, template');
		for (var i = 0; i < drop.length; i++) if (drop[i].parentNode) drop[i].parentNode.removeChild(drop[i]);
		return (copy.textContent || '').replace(/\s+/g, ' ').trim().length;
	}

	function robotCheck(textLength) {
		if (textLength >= CAPTCHA_MAX_TEXT) return false;
		if (CAPTCHA_TITLE.test(document.title || '')) return true;
		var frames = document.querySelectorAll('iframe[src]');
		for (var i = 0; i < frames.length; i++) {
			var src = (frames[i].getAttribute('src') || '').toLowerCase();
			for (var j = 0; j < CAPTCHA_FRAMES.length; j++) if (src.indexOf(CAPTCHA_FRAMES[j]) >= 0) return true;
		}
		return false;
	}

	function visible(el) {
		var style = getComputedStyle(el);
		return style.visibility !== 'hidden' && style.display !== 'none' && el.getClientRects().length > 0;
	}

	function passwordBox() {
		var boxes = document.querySelectorAll('input[type=password]');
		for (var i = 0; i < boxes.length; i++) if (!boxes[i].closest(CHROME) && visible(boxes[i])) return true;
		return false;
	}

	try {
		var status = arg && arg.status;
		if (status === 401 || status === 403) return 'status';
		if (signInPlace()) return 'redirect';
		var text = mainTextLength();
		if (robotCheck(text)) return 'captcha';
		if (text < PASSWORD_MAX_TEXT && passwordBox()) return 'password';
	} catch (error) {
		return '';
	}
	return '';
}
