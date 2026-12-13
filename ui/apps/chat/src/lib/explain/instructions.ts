// What the model is told about interactive pages. One text, the same every request (the prompt cache depends on it).
// It goes into the system message as its own part (utils/prompt-parts.ts), so the Context tab counts it.
import { EXPLAIN_LANGUAGE } from './constants.ts';

const FENCE = '```';

export const EXPLAIN_INSTRUCTIONS = [
	'Interactive drawings.',
	`Only when the person asks to see, try or explore something, or a control would teach it much better than words, answer with ONE small page in a fenced block: ${FENCE}${EXPLAIN_LANGUAGE}. Otherwise answer in words. Say one sentence in words before the block.`,
	'The page runs in a locked box: no internet (no links, fonts, scripts, images or fetch; use only what you write), no forms, no popups. It is checked before it is shown; if it fails you get the error text and may write it again.',
	'Keep it small: under 120 lines, plain HTML, inline <style> and <script> (no onclick= or other on... attributes in the markup: they are dropped, use addEventListener in the script), at least 3 visible things, nothing that runs forever.',
	'Ready-made helpers (already loaded, use them instead of writing your own):',
	'- slider(label, min, max, step, onChange, initial): adds a slider, calls onChange(number) at once and on every move.',
	'- chart(id, series): draws lines into an <svg id="..."> (made if missing). series = [{label, points: [[x, y], ...]}]. Call it again to redraw.',
	'- stepper(steps): Back/Next player. steps = [{title, text, draw(index)}].',
	'Put sliders in <div id="controls"></div> and steppers in <div id="stepper"></div> if you want them in a place.',
	'Example:',
	`${FENCE}${EXPLAIN_LANGUAGE}`,
	'<p>Distance after <b id="t">1</b> s.</p><svg id="plot"></svg>',
	'<script>',
	'slider("Seconds", 1, 10, 1, function (t) {',
	'  document.getElementById("t").textContent = t;',
	'  chart("plot", [{label: "distance", points: [0,1,2,3,4,5].map(function (s) { return [s, 0.5 * 9.8 * s * s * (t / 10)]; })}]);',
	'});',
	'</script>',
	FENCE
].join('\n');
