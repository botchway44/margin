<script lang="ts">
	/** One file the assistant made, shown in full: a picture as itself, text as text (nothing in it can run). */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import MarkUpButton from '#lib/components/app/annotate/MarkUpButton.svelte';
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
	import { type ArtifactRow, artifactUrl } from '#lib/services/home.service.ts';
	import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { bytesFromUrl, pdfSurface } from '#lib/utils/annotate/pdf-surface.ts';
	import { revealLabel } from '#lib/utils/files-path.ts';
	import { clampPdfDpi } from '#lib/utils/pdf-dpi.ts';
	import { LOAD_TIMEOUT_MS } from '#lib/utils/store-timeout.ts';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import ArrowSquareOutIcon from 'phosphor-svelte/lib/ArrowSquareOutIcon';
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
	// a PDF is read page by page (PdfViewer); this is the page on screen, so Mark up opens on it
	// (it starts where the chat left it: the panel keeps it per chat)
	let pdfPage = $state(untrack(() => sidePanel.page ?? 1));
	let scroller = $state<HTMLDivElement>();
	const isPdf = $derived(file.name.toLowerCase().endsWith('.pdf'));
	// a Word file is read by its own viewer (bytes, not text: read as text it is a zip's junk)
	const isDocx = $derived(file.name.toLowerCase().endsWith('.docx'));

	function read(path: string) {
		text = null;
		failed = false;
		loading = true;

		void fetch(artifactUrl(path), { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) })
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

		if (file.kind === 'image' || file.size > 1024 * 1024 || isPdf || isDocx) {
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

		{#if isPdf}
			<MarkUpButton
				surface={() =>
					pdfSurface({
						bytes: () => bytesFromUrl(artifactUrl(file.path)),
						dpi: clampPdfDpi(settingsStore.config.pdfDpi),
						key: `file:${file.path}`,
						kindLabel: 'a file in Margin',
						name: file.name,
						source: file.path,
						startPage: pdfPage
					})}
				variant="ghost"
			/>
		{:else if file.kind === 'image'}
			<MarkUpButton image={{ kindLabel: 'a file in Margin', name: file.name, source: file.path, url: artifactUrl(file.path) }} variant="ghost" />
		{/if}

		<RevealButton label={revealLabel(file.name, 'file')} open={file.path} placement="bar" />

		<Button aria-label="Open the file in a new window" onclick={() => window.open(artifactUrl(file.path), '_blank', 'noopener')} size="sm" variant="ghost"><ArrowSquareOutIcon size={16} /></Button>
	</div>

	<RevealNotice />

	{#if text !== null && !isPdf && !isDocx && file.kind !== 'image'}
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
					bytes={() => bytesFromUrl(artifactUrl(file.path))}
					markKey={`pdf:file:${file.path}`}
				/>
			{/key}
		{:else if isDocx}
			{#key file.path}
				<AskDocxViewer {file} />
			{/key}
		{:else if file.kind === 'image'}
			<AskPictureView alt={file.name} surface={{ from: 'image', title: file.name, version: `${file.modified}:${file.size}`, where: file.path }} url={artifactUrl(file.path)} />
		{:else if loading}
			<SkeletonText class="p-3" lineClass="h-[1.1rem]" lines={8} />
		{:else if failed}
			<div class="p-3"><LoadError back={false} onretry={() => read(file.path)} testid="file" what="this file" /></div>
		{:else if text !== null}
			<AskPanelPicture surface={{ from: 'file', title: file.name, version: `${file.modified}:${file.size}`, where: file.path }}>
				<AskTextView name={file.name} path={file.path} {text} version={`${file.modified}:${file.size}`} />
			</AskPanelPicture>
		{:else}
			<p class="p-3 text-body-sm text-muted-foreground">This file is too big or not text. Use the button at the top right to open it.</p>
		{/if}
	</div>
</div>
