<script lang="ts">
	import * as Alert from '@ggml-org/llama-ui/ui/alert';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Eye, FileText, Info } from '@lucide/svelte';
	import MarkUpButton from '#lib/components/app/annotate/MarkUpButton.svelte';
	import { SyntaxHighlightedCode } from '#lib/components/app/index.ts';
	import { ICON_CLASS_DEFAULT, PDF_AS_IMAGES_LEGACY_CONTENT_REGEX } from '#lib/constants/index.ts';
	import { AttachmentType, MimeTypeApplication, PdfViewMode } from '#lib/enums/index.ts';
	import { deviceStore } from '#lib/stores/device.svelte.ts';
	import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import type { ChatAttachmentDisplayItem } from '#lib/types/index.ts';
	import { pdfSurface } from '#lib/utils/annotate/pdf-surface.ts';
	import { convertPDFToImage, convertPDFToText } from '#lib/utils/browser-only.ts';
	import { getLanguageFromFilename } from '#lib/utils/index.ts';
	import { type AttachmentPdfSource, attachmentPdfBytes, attachmentPdfKey, attachmentPdfSize, hasAttachmentPdf } from '#lib/utils/ask/attachment-pdf.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { clampPdfDpi, pdfPagesCappedSentence } from '#lib/utils/pdf-dpi.ts';
	import { page } from '$app/state';
	import SidebarSimpleIcon from 'phosphor-svelte/lib/SidebarSimpleIcon';

	interface Props {
		currentItem: ChatAttachmentDisplayItem | null;
		displayName: string;
		displayTextContent: string | undefined;
		hasVisionModality: boolean;
		activeModelId?: string;
	}

	let { activeModelId, currentItem, displayName, displayTextContent, hasVisionModality }: Props =
		$props();

	let pdfViewMode = $state<PdfViewMode>(PdfViewMode.PAGES);
	let pdfImages = $state<string[]>([]);
	let pdfImagesLoading = $state(false);
	let pdfImagesCapped = $state('');
	// DPI the last fresh render (or failed attempt) used; stored attachment images are shown as-is
	let pdfImagesDpi = $state<number | null>(null);
	// a failure stays on screen: the effect does not retry while an error is set at the current DPI
	let pdfImagesError = $state<string | null>(null);
	let pdfText = $state<string | null>(null);
	let pdfTextLoading = $state(false);
	let pdfTextError = $state<string | null>(null);

	let language = $derived(getLanguageFromFilename(displayName));

	// older PDFs sent as images stored a placeholder in `content`, so their text is extracted again
	let hasStoredText = $derived(
		currentItem?.attachment?.type === AttachmentType.PDF
			? !(
					currentItem.attachment.processedAsImages &&
					PDF_AS_IMAGES_LEGACY_CONTENT_REGEX.test(currentItem.attachment.content)
				)
			: !!displayTextContent
	);

	let isLoading = $derived(pdfImagesLoading || pdfTextLoading);

	// the file as the preview and the side panel both read it: the one still waiting in the box, or the stored message's copy
	const pdfSource = $derived<AttachmentPdfSource>({
		base64:
			currentItem?.attachment && 'base64Data' in currentItem.attachment ? currentItem.attachment.base64Data : undefined,
		file: currentItem?.uploadedFile?.file,
		size: currentItem?.size
	});

	const canMarkUp = $derived(hasAttachmentPdf(pdfSource));

	async function getPdfFile(): Promise<File> {
		if (!hasAttachmentPdf(pdfSource)) throw new Error('No PDF file available');

		return pdfSource.file ?? new File([await attachmentPdfBytes(pdfSource)], displayName, { type: MimeTypeApplication.PDF });
	}

	function pdfToMark() {
		return pdfSurface({
			bytes: () => attachmentPdfBytes(pdfSource),
			dpi: clampPdfDpi(settingsStore.config.pdfDpi),
			key: `chat:${displayName}:${attachmentPdfSize(pdfSource) ?? 0}`,
			kindLabel: 'a PDF in this chat',
			name: displayName || 'document.pdf'
		});
	}

	// the panel (and so words, Area and Draw) exists from 768 px; a phone has no panel to open it in
	function openInPanel() {
		const source = pdfSource;
		const size = attachmentPdfSize(source);

		document.dispatchEvent(new CustomEvent('chat-attachments-close'));
		sidePanel.openDoc({
			bytes: () => attachmentPdfBytes(source),
			chat: askTarget(chatIdOnPage(page.route.id, page.params.id)).key,
			key: attachmentPdfKey(currentItem?.id ?? '', currentItem?.attachmentIndex, size),
			kind: 'pdf',
			name: displayName || 'document.pdf',
			size
		});
	}

	async function loadPdfImages() {
		if (!currentItem) return;

		if (
			currentItem.attachment?.type === AttachmentType.PDF &&
			currentItem.attachment.images?.length
		) {
			pdfImages = currentItem.attachment.images;

			return;
		}

		const dpi = clampPdfDpi(settingsStore.config.pdfDpi);

		if (pdfImagesLoading) return;

		if (pdfImages.length > 0 && pdfImagesDpi === dpi) return;

		if (pdfImagesError && pdfImagesDpi === dpi) return;

		pdfImagesLoading = true;
		pdfImagesError = null;

		try {
			const file = await getPdfFile();

			pdfImagesCapped = '';
			pdfImages = await convertPDFToImage(file, dpi, {
				onCapped: (total, shown) => (pdfImagesCapped = pdfPagesCappedSentence(total, shown))
			});
		} catch (error) {
			pdfImagesError = error instanceof Error ? error.message : 'Failed to load PDF images';
		} finally {
			// remember the attempt even on failure, so a DPI change is the one retry
			pdfImagesDpi = dpi;
			pdfImagesLoading = false;
		}
	}

	async function loadPdfText() {
		if (pdfText !== null || pdfTextLoading || !currentItem) return;

		if (hasStoredText) {
			pdfText = displayTextContent ?? '';

			return;
		}

		if (pdfTextError) return;

		pdfTextLoading = true;

		try {
			const file = await getPdfFile();

			pdfText = await convertPDFToText(file);
		} catch (error) {
			pdfTextError = error instanceof Error ? error.message : 'Failed to extract PDF text';
		} finally {
			pdfTextLoading = false;
		}
	}

	$effect(() => {
		// reaching the DPI here re-runs the effect when the setting changes
		void settingsStore.config.pdfDpi;

		if (pdfViewMode === PdfViewMode.PAGES) {
			loadPdfImages();
		} else {
			loadPdfText();
		}
	});
