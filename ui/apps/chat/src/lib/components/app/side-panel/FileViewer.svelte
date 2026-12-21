<script lang="ts">
	/** One file the assistant made, shown in full: a picture as itself, text as text (nothing in it can run). */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import AskDocxViewer from '#lib/components/app/ask/AskDocxViewer.svelte';
	import AskFileButton from '#lib/components/app/ask/AskFileButton.svelte';
	import AskPanelPicture from '#lib/components/app/ask/AskPanelPicture.svelte';
	import AskPictureView from '#lib/components/app/ask/AskPictureView.svelte';
	import AskTextView from '#lib/components/app/ask/AskTextView.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonText from '#lib/components/app/misc/SkeletonText.svelte';
	import PdfViewer from '#lib/components/app/side-panel/PdfViewer.svelte';
	import RevealButton from '#lib/components/app/side-panel/RevealButton.svelte';
	import RevealNotice from '#lib/components/app/side-panel/RevealNotice.svelte';
	import { isRootId } from '#lib/services/chat-roots.service.ts';
	import { ROOT_FILE_MAX } from '#lib/services/chat-roots.service.ts';
	import { artifactFetcher, type ArtifactRow, artifactUrl, fetchArtifact, openArtifactWindow, saveArtifactCopy } from '#lib/services/home.service.ts';
	import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { bytesOfResponse } from '#lib/utils/ask/pdf-bytes.ts';
	import { viewerOf } from '#lib/utils/file-viewer-kind.ts';
	import { revealLabel } from '#lib/utils/files-path.ts';
	import { clampPdfDpi } from '#lib/utils/pdf-dpi.ts';
	import { LOAD_TIMEOUT_MS } from '#lib/utils/store-timeout.ts';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import ArrowSquareOutIcon from 'phosphor-svelte/lib/ArrowSquareOutIcon';
	import DownloadSimpleIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';
	import { untrack } from 'svelte';

	interface Props {
		/** `rel` is the path inside the chat's folder (a chat's file); a sandbox file has only `path` */
		file: ArtifactRow & { rel?: string };
		onback: () => void;
	}

	let { file, onback }: Props = $props();
	let text = $state<string | null>(null);
	let loading = $state(true);
	/** the store did not answer (or not in time): an error with Retry, not "too big or not text" */
	let failed = $state(false);
	/** the last Save a copy / Open in a new window could not be done: one line, never a silent failure */
	let outFailed = $state(false);
	// a PDF is read page by page (PdfViewer); this is the page on screen, kept for the chat
	// (it starts where the chat left it: the panel keeps it per chat)
	let pdfPage = $state(untrack(() => sidePanel.page ?? 1));
	let scroller = $state<HTMLDivElement>();
	const viewer = $derived(viewerOf(file));
	const isPdf = $derived(viewer === 'pdf');
	// a Word file is read by its own viewer (bytes, not text: read as text it is a zip's junk)
	const isDocx = $derived(viewer === 'docx');

	/** a PDF's bytes: a file of an attached folder is read with the page token, any other by its address */
	const bytesOf = async (path: string) => bytesOfResponse(await fetchArtifact(path, AbortSignal.timeout(30_000)));

	function read(path: string) {
		text = null;
		failed = false;
		loading = true;

		void fetchArtifact(path, AbortSignal.timeout(LOAD_TIMEOUT_MS))
			.then((r) => (r.ok ? r.text() : null))
			.then((t) => {
				if (file.path === path) text = t;
			})
			.catch(() => {
				if (file.path === path) failed = true;
			})
			.finally(() => {
				if (file.path === path) loading = false;
			});
	}

	$effect(() => {
		const path = file.path;

		// the file this chat's panel had open is shown where it was left (the viewer is made again for another file)
		pdfPage = untrack(() => (sidePanel.file === path ? (sidePanel.page ?? 1) : 1));

		text = null;
		failed = false;
		loading = true;

		if (viewer === 'image' || file.size > 1024 * 1024 || isPdf || isDocx) {
			loading = false;

			return;
		}

		read(path);
	});

	// the page on screen is kept for the chat
	$effect(() => {
		const n = pdfPage;

		if (isPdf) untrack(() => sidePanel.setPage(n));
	});

	// a text file opens where it was scrolled to, once its text is there
	$effect(() => {
		if (!scroller || text === null) return;

		const top = untrack(() => (sidePanel.file === file.path ? sidePanel.scroll : null));

		if (top !== null) scroller.scrollTop = top;
	});

	const ofRoot = $derived(isRootId(file.path));
	/** the store serves at most 10 MB of an attached folder's file (a 404 above): there is no copy to save, so no button promises one */
	const tooBigToSave = $derived(ofRoot && file.size > ROOT_FILE_MAX);

	/** a file of an attached folder is saved as a copy; any other opens in a new window */
	async function takeOut(): Promise<void> {
		outFailed = false;

		try {
			if (ofRoot) await saveArtifactCopy(file.path, file.name);
			else openArtifactWindow(file.path);
		} catch {
			outFailed = true;
		}
	}

	function size(bytes: number): string {
		return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
	}
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="artifact-viewer">
	<div class="flex items-center gap-2 border-b border-border px-3 py-2">
		<Button aria-label="Back to the files" onclick={onback} size="sm" variant="ghost"><ArrowLeftIcon size={16} /></Button>

		<div class="min-w-0 flex-1">
			<div class="truncate text-body-sm font-medium">{file.name}</div>

			<div class="truncate text-caption text-muted-foreground">{file.rel ?? file.path} · {size(file.size)}</div>
		</div>

		<RevealButton label={revealLabel(file.name, 'file')} open={file.path} placement="bar" />

		{#if !tooBigToSave}
		<Button aria-label={ofRoot ? 'Save a copy of the file' : 'Open the file in a new window'} data-testid="file-take-out" onclick={() => void takeOut()} size="sm" variant="ghost">
			{#if ofRoot}<DownloadSimpleIcon size={16} />{:else}<ArrowSquareOutIcon size={16} />{/if}
		</Button>
		{/if}
	</div>

	<RevealNotice />

	{#if outFailed}
		<p class="border-b border-border px-3 py-1 text-caption text-destructive" data-testid="file-take-out-failed" role="alert">{ofRoot ? 'The copy could not be saved. Try again.' : 'The file could not be opened.'}</p>
	{/if}

	{#if text !== null && !isPdf && !isDocx && viewer !== 'image'}
		<div class="flex items-center border-b border-border px-3 py-1">
			<AskFileButton name={file.name} path={file.path} {text} version={`${file.modified}:${file.size}`} />
		</div>
	{/if}

	<div bind:this={scroller} class="min-h-0 flex-1 {isPdf || isDocx ? '' : 'overflow-auto'}" onscroll={() => !isPdf && !isDocx && scroller && sidePanel.setScroll(scroller.scrollTop)}>
		{#if isPdf}
			<!-- a PDF rewritten while it is open is opened again (its marks and cards belong to the version they were made on) -->
			{#key `${file.path}|${file.modified}:${file.size}`}
				<PdfViewer
					bind:page={pdfPage}
					ask={{ dpi: clampPdfDpi(settingsStore.config.pdfDpi), name: file.name, path: file.path, size: file.size, version: `${file.modified}:${file.size}` }}
					bytes={() => bytesOf(file.path)}
				/>
			{/key}
		{:else if isDocx}
			{#key file.path}
				<AskDocxViewer {file} />
			{/key}
		{:else if viewer === 'image'}
			<AskPictureView alt={file.name} fetcher={artifactFetcher(file.path)} surface={{ from: 'image', title: file.name, version: `${file.modified}:${file.size}`, where: file.path }} url={artifactUrl(file.path)} />
		{:else if loading}
			<SkeletonText class="p-3" lineClass="h-[1.1rem]" lines={8} />
		{:else if failed}
			<div class="p-3"><LoadError back={false} onretry={() => read(file.path)} testid="file" what="this file" /></div>
		{:else if text !== null}
			<AskPanelPicture surface={{ from: 'file', title: file.name, version: `${file.modified}:${file.size}`, where: file.path }}>
				<AskTextView name={file.name} path={file.path} {text} version={`${file.modified}:${file.size}`} />
			</AskPanelPicture>
		{:else}
			<p class="p-3 text-body-sm text-muted-foreground">{#if tooBigToSave}This file is over 10 MB: open it from Finder.{:else}This file is too big or not text. {ofRoot ? 'Use the Save a copy button at the top right.' : 'Use the button at the top right to open it.'}{/if}</p>
		{/if}
	</div>
</div>
