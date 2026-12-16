/**
 * The chat page's side of the ask overlay above the live page (docs/plans/browser-top-bar.md slice 2): the toolbar and the comment box are drawn by native views of the desktop app
 * (desktop/browser/overlays.js), so this page only says what they should show (`overlaySet`, plain data) and hears what the person did in them (`onAskOverlay`). Nothing typed there is
 * ever read from the page: a comment arrives as its own `submit` message from Margin's own view, and goes to the card the pick made. It sends nothing to the model.
 */
import { ASK_INK } from '#lib/constants/ask.constants.ts';
import { currentAskKey } from '#lib/services/ask.service.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import type { AskInk, InkTool } from '#lib/utils/ask/ink.svelte.ts';
import type { LivePick } from '#lib/utils/ask/live-pick.svelte.ts';

export const LIVE_HINT = 'Click a block on the page to pick it. Shift-click adds more. Esc stops.';

/** What a message of the overlay may be (the desktop app checked it already; the page checks it again). */
export type OverlayEvent = { type: 'tool'; name: string } | { type: 'colour'; i: number } | { type: 'submit'; id: string; text: string } | { type: 'cancel'; id: string };

/** Reads one message from the desktop app; null for anything that is not one of the four shapes. */
export function readOverlayEvent(raw: object | null): OverlayEvent | null {
	if (!raw || !('type' in raw)) return null;

	if (raw.type === 'tool' && 'name' in raw && typeof raw.name === 'string') return { name: raw.name, type: 'tool' };

	if (raw.type === 'colour' && 'i' in raw && typeof raw.i === 'number' && Number.isInteger(raw.i)) return { i: raw.i, type: 'colour' };

	if (raw.type === 'submit' && 'id' in raw && typeof raw.id === 'string' && 'text' in raw && typeof raw.text === 'string') return { id: raw.id, text: raw.text, type: 'submit' };

	if (raw.type === 'cancel' && 'id' in raw && typeof raw.id === 'string') return { id: raw.id, type: 'cancel' };

	return null;
}

/** The tool names the overlay's buttons send, as the toolbar's own tools (the rectangle is the box shape). */
const TOOLS: Record<string, InkTool> = { area: 'area', draw: 'draw', select: 'select', shape: 'box', text: 'text' };

export interface LiveOverlayHost {
	call: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
	ink: AskInk;
	pick: LivePick;
	/** the tab the toolbar is for */
	tab: () => number | null;
	/** the toolbar is wanted: the arrow button is pressed and the page is not frozen into a picture */
	on: () => boolean;
	/** Add to chat can be pressed (a page is open that can be asked about) */
	ready: () => boolean;
	ontool: (tool: InkTool) => void;
	onwhole: () => void;
	onclose: () => void;
}

export class LiveOverlay {
	private last = '';

	/** The overlay is gone from the page (the tab, the panel): nothing is shown, and the next push is sent again. */
	clear(): void {
		this.last = '';
		void this.host.call('overlaySet', { state: { toolbar: { on: false } } });
	}

	constructor(private readonly host: LiveOverlayHost) {}

	/** What the person did in the toolbar or the comment box. */
	handle(event: OverlayEvent): void {
		const { ink, pick } = this.host;

		if (event.type === 'tool') {
			if (event.name === 'close') this.host.onclose();
			else if (event.name === 'add') this.host.onwhole();
			else if (event.name === 'trash') void pick.cancel();
			else if (TOOLS[event.name]) this.host.ontool(TOOLS[event.name]);

			return;
		}

		if (event.type === 'colour') {
			const colour = ASK_INK.palette[event.i];

			if (colour) ink.restyle({ colour });

			return;
		}

		const id = pick.pending?.id ?? pick.commenting;

		// a message for a comment that is not the one open now is old
		if (id !== event.id) return;

		if (event.type === 'submit') void pick.submit(event.text);
		else void pick.cancel();
	}

	/** Listens to the desktop app; the returned function stops. */
	listen(): () => void {
		const on = typeof window === 'undefined' ? undefined : window.desktop?.onAskOverlay;

		if (!on) return () => undefined;

		let live = true;

		const off = on((raw) => {
			if (!live) return;

			const event = readOverlayEvent(raw);

			if (event) this.handle(event);
		});

		return () => {
			live = false;
			off();
		};
	}

	/** Tells the desktop app what to show, when it changed. */
	push(): void {
		const state = this.state();
		const text = JSON.stringify(state);

		if (text === this.last) return;

		this.last = text;
		void this.host.call('overlaySet', { state });
	}

	/** Plain data for `overlaySet`. Reads reactive state, so an $effect that calls `push` runs again when any of it changes. */
	state(): Record<string, object | string | number | boolean | null> {
		const { ink, pick } = this.host;
		const key = currentAskKey();
		const cards = askStore.items(key);
		const mapped = ink.tool === 'box' ? 'shape' : ink.tool;
		const tool = ['select', 'area', 'draw', 'text'].includes(mapped) || mapped === 'shape' ? mapped : 'select';
		const at = pick.commenting ? cards.findIndex((i) => i.id === pick.commenting) : -1;
		const comment = pick.pending
			? { id: pick.pending.id, label: pick.pending.label, mode: 'pending', n: cards.length + 1, preview: pick.pending.preview, value: pick.typed }
			: pick.commenting
				? { id: pick.commenting, label: `Card ${at + 1}`, mode: 'editing', n: at + 1, preview: '', value: pick.typed }
				: null;

		return {
			comment,
			toolbar: { colour: Math.max(0, ASK_INK.palette.findIndex((c) => c === ink.colour)), hint: LIVE_HINT, on: this.host.on(), palette: [...ASK_INK.palette], pending: pick.pending !== null, picking: pick.picking, ready: this.host.ready(), tab: this.host.tab(), tool }
		};
	}
}
