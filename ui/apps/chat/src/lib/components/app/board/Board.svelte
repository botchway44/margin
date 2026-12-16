<script lang="ts">
	/**
	 * A chat's whiteboard (docs/plans/chat-whiteboard.md): Excalidraw in the side panel, one board per chat. The drawing library is a lazy chunk (board-mount.ts), loaded only when this tab opens.
	 * The board is saved in the chat's folder a moment after each change, when the tab closes, when the chat changes and when the window goes away, and read back when the tab opens again.
	 */
	import { offerShapes } from './board-ask.ts';
	import type { BoardMount } from './board-mount.ts';
	import BoardStatus from './BoardStatus.svelte';
	import { addAskItem } from '#lib/services/ask.service.ts';
	import {
		type BoardKind,
		exportBoard,
		readBoard,
		writeBoard
	} from '#lib/services/board.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { boardRemovals } from '#lib/stores/board-removals.svelte.ts';
	import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
	import { createAutosave } from '#lib/utils/board/autosave.ts';
	import { setBoardAsk } from '#lib/utils/board/board-ask-key.ts';
	import { feedbackItem } from '#lib/utils/board/board-feedback.ts';
	import { setLiveBoard } from '#lib/utils/board/board-live.ts';
	import {
		hasOwned,
		hydrateOwned,
		pruneOwnedText,
		stampOwned
	} from '#lib/utils/board/board-owned.ts';
	import { runExclusive } from '#lib/utils/board/board-queue.ts';
	import { generationOf, rememberRetry, settle } from '#lib/utils/board/board-saves.ts';
	import { withTimeout } from '#lib/utils/board/with-timeout.ts';
	import { onDestroy, onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	let { chat }: { chat: string } = $props();

	// The chat this board belongs to, fixed when it opens. `chat` itself follows the page: a save that is still on its way when the person switches chats (the board is
	// made again for the new chat, and the old one is saved as it goes) must write to the chat it came from, never the one now on screen.
	// svelte-ignore state_referenced_locally
	const owner = chat;

	/** quiet time after the last change before the board is saved */
	const SAVE_AFTER_MS = 1000;
	/** the longest the drawing may take to report ready before the board gives up (and the model's board tools use the saved file again) */
	const OPEN_MS = 15_000;

	type Phase = 'error' | 'loading' | 'ready';
	type SaveState = 'error' | 'idle' | 'saved' | 'saving';

	let host: HTMLDivElement;
	let phase = $state<Phase>('loading');
	let saveState = $state<SaveState>('idle');
	/** what the last save, export or restore said, in words */
	let note = $state<string | null>(null);
	/** how many drawn things the board holds (shown to the tests and to anyone reading the status) */
	let shapes = $state(0);
	let problem = $state<string | null>(null);
	/** the shapes selected on the board now (told by the drawing), and whether a text is being typed */
	let selected = $state({ count: 0, editing: false });
	let mount: BoardMount | null = null;
	/** lets go of the key (⇧⌘A) this board took when it was ready */
	let letGoOfKey: () => void = () => undefined;
	/** the store has a file the board could not open: the first save keeps a copy of it first */
	let keepOld = false;
	let observer: MutationObserver | undefined;

	const autosave = createAutosave({
		delayMs: SAVE_AFTER_MS,
		onError: (error) => {
			saveState = 'error';
			problem = describeError(error);
		},
		save: async (leaving) => {
			if (!mount) return;

			const text = scene();

			saveState = 'saving';
			await writeBoard(owner, text, leaving, keepOld);
			saveState = 'saved';
			settle(owner);
			keepOld = false;
			problem = null;
		}
	});

	/** the scene as the file's text, with the record of what the model made stamped on it (utils/board/board-owned.ts) */
	const scene = (): string => (mount ? stampOwned(owner, mount.serialize()) : '');

	const dark = () => document.documentElement.classList.contains('dark');

	/** Escape with nothing left to cancel in the board: the focus goes back to the strip, so the keyboard is never trapped in the drawing */
	function toStrip() {
		const strip = document.querySelector<HTMLElement>('[data-testid="side-strip"]');

		(
			strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
			strip?.querySelector<HTMLElement>('[data-testid="side-tabs-button"]') ??
			strip?.querySelector<HTMLElement>('button')
		)?.focus();
	}

	async function save(kind: BoardKind) {
		if (!mount) return;

		try {
			const name = await exportBoard(owner, kind, await mount.exportAs(kind));

			note = `Saved ${name} to this chat’s files.`;
		} catch (error) {
			note = describeError(error);
		}
	}

	/** Get feedback: a card about the board goes into the message box; the model reads the board itself (board_read) when the message is sent */
	async function getFeedback() {
		if (!mount) return;

		// the card tells the model to read the board; when board_read is Blocked it says plainly that it cannot
		const blocked =
			(await connectorPermissions.check('board', 'board_read', 'reads')) === 'blocked';
		const added = await addAskItem(
			feedbackItem(mount.elementsText(), crypto.randomUUID(), blocked),
			owner
		);

		if (added) note = 'Added the board to your message. Send it to get feedback.';
	}

	/** ⇧⌘A while this board is open and ready, and the button: the selected shapes open the comment popover (board-ask.ts); returns whether it acted */
	const offer = (): boolean =>
		phase === 'ready' &&
		offerShapes(
			() => mount,
			owner,
			(text) => (note = text)
		);

	/** the button: shapes selected, the popover; nothing selected, Get feedback (the whole board) */
	async function ask(): Promise<void> {
		if (selected.count === 0) return getFeedback();

		offer();
	}

	function leaving() {
		void autosave.flush(true);
	}

	/** the window is hidden or going away: save at once (the earliest moment the page can still send it) */
	function hidden() {
		if (document.visibilityState === 'hidden') leaving();
	}

	/** set when the tab is closing: an opening that is still waiting for the drawing gives up instead of holding the line */
	let closeNow: () => void = () => undefined;
	const closing = new Promise<void>((resolve) => {
		closeNow = resolve;
	});

	onMount(() => {
		let gone = false;

		// The opening holds this chat's line (utils/board/board-queue.ts) from reading the file until the board is registered, so a tool call of the model never writes the
		// file in between (it would be overwritten by the next autosave) and waits instead, then uses the open board.
		void runExclusive(owner, async () => {
			try {
				const [saved, board] = await Promise.all([readBoard(owner), import('./board-mount.ts')]);

				if (gone) return;

				hydrateOwned(owner, saved.text);

				if (saved.setAside)
					note =
						'The saved board could not be read. It was kept aside as board.excalidraw.bad, and this board starts empty.';

				// the keyboard comes into the drawing when the person opened the tab (the focus was on the strip or a menu, or nowhere); a restore after a restart never takes it from the message box
				const takeFocus =
					document.activeElement === document.body ||
					document.activeElement?.closest('[data-testid="side-strip"], [role="menu"]') !== null;

				mount = board.mountBoard(host, {
					dark: dark(),
					onChange: (count) => {
						shapes = count;
						autosave.touch();

						// a shape deleted on the board is no longer the model's, so an id that comes back (an imported drawing) is the person's
						// (only when the model has a record to prune: nothing is serialised for a chat the model never drew on)
						if (mount && hasOwned(owner)) pruneOwnedText(owner, mount.elementsText());
					},
					onEscape: toStrip,
					onExport: (kind) => void save(kind),
					onSelect: (next) => (selected = next),
					saved: saved.text
				});
				observer = new MutationObserver(() => mount?.setTheme(dark()));
				observer.observe(document.documentElement, {
					attributeFilter: ['class'],
					attributes: true
				});

				// a drawing that never reports ready must not hold this chat's line for ever: the tool calls waiting behind it would never run
				const opened = await Promise.race([
					withTimeout(
						mount.ready,
						OPEN_MS,
						'The board did not finish opening. Close the tab and open it again.'
					),
					closing
				]);

				if (!opened) return;

				const { restored, shapes: back } = opened;

				settle(owner); // this chat's board is open again: a retry offered for an earlier close is stale

				if (!restored) keepOld = true;

				if (!restored)
					note =
						'The saved board could not be opened, so this board starts empty. A copy of the file is kept as board.excalidraw.bad when you draw.';

				shapes = back;
				phase = 'ready';

				const open = mount;

				letGoOfKey = setBoardAsk(offer);

				// the model's board tools change this board through the drawing while it is open
				setLiveBoard(owner, {
					isEditing: () => selected.editing,
					elementsText: () => {
						if (!open) throw new Error('The board is not open any more.');

						return open.elementsText();
					},
					replaceElements: (text) => {
						if (!open) throw new Error('The board is not open any more.');

						open.replaceElements(text);
					}
				});

				if (takeFocus) mount.focus();
			} catch (error) {
				if (gone) return;

				phase = 'error';
				problem = describeError(error);
			}
		});

		window.addEventListener('pagehide', leaving);
		document.addEventListener('visibilitychange', hidden);

		return () => {
			gone = true;
			window.removeEventListener('pagehide', leaving);
			document.removeEventListener('visibilitychange', hidden);
		};
	});

	onDestroy(() => {
		closeNow();
		letGoOfKey(); // before the drawing goes: ⇧⌘A after the tab closed never reaches a dead board
		observer?.disconnect();

		// The tab closed or the chat changed. The closing holds this chat's line: what is waiting is saved first, and the board stays registered (so a tool call of the model
		// that got in line before still lands in the drawing and is saved with it) until the save is done; a call behind it reads the file as saved. Only then does the drawing go.
		void runExclusive(owner, async () => {
			const board = mount;

			await autosave.flush();

			// a save that failed leaves the scene waiting: keep it and say so, with a button that tries again, so closing the tab never loses it quietly
			if (board && !autosave.idle) {
				const text = stampOwned(owner, board.serialize());
				const asked = generationOf(owner);

				rememberRetry(
					owner,
					toast.error(
						'The board could not be saved. Your last changes are kept until you try again.',
						{
							action: {
								label: 'Try again',
								onClick: () => {
									// the board was opened again or saved since (the model's write counts too): this scene is older than what is there
									void runExclusive(owner, async () => {
										if (generationOf(owner) !== asked) return;

										try {
											await writeBoard(owner, text);
											settle(owner);
										} catch (error) {
											toast.error(describeError(error));
										}
									});
								}
							},
							duration: 30_000
						}
					)
				);
			}

			setLiveBoard(owner, null);
			autosave.stop();
			board?.destroy();
			mount = null;
		});
	});

	const status = $derived(
		note ??
			(saveState === 'saving'
				? 'Saving…'
				: saveState === 'saved'
					? 'Saved to this chat'
					: saveState === 'error'
						? (problem ?? 'Not saved')
						: '')
	);
</script>

<div
	class="flex h-full min-h-0 flex-col"
	data-phase={phase}
	data-save={saveState}
	data-shapes={shapes}
	data-testid="board"
>
	<div class="relative min-h-0 flex-1">
		<div
			bind:this={host}
			aria-label="Whiteboard for this chat"
			class="margin-board absolute inset-0"
			data-testid="board-canvas"
			role="group"
		></div>

		{#if phase === 'loading'}
			<p
				class="pointer-events-none absolute inset-0 grid place-items-center text-body-sm text-muted-foreground"
				data-testid="board-loading"
			>
				Opening the board…
			</p>
		{:else if phase === 'error'}
			<div
				class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center"
				data-testid="board-error"
			>
				<p class="text-body-sm text-muted-foreground">
					{problem ?? 'The board could not be opened.'}
				</p>
			</div>
		{/if}
	</div>

	<BoardStatus
		count={selected.count}
		editing={selected.editing}
		onask={() => void ask()}
		onaskagain={() => boardRemovals.revoke(owner)}
		onretry={() => void autosave.flush()}
		ready={phase === 'ready'}
		removalsOn={boardRemovals.allowed(owner)}
		saveFailed={saveState === 'error'}
		{shapes}
		{status}
	/>
</div>

<style>
	/* The board offers drawing, not Excalidraw's whole product: no library, no extra tools (frames, embeds, laser), no help links, no lock. */
	.margin-board :global(.sidebar-trigger),
	.margin-board :global(.default-sidebar-trigger),
	.margin-board :global(.help-icon),
	.margin-board :global(.App-toolbar__extra-tools-trigger),
	.margin-board :global([data-testid='toolbar-lock']),
	.margin-board :global([data-testid='toolbar-embeddable']),
	.margin-board :global([data-testid='toolbar-image']),
	.margin-board :global([data-testid='toolbar-frame']),
	.margin-board :global([data-testid='toolbar-laser']),
	.margin-board :global([data-testid='toolbar-magicframe']) {
		display: none !important;
	}

	/* a finger needs 44 px, and nine tools of 44 px do not fit a narrow panel: the tool row scrolls sideways instead of being cut off */
	@media (max-width: 1023.98px) {
		.margin-board {
			container-type: inline-size;
		}

		.margin-board :global(.ToolIcon__icon),
		.margin-board :global(.ToolIcon_type_button),
		.margin-board :global(.dropdown-menu-button),
		.margin-board :global(.undo-redo-buttons button),
		.margin-board :global(.zoom-actions button) {
			min-height: 44px;
			min-width: 44px;
		}

		.margin-board :global(.App-top-bar),
		.margin-board :global(.App-top-bar section),
		.margin-board :global(.App-top-bar .Stack_vertical),
		.margin-board :global(.App-toolbar-container) {
			max-width: 100%;
			min-width: 0;
		}

		.margin-board :global(.App-toolbar),
		.margin-board :global(.App-toolbar .Stack) {
			flex-shrink: 1;
			max-width: calc(100cqw - 24px) !important;
			min-width: 0;
			overflow-x: auto;
			scrollbar-width: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.margin-board :global(*) {
			animation-duration: 0.01ms !important;
			animation-iteration-count: 1 !important;
			scroll-behavior: auto !important;
			transition-duration: 0.01ms !important;
		}
	}
</style>
