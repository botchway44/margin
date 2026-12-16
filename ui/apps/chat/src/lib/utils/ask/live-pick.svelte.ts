/**
 * Pick sections on the live page (docs/plans/pick-on-live-page.md), the panel's side of it: the layer goes on the page (never on a password page), events come back one at a
 * time from the desktop app, and a pick waits for its comment in Margin's own box (the overlay above the page, desktop/browser/overlays.js: a key typed in a page is seen by the page's own listeners). It never sends
 * anything to the model. The live browser owns one of these; it says what to do with the lines (`say`, `lock`) and when pick mode ended by itself (`ended`).
 */
import { currentAskKey } from '#lib/services/ask.service.ts';
import { commitPick } from '#lib/services/ask-pick.service.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { OLDER_APP_TEXT } from '#lib/utils/annotate/browser-surface.ts';
import { PICK_COVERED_TEXT, PICK_ENDED_TEXT, PICK_PARTIAL_TEXT, PICK_REFUSAL_TEXT, readPickEvent } from '#lib/utils/ask/pick.ts';

export interface LivePickHost {
	call: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
	/** a calm line beside the bar (the page moved, covered words, a refusal) */
	say: (line: string) => void;
	/** the lock line: the page has a password box, so nothing was taken */
	lock: () => void;
	/** the lines of the last pick go before a new one starts */
	clear: () => void;
	/** pick mode ended on its own (the page's Escape, a password page, a moved page): the toolbar goes with it */
	ended: () => void;
	/** the page's place was changed by pick mode starting or stopping */
	place: () => void;
}

export class LivePick {
	/** the id of a card whose comment a bubble opened */
	commenting = $state<string | null>(null);
	/** ids of the cards made by picks on this page (their marks follow the list) */
	ids = $state<string[]>([]);
	/** a pick waiting for its comment */
	pending = $state<{ id: string; label: string; preview: string } | null>(null);
	/** the layer is on the live page */
	picking = $state(false);
	/** the tab pick mode started on: leaving it ends picking */
	tab: number | null = null;
	typed = $state('');
	/** the panel went away: no call is made again */
	private disposed = false;
	/** a start is in flight (a second press of Select meanwhile must not run a second loop) */
	private starting = false;

	/** Cancel (or Escape in the field): drops the pending pick, or closes the edit. */
	async cancel() {
		if (this.pending) {
			const id = this.pending.id;

			this.pending = null;
			this.typed = '';
			await this.host.call('pickDrop', { id });
		} else {
			this.commenting = null;
			this.typed = '';
		}
	}

	constructor(private readonly host: LivePickHost) {}

	/** The panel closed or changed tab: the layer comes off the page and the loop stops for good (no `pickNext` after this). */
	async dispose() {
		this.disposed = true;

		const was = this.picking;

		this.picking = false;
		this.reset();

		if (was) await this.host.call('pickStop');
	}

	/** The layer goes on the page; false when the page refused (the line says why). */
	async start(): Promise<boolean> {
		if (this.picking || this.starting || this.disposed) return this.picking;

		this.starting = true;
		this.host.clear();

		const reply = await this.host.call('pickStart').finally(() => (this.starting = false));

		if (this.disposed) {
			// the panel went away while the layer was going on: take it off again
			if (reply.ok === true) await this.host.call('pickStop');

			return false;
		}

		if (reply.ok !== true) {
			const reason = typeof reply.reason === 'string' ? reply.reason : 'failed';

			if (reason === 'password') this.host.lock();
			else this.host.say(reason === 'address' || reason === 'changed' || reason === 'empty' ? PICK_REFUSAL_TEXT[reason] : typeof reply.error === 'string' && /^unknown action/i.test(reply.error) ? OLDER_APP_TEXT : PICK_REFUSAL_TEXT.failed);

			return false;
		}

		this.picking = true;
		this.reset();
		void this.loop();

		return true;
	}

	async stop(keepToolbar = false) {
		if (!this.picking) return;

		this.end('', keepToolbar);
		await this.host.call('pickStop');
		this.host.place();
	}

	/** Enter or the check in the comment box (Margin's own overlay view): a pending pick becomes a card with this comment (may be empty); an edit saves it and closes. */
	async submit(text: string) {
		this.typed = text;

		if (this.pending) {
			const id = this.pending.id;
			const outcome = await commitPick({ run: this.host.call }, id, this.typed);

			if (outcome === 'added') {
				this.ids = [...this.ids, id];
				this.pending = null;
				this.typed = '';
			} else if (outcome === 'password') {
				this.end();
				this.host.lock();
			} else if (outcome === 'changed') this.end(PICK_REFUSAL_TEXT.changed);

			return;
		}

		if (this.commenting) askStore.setComment(currentAskKey(), this.commenting, text);

		this.commenting = null;
		this.typed = '';
	}

	private end(line = '', keepToolbar = false) {
		this.picking = false;
		this.reset();

		if (!keepToolbar) this.host.ended();

		if (line) this.host.say(line);
	}

	private async loop() {
		while (this.picking && !this.disposed) {
			const raw = await this.host.call('pickNext');

			if (!this.picking || this.disposed) return;

			if (raw.ok === false && typeof raw.error === 'string') return this.end(PICK_REFUSAL_TEXT.failed);

			const ev = readPickEvent(raw);

			if (ev.type === 'pending') {
				this.pending = { id: ev.id, label: ev.count > 1 ? `${ev.count} blocks` : ev.kind, preview: ev.preview };

				if (ev.partial) this.host.say(PICK_PARTIAL_TEXT);

				this.commenting = null;
				this.typed = '';
			} else if (ev.type === 'drop') {
				if (this.pending?.id === ev.id) this.pending = null;
			} else if (ev.type === 'bubble') {
				const card = askStore.items(currentAskKey()).find((i) => i.id === ev.id);

				if (card) {
					this.pending = null;
					this.commenting = card.id;
					this.typed = card.comment;
				} else if (this.pending?.id === ev.id) this.commenting = null;
			} else if (ev.type === 'changed') askStore.markStale(ev.id);
			else if (ev.type === 'note') this.host.say(ev.note === 'unseen' ? PICK_REFUSAL_TEXT.unseen : ev.note === 'changing' ? PICK_REFUSAL_TEXT.changing : PICK_COVERED_TEXT);
			else if (ev.type === 'password') {
				this.end();
				this.host.lock();

				return;
			} else if (ev.type === 'exit') return this.end();
			else if (ev.type === 'ended') return this.end(PICK_ENDED_TEXT[ev.why]);
			else await new Promise((r) => setTimeout(r, 30));
		}
	}

	private reset() {
		this.pending = null;
		this.commenting = null;
		this.typed = '';
	}
}
