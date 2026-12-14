<script lang="ts">
	/**
	 * Mark up (docs/plans/annotate.md): the one layer over any picture-like surface. The surface hands in a picture; the person marks it and presses ONE
	 * button, Send to the model. The marks are burned into a PNG, kept as a numbered list, and the picture plus the words land in a message box
	 * (the chat they were in, or a new one) waiting for the person to edit and press Send. The layer knows nothing about where the picture came from.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import MarkUpNotes from '#lib/components/app/annotate/MarkUpNotes.svelte';
	import MarkUpPagePicker from '#lib/components/app/annotate/MarkUpPagePicker.svelte';
	import MarkUpPages from '#lib/components/app/annotate/MarkUpPages.svelte';
	import MarkUpStage from '#lib/components/app/annotate/MarkUpStage.svelte';
	import MarkUpToolbar from '#lib/components/app/annotate/MarkUpToolbar.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { useChatScreenActiveModel } from '#lib/hooks/use-chat-screen-active-model.svelte.ts';
	import { annotateStore, type PagedSource, type Surface } from '#lib/stores/annotate.svelte.ts';
	import { composeMessage } from '#lib/utils/annotate/compose.ts';
	import { flattenMarks } from '#lib/utils/picture/flatten.ts';
	import {
		addMark,
		commit,
		deleteMark,
		type History,
		type Mark,
		type MarkKind,
		moveMark,
		redo as redoStep,
		setNote,
		undo as undoStep
	} from '#lib/utils/annotate/model.ts';
	import { buildPagedSend } from '#lib/utils/annotate/pdf-send.ts';
	import { pagesWithMarks, tickedByDefault } from '#lib/utils/annotate/pdf-pages.ts';
	import { deliver, pictureToUpload } from '#lib/utils/annotate/send.ts';
	import { chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { page } from '$app/state';
	import NoteIcon from 'phosphor-svelte/lib/NoteIcon';
	import PaperPlaneTiltIcon from 'phosphor-svelte/lib/PaperPlaneTiltIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	interface Props {
		surface: Surface;
	}

	let { surface }: Props = $props();

	const model = useChatScreenActiveModel();

	let loaded = $state<{ picture: Blob; url: string; width: number; height: number } | null>(null);
	let failed = $state(false);
	let history = $state<History>(annotateStore.history(surface.key));
	let tool = $state<MarkKind | null>('note');
	let selectedId = $state<string | null>(null);
	let focusId = $state<string | null>(null);
	let notesOpen = $state(false);
	let sending = $state(false);
	// a file with pages (a PDF): which page, how big, and the "which pages go" step
	let source = $state<PagedSource | null>(null);
	let pageNo = $state(surface.startPage ?? 1);
	let zoom = $state(1);
	let pageLoading = $state(false);
	let picking = $state(false);
	let ticked = $state<number[]>([]);

	const marks = $derived(history.marks);
	const canSeePictures = $derived(model.hasVisionModality);

	function show(l: { picture: Blob; width: number; height: number }) {
		if (loaded) URL.revokeObjectURL(loaded.url);

		loaded = { ...l, url: URL.createObjectURL(l.picture) };
	}

	function load() {
		failed = false;
		loaded = null;
		(surface.openPages
			? surface.openPages().then((s) => {
					source = s;

					return s.render(pageNo);
				})
			: surface.load()
		)
			.then(show)
			.catch(() => (failed = true));
	}

	// only the page asked for is drawn; the one on screen stays until the next is ready
	function goPage(n: number) {
		if (!source || n === pageNo || n < 1 || n > source.count) return;

		pageNo = n;
		pageLoading = true;
		selectedId = null;
		source
			.render(n)
			.then((l) => {
				if (pageNo === n) show(l);
			})
			.catch(() => toast.error('That page could not be drawn. Try again.'))
			.finally(() => {
				if (pageNo === n) pageLoading = false;
			});
	}

	function select(id: string | null) {
		selectedId = id;

		const mark = marks.find((m) => m.id === id);

		if (mark && mark.page !== pageNo) goPage(mark.page);
	}

	onMount(() => {
		load();

		return () => {
			if (loaded) URL.revokeObjectURL(loaded.url);

			surface.close?.();
		};
	});

	function change(next: Mark[]) {
		history = commit(history, next);
		annotateStore.keep(surface.key, history);
	}

	function add(mark: Mark) {
		change(addMark(marks, mark));
		selectedId = mark.id;
		focusId = mark.id;
		// a phone shows the notes only when asked; a new mark asks for its note at once
		notesOpen = true;
	}

	function addWhole() {
		add({ at: { x: 0.5, y: 0.5 }, id: crypto.randomUUID(), kind: 'note', note: '', page: pageNo });
	}

	// typing a note is not an undo step of its own
	function writeNote(id: string, note: string) {
		history = { ...history, marks: setNote(history.marks, id, note) };
		annotateStore.keep(surface.key, history);
	}

	function remove(id: string) {
		change(deleteMark(marks, id));

		if (selectedId === id) selectedId = null;
	}

	function undo() {
		history = undoStep(history);
		annotateStore.keep(surface.key, history);
	}

	function redo() {
		history = redoStep(history);
		annotateStore.keep(surface.key, history);
	}

	function clear() {
		change([]);
		selectedId = null;
	}

	function close() {
		annotateStore.close();
	}

	async function send() {
		if (!loaded || marks.length === 0 || sending) return;

		const withMarks = pagesWithMarks(marks);

		// more than one page has marks: ONE question first, which pages go
		if (source && withMarks.length > 1 && !picking) {
			ticked = tickedByDefault(withMarks);
			picking = true;

			return;
		}

		sending = true;

		try {
			const withPicture = canSeePictures;

			if (source) {
				const sent = await buildPagedSend(surface, source, marks, picking ? ticked : withMarks, withPicture);

				await deliver(chatIdOnPage(page.route.id, page.params.id), sent.message, sent.files);
				annotateStore.close();

				return;
			}

			// a web page is asked once, now, what words sit under each mark; a page with a password box answers with nothing
			const words = surface.words ? await surface.words(marks) : null;
			const message = composeMessage({
				kindLabel: surface.kindLabel,
				marks: words ? marks.map((m) => ({ ...m, covered: words.covered[m.id] ?? m.covered })) : marks,
				selected: words?.password ? '' : surface.selected,
				source: surface.source,
				title: surface.title,
				withPicture
			});
			const files: ChatUploadedFile[] = [];

			if (withPicture) {
				const flat = await flattenMarks(loaded.picture, marks);
				const base = surface.title.replace(/\.[a-z0-9]{2,5}$/i, '') || 'picture';

				files.push(await pictureToUpload(flat.png, `${base} (marked up).png`));
			}

			await deliver(chatIdOnPage(page.route.id, page.params.id), message, files);
			annotateStore.close();
		} catch (error) {
			toast.error(
				`Could not prepare the picture: ${error instanceof Error ? error.message : 'something went wrong'}. Your marks are still here.`
			);
		} finally {
			sending = false;
		}
	}

	function onkeydown(e: KeyboardEvent) {
		const typing = (e.target as HTMLElement | null)?.closest('input, textarea');

		if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
			e.preventDefault();
			void send();

			return;
		}

		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
			if (typing) return;

			e.preventDefault();

			if (e.shiftKey) redo();
			else undo();

			return;
		}

		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();

			if (picking) {
				picking = false;

				return;
			}

			if (typing) (e.target as HTMLElement).blur();
			else if (tool !== null) tool = null;
			else close();

			return;
		}

		if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

		const letter: Record<string, MarkKind> = {
			a: 'arrow',
			b: 'box',
			d: 'pen',
			h: 'highlight',
			n: 'note',
			t: 'text'
		};

		if (letter[e.key.toLowerCase()]) {
			e.preventDefault();
			tool = letter[e.key.toLowerCase()];
		} else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
			e.preventDefault();
			remove(selectedId);
		}
	}
</script>

<svelte:window {onkeydown} />

<div
	aria-label="Mark up"
	aria-modal="true"
	class="fixed inset-x-0 bottom-0 z-50 flex flex-col bg-background"
	data-testid="markup"
	role="dialog"
	style="top: var(--titlebar-h)"
>
	<div class="flex items-center gap-2 border-b border-border px-3 py-2 pt-safe">
		<Button
			class="min-h-11 shrink-0 gap-1.5"
			data-testid="markup-close"
			onclick={close}
			size="sm"
			variant="ghost"><XIcon size={16} />Close</Button
		>

		<div class="min-w-0 flex-1">
			<div class="truncate text-body-sm font-medium" data-testid="markup-title">
				{surface.title}
			</div>

			{#if surface.notice}
				<div class="truncate text-caption text-muted-foreground" data-testid="markup-notice">
					{surface.notice}
				</div>
			{/if}

			{#if !canSeePictures}
				<div class="truncate text-caption text-muted-foreground" data-testid="markup-no-vision">
					This model can't see pictures. Your marks go as words only.
				</div>
			{/if}
		</div>

		<Button
			class="min-h-11 shrink-0 gap-1.5"
			data-testid="markup-send"
			disabled={marks.length === 0 || !loaded || sending || pageLoading}
			onclick={send}
			size="sm"
		>
			<PaperPlaneTiltIcon size={16} />{sending ? 'Preparing...' : 'Send to the model'}
		</Button>
	</div>

	{#if loaded}
		<MarkUpToolbar
			canRedo={history.future.length > 0}
			canUndo={history.past.length > 0}
			hasMarks={marks.length > 0}
			onclear={clear}
			onredo={redo}
			ontool={(t) => (tool = t)}
			onundo={undo}
			{tool}
		/>

		{#if source}
			<MarkUpPages
				count={source.count}
				here={marks.filter((m) => m.page === pageNo).length}
				onpage={goPage}
				onzoom={(z) => (zoom = z)}
				page={pageNo}
				{zoom}
			/>
		{/if}

		<div class="relative flex min-h-0 flex-1">
			{#if pageLoading}
				<div class="min-w-0 flex-1 p-4"><SkeletonBlock class="h-64 w-full" /></div>
			{:else}
				<MarkUpStage
					height={loaded.height}
					{marks}
					onadd={add}
					onmove={(id, dx, dy) => change(moveMark(marks, id, dx, dy))}
					onselect={select}
					page={pageNo}
					{selectedId}
					src={loaded.url}
					{tool}
					width={loaded.width}
					{zoom}
				/>
			{/if}

			{#if marks.length > 0}
				<aside
					class="{notesOpen
						? 'flex'
						: 'hidden'} absolute inset-x-0 bottom-0 z-10 max-h-[60%] flex-col border-t border-border bg-background lg:static lg:flex lg:max-h-none lg:w-80 lg:shrink-0 lg:border-t-0 lg:border-l"
					data-testid="markup-sheet"
				>
					<div
						class="flex items-center justify-between border-b border-border px-3 py-2 text-body-sm font-medium"
					>
						<span data-testid="markup-notes-title">Notes ({marks.length})</span>

						<Button
							aria-label="Hide the notes"
							class="min-h-11 min-w-11 lg:hidden"
							data-testid="markup-notes-hide"
							onclick={() => (notesOpen = false)}
							size="sm"
							variant="ghost"><XIcon size={18} /></Button
						>
					</div>

					<MarkUpNotes
						{focusId}
						{marks}
						onadd={addWhole}
						ondelete={remove}
						onfocused={() => (focusId = null)}
						onmove={(id, dx, dy) => change(moveMark(marks, id, dx, dy))}
						onnote={writeNote}
						onselect={select}
						paged={source !== null}
						{selectedId}
					/>
				</aside>
			{/if}
		</div>

		{#if marks.length > 0}
			<div class="border-t border-border p-2 lg:hidden">
				<Button
					class="min-h-11 w-full gap-1.5"
					data-testid="markup-notes-toggle"
					onclick={() => (notesOpen = !notesOpen)}
					size="sm"
					variant="secondary"><NoteIcon size={18} />Notes ({marks.length})</Button
				>
			</div>
		{/if}
	{:else if failed}
		<div class="p-4">
			<LoadError back={false} onretry={load} testid="markup-load" what="this picture" />
		</div>
	{:else}
		<div class="p-4"><SkeletonBlock class="h-64 w-full" /></div>
	{/if}

	{#if picking}
		<MarkUpPagePicker
			onback={() => (picking = false)}
			onsend={send}
			onticks={(pages) => (ticked = pages)}
			pages={pagesWithMarks(marks).map((p) => ({ marks: marks.filter((m) => m.page === p).length, page: p }))}
			{sending}
			{ticked}
		/>
	{/if}
</div>
