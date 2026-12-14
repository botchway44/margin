/**
 * What the page knows about changing the chat model (docs/plans/change-model.md 3.6): the store's own record of the last change (GET /api/models, field `switch`)
 * and the words around the button. The store decides every refusal and writes every sentence about how a switch ended; this file only reads them and never
 * guesses from anything else.
 */

export type ModelSwitchState = 'pending' | 'done' | 'rolled-back';

export interface ModelSwitchView {
	/** the old model's name */
	from: string;
	/** the sentence the store wrote: "Gemma 4 12B did not start, so Margin went back to Qwen4 35B A3B. It needs a newer llama.cpp..." */
	sentence: string;
	/** the person has already closed the notice */
	seen: boolean;
	state: ModelSwitchState;
	/** the new model's name */
	to: string;
}

export interface ModelSwitchData {
	/** the chat model is writing a reply right now (a busy slot): the confirm says so */
	replying: boolean;
	switch: ModelSwitchView | null;
}

const STATES: readonly string[] = ['pending', 'done', 'rolled-back'];

function labelOf(side: object | null | undefined): string | null {
	return typeof side === 'object' && side !== null && 'label' in side && typeof side.label === 'string' ? side.label : null;
}

function isState(value: string): value is ModelSwitchState {
	return STATES.includes(value);
}

function parseView(raw: object | null): ModelSwitchView | null {
	if (raw === null) return null;

	const from = 'from' in raw && typeof raw.from === 'object' ? labelOf(raw.from) : null;
	const to = 'to' in raw && typeof raw.to === 'object' ? labelOf(raw.to) : null;

	if (from === null || to === null || !('state' in raw) || typeof raw.state !== 'string' || !isState(raw.state)) return null;

	if (!('sentence' in raw) || typeof raw.sentence !== 'string' || !('seen' in raw) || typeof raw.seen !== 'boolean') return null;

	return { from, sentence: raw.sentence, seen: raw.seen, state: raw.state, to };
}

/** The `switch` and `replying` fields of GET /api/models; null when the store answered something else. */
export function parseModelSwitch(raw: object | null): ModelSwitchData | null {
	if (raw === null || !('switch' in raw)) return null;

	const view = typeof raw.switch === 'object' ? parseView(raw.switch) : null;

	return { replying: 'replying' in raw && raw.replying === true, switch: view };
}

/** Home says how the last change ended once: a finished or rolled-back change the person has not closed yet. Never a pending one (the window is on the loading screen then). */
export function switchNotice(data: ModelSwitchData | null): ModelSwitchView | null {
	const view = data?.switch ?? null;

	return view !== null && view.state !== 'pending' && !view.seen ? view : null;
}

export interface SwitchAsk {
	/** the model in use now (Margin goes back to it when the new one does not start) */
	current: string;
	label: string;
	replying: boolean;
	/** the store's fit band for the target; 'tight' adds the warning */
	band?: string;
}

export const TIGHT_WORDS = 'Tight: replies may be slow';
export const USE_IN_USE_WORDS = 'This is the model Margin is chatting with now.';
export const USE_UNCHECKED_WORDS = 'Margin has not checked this model yet, so it cannot switch to it.';
export const REPLYING_WORDS = 'A reply is being written. Switching stops it.';

/** The one question before a switch: what will happen, and that Margin goes back if it fails. One decision (Switch or Cancel); nothing else on the screen. */
export function switchConfirmWords({ band, current, label, replying }: SwitchAsk): string {
	const parts = [`Margin will stop the chat model and load ${label}. This takes a minute or more, and longer for a big model.`, `If ${label} does not start, Margin goes back to ${current}.`];

	if (replying) parts.push(REPLYING_WORDS);

	if (band === 'tight') parts.push(TIGHT_WORDS);

	return parts.join(' ');
}

/** What the app's answer to `switch-model` means for this page: the sentence to show when it did not work, or null when it did (the window then reloads by itself). */
export function switchProblem(answer: Record<string, unknown>): string | null {
	if (answer.ok === true) return null;

	return typeof answer.error === 'string' && answer.error ? answer.error : 'Margin could not change the model. Nothing was lost.';
}

/** The model page was opened from the chooser's "is ready" screen (#/models/<id>?use=1): ask the one question at once. */
export const autoAskWanted = (search: { get: (name: string) => string | null }): boolean => search.get('use') === '1';

/** The same rule the button's `disabled` uses: the question is asked only when the button would be enabled (and in the Margin app, where a switch can happen). */
export const canAskNow = (state: { busy: boolean; changing: boolean; inApp: boolean; reason: string; tooBig: boolean }): boolean => state.inApp && !state.busy && !state.changing && !state.tooBig && state.reason === '';

/** The same, read from `location.hash` (the app's routes are hash routes: `#/models/<id>?use=1`). */
export const autoAskFromHash = (hash: string): boolean => autoAskWanted(new URLSearchParams(hash.split('?')[1] ?? ''));
