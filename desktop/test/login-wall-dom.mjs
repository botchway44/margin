// The login-wall probe (browser/login_wall.js) on real headless Chromium with fixture pages. No Electron, no internet: a local fixture server answers the site, page.route the SSO hosts.
// What it must flag (a bare login page, a 401, a redirect to a sign-in path or an SSO host, a robot check) and what it must NOT (a news page with a sign-in box in its
// header, a long page with a password field in its content, a field in a closed dialog, a blog post ABOUT logins). The probe answers one fixed word, never page words.
// Run: node desktop/test/login-wall-dom.mjs   (needs the Playwright Chromium; helpers/launch.mjs launchChromium)
import { launchChromium } from './helpers/launch.mjs';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve(import.meta.dirname, '../../browser/login_wall.js'), 'utf8');
const results = [];
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : extra));

const WORDS = Array.from({ length: 600 }, (_, i) => `word${i}`).join(' '); // about 4,000 characters
const html = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const LOGIN_FORM = '<form><label>Email <input type="email" name="e"></label><label>Password <input type="password" name="p"></label><button>Sign in</button></form>';

let SITE = '';
const PAGES = {
	'/login-page': { body: html('Welcome back', `<main><h1>Welcome back</h1>${LOGIN_FORM}</main>`) },
	'/news': { body: html('The Daily', `<header><nav><a href="/">Home</a></nav>${LOGIN_FORM}</header><main><article><h1>Headline</h1><p>${WORDS}</p></article></main><footer>About</footer>`) },
	'/news-short': { body: html('The Daily', `<header>${LOGIN_FORM}</header><main><p>Short page.</p></main>`) },
	'/header-role': { body: html('The Daily', `<div role="banner">${LOGIN_FORM}</div><div><p>Short page.</p></div>`) },
	'/private': { status: 401, body: html('Unauthorized', '<p>Nothing here.</p>') },
	'/forbidden': { status: 403, body: html('Forbidden', '<p>Nothing here.</p>') },
	'/go': { status: 302, headers: { location: '/users/sign_in' }, body: '' },
	'/users/sign_in': { body: html('Sign in', '<p>Hello</p>') },
	'/go-plain': { status: 302, headers: { location: '/products/1' }, body: '' },
	'/products/1': { body: html('A product', `<main><p>${WORDS}</p></main>`) },
	'/go-sso': { body: html('Redirecting', '<script>location.replace("https://accounts.google.com/o/oauth2/auth")</script>') },
	'/go-okta': { body: html('Redirecting', '<script>location.replace("https://acme.okta.com/app/x")</script>') },
	'/blog/login-tips': { body: html('Login tips', `<main><h1>Ten login tips</h1><p>${WORDS}</p></main>`) },
	'/go-blog': { status: 302, headers: { location: '/blog/login-tips' }, body: '' },
	'/moment': { body: html('Just a moment...', '<p>Checking your browser before accessing the site.</p>') },
	'/frame': { body: html('Site', '<iframe src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x"></iframe><p>One moment.</p>') },
	'/long-frame': { body: html('Article', `<iframe src="https://hcaptcha.com/x"></iframe><main><p>${WORDS}</p></main>`) },
	'/password-in-content': { body: html('Account settings', `<main><h1>Account</h1><p>${WORDS}</p>${LOGIN_FORM}</main>`) },
	'/dialog': { body: html('Home', '<main><p>Short home page.</p></main><dialog><input type="password"></dialog>') },
	'/hidden': { body: html('Home', '<main><p>Short.</p><input type="password" style="display:none"></main>') },
	'/plain': { body: html('Plain', '<main><p>Hello.</p></main>') }
};

const server = http.createServer((req, res) => {
	const known = PAGES[new URL(req.url, 'http://x').pathname];

	res.writeHead(known ? (known.status ?? 200) : 404, { 'content-type': 'text/html', ...(known?.headers ?? {}) });
	res.end(known ? known.body : '');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
SITE = `http://127.0.0.1:${server.address().port}`;

const browser = await launchChromium();

try {
	const context = await browser.newContext();
	const page = await context.newPage();

	await page.route('**/*', async (route) => {
		if (new URL(route.request().url()).origin === SITE) return route.continue();

		return route.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: html('Elsewhere', '<p>Hello</p>') });
	});

	const probe = async (target) => {
		const requested = target.startsWith('http') ? target : `${SITE}${target}`;
		const response = await page.goto(requested, { waitUntil: 'domcontentloaded' });

		await page.waitForLoadState('load');
		await page.waitForTimeout(150); // a script redirect lands just after

		return page.evaluate(`(${SRC})(${JSON.stringify({ status: response ? response.status() : null, requested })})`);
	};
	const is = async (name, target, expected) => {
		const got = await probe(target);

		check(`${name} -> ${expected || 'no wall'}`, got === expected, `got "${got}"`);
	};

	await is('a bare login page', '/login-page', 'password');
	await is('a news site with a sign-in form in its header and an article', '/news', '');
	await is('a sign-in form in a header of a short page', '/news-short', '');
	await is('a sign-in form in a role=banner block', '/header-role', '');
	await is('HTTP 401', '/private', 'status');
	await is('HTTP 403', '/forbidden', 'status');
	await is('a redirect to /users/sign_in', '/go', 'redirect');
	await is('a redirect to an ordinary page', '/go-plain', '');
	await is('a redirect to an SSO host (accounts.google.com)', '/go-sso', 'redirect');
	await is('a redirect to an okta host', '/go-okta', 'redirect');
	await is('a blog post whose path only holds the word login-tips', '/blog/login-tips', '');
	await is('a redirect to /blog/login-tips', '/go-blog', '');
	await is('opening the sign-in page itself is not a redirect (and has no password box)', '/users/sign_in', '');
	await is('a Cloudflare "Just a moment" page', '/moment', 'captcha');
	await is('a page with a Cloudflare challenge frame and little text', '/frame', 'captcha');
	await is('a long article that embeds a captcha frame', '/long-frame', '');
	await is('a password field in the main content of a long page', '/password-in-content', '');
	await is('a password field in a closed dialog', '/dialog', '');
	await is('a password field that is not displayed', '/hidden', '');
	await is('a plain page', '/plain', '');

	// the answer is one fixed word and never a page word, whatever the page says
	const words = new Set(['', 'status', 'redirect', 'captcha', 'password']);
	const answers = [];

	for (const target of Object.keys(PAGES)) answers.push(await probe(target));
	check('every answer is one of the five fixed words', answers.every((a) => words.has(a)), JSON.stringify(answers));

	// a probe that throws gives no hint
	await page.goto(`${SITE}/plain`);
	check('a broken page (no document) gives no hint', (await page.evaluate(`(${SRC})(null)`)) === '');
} finally {
	await browser.close();
	server.close();
}

const failed = results.filter((r) => !r).length;

console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