</script>

<div class="mb-4 flex flex-wrap items-center justify-end gap-2">
	{#if canMarkUp && !deviceStore.isMobile}
		<!-- words, Area and Draw: the PDF opens in the side panel, where a part of it can be asked about in the chat -->
		<Button class="min-h-11 shrink-0 gap-1.5" data-testid="open-in-side-panel" onclick={openInPanel} size="sm" variant="secondary">
			<SidebarSimpleIcon aria-hidden="true" size={16} />Open in side panel
		</Button>
	{/if}

	{#if canMarkUp}
		<!-- the viewer closes first: the Mark up layer takes the whole window -->
		<MarkUpButton
			onbefore={() => document.dispatchEvent(new CustomEvent('chat-attachments-close'))}
			surface={pdfToMark}
		/>
	{/if}

	<Button
		disabled={isLoading}
		onclick={() => (pdfViewMode = PdfViewMode.TEXT)}
		size="sm"
		variant={pdfViewMode === PdfViewMode.TEXT ? 'default' : 'outline'}
	>
		{#if pdfTextLoading}
			<div
				class="mr-1 {ICON_CLASS_DEFAULT} animate-spin rounded-full border-2 border-current border-t-transparent"
			></div>
		{:else}
			<FileText class="mr-1 {ICON_CLASS_DEFAULT}" />
		{/if}
		Text
	</Button>

	<Button
		disabled={isLoading}
		onclick={() => (pdfViewMode = PdfViewMode.PAGES)}
		size="sm"
		variant={pdfViewMode === PdfViewMode.PAGES ? 'default' : 'outline'}
	>
		{#if pdfImagesLoading}
			<div
				class="mr-1 {ICON_CLASS_DEFAULT} animate-spin rounded-full border-2 border-current border-t-transparent"
			></div>
		{:else}
			<Eye class="mr-1 {ICON_CLASS_DEFAULT}" />
		{/if}
		Pages
	</Button>
</div>

{#if !hasVisionModality && activeModelId && currentItem}
	<Alert.Root class="mb-4 max-w-4xl">
		<Info class={ICON_CLASS_DEFAULT} />

		<Alert.Title>Preview only</Alert.Title>

		<Alert.Description>
			<span class="inline-flex">
				The selected model does not support vision. Only the extracted
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<span
					class="mx-1 cursor-pointer underline"
					onclick={() => (pdfViewMode = PdfViewMode.TEXT)}
				>
					text
				</span>
				will be sent to the model.
			</span>
		</Alert.Description>
	</Alert.Root>
{/if}

{#if pdfViewMode === PdfViewMode.TEXT}
	{#if pdfTextLoading}
		{@render loadingStatus('Extracting PDF text...')}
	{:else if pdfTextError}
		{@render status('Failed to extract PDF text', pdfTextError)}
	{:else if pdfText}
		<div class="px-4 pb-4">
			<SyntaxHighlightedCode class="max-w-4xl" code={pdfText} {language} maxHeight="none" />
		</div>
	{:else}
		{@render status('No text found in this PDF')}
	{/if}
{:else if pdfImagesLoading}
	{@render loadingStatus('Converting PDF to images...')}
{:else if pdfImagesError}
	{@render status('Failed to load PDF images', pdfImagesError)}
{:else if pdfImages.length > 0}
	{#each pdfImages as image, index (index)}
		<p class="mb-2 text-body-sm text-white/50">Page {index + 1}</p>

		<img
			alt="PDF Page {index + 1}"
			class="mx-auto max-w-[85vw] rounded-lg shadow-(--elevation-raised)"
			src={image}
		/>

		<div class="h-4"></div>
	{/each}

	{#if pdfImagesCapped}
		<p class="mb-2 text-body-sm text-white/50" data-testid="pdf-pages-capped">{pdfImagesCapped}</p>
	{/if}
{:else}
	{@render status('No PDF pages available')}
{/if}

{#snippet loadingStatus(message: string)}
	<div class="flex flex-1 items-center justify-center p-8">
		<div class="text-center">
			<div
				class="mx-auto mb-4 size-8 animate-spin rounded-full border-4 border-white border-t-transparent"
			></div>

			<p class="text-white/70">{message}</p>
		</div>
	</div>
{/snippet}

{#snippet status(message: string, detail?: string)}
	<div class="flex flex-1 items-center justify-center p-8">
		<div class="text-center">
			<FileText class="mx-auto mb-4 size-16 text-white/50" />

			<p class={['text-white/70', detail && 'mb-4']}>{message}</p>

			{#if detail}
				<p class="text-body-sm text-white/50">{detail}</p>
			{/if}
		</div>
	</div>
{/snippet}
