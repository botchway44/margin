// The agent's pointer glides BEFORE the safety checks and opens no gap after them: from the last await to the input event only live() and check() run, and click() / hover() themselves
// do live(), check(), then send. (The real-app proof, with Take over and a site change DURING a glide, is test/agent-cursor.mjs.) Read from the controller's source, so a moved or removed call fails here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '../browser/controller.js'), 'utf8');
const body = (name) => {
	const start = src.indexOf(`\tfunction ${name}(`);

	assert.ok(start > 0, `${name} exists`);

	return src.slice(start, src.indexOf('\n\t}\n', start));
};

test('click() and hover() check that the person has not taken over and that the site is still the approved one, BEFORE any input event', () => {
	for (const name of ['click', 'hover']) {
		const fn = body(name);
		const live = fn.indexOf('live();');
		const check = fn.indexOf('if (check) check();');
		const send = fn.indexOf('sendInputEvent');

		assert.ok(live >= 0 && check > live && send > check, `${name}: live(), check(), then the input`);
		assert.equal(fn.includes('await'), false, `${name} awaits nothing: no gap between its check and its input`);
	}
});

test('in the model\'s click, nothing is awaited between the pointer\'s target lookup and click()', () => {
	const from = src.indexOf("const found = await after(wc, args.ref, at, glided); // ...the target is read again after it");
	const to = src.indexOf('click(wc, found.at.x', from);

	assert.ok(from > 0 && to > from);
	assert.equal(src.slice(src.indexOf('\n', from), to).includes('await'), false);
	assert.ok(src.lastIndexOf('await cursor.glide(', from) > src.lastIndexOf("action === 'click'", from), 'the glide is in the click branch and before the lookup');
});

test('in the model\'s hover, nothing is awaited between the lookup after the glide and the first hover()', () => {
	const from = src.indexOf("const found = await after(wc, args.ref, at, glided);\n\n\t\t\tif (found.error) return found.error;\n\t\t\tat = found.at;");
	const to = src.indexOf('hover(wc, at.x', from);

	assert.ok(from > 0 && to > from);
	assert.equal(src.slice(src.indexOf('\n', from), to).includes('await'), false);
});

test('scroll checks that the person has not taken over after its glide', () => {
	assert.match(src, /await cursor\.glide\(tabs\.get\(Number\(args\.tab\)\), await viewMiddle\(wc\)\);[^\n]*\n\t+live\(\);/);
});

test('type glides before live() and check(), and the target is looked up again after a glide, never reused', () => {
	assert.match(src, /await cursor\.glide\(field, spot, spot\);\n\t+\}\n\t+live\(\);\n\t+check\(\);/);
	assert.match(src, /async function after\(wc, ref, at, glided\)[\s\S]*?script\(wc, 'box', ref\)[\s\S]*?MOVED_PX/);
});
