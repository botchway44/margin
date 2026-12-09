<script lang="ts">
	/** Step 3 (docs/plans/annotate.md 4.2): which pages go. ONE decision: a tick per page that has marks. Shown only when more than one page has marks. */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { ANNOTATE_PDF_DEFAULT_PAGES } from '#lib/constants/annotate.constants.ts';
	import { approxTokens } from '#lib/utils/annotate/pdf-pages.ts';
	import PaperPlaneTiltIcon from 'phosphor-svelte/lib/PaperPlaneTiltIcon';

	interface Props {
		/** pages with marks, with how many */
		pages: { page: number; marks: number }[];
		ticked: number[];
		sending: boolean;
		onticks: (pages: number[]) => void;
		onsend: () => void;
		onback: () => void;
	}

	let { onback, onsend, onticks, pages, sending, ticked }: Props = $props();

	function toggle(page: number) {
		onticks(ticked.includes(page) ? ticked.filter((p) => p !== page) : [...ticked, page]);
	}
</script>

<div
	aria-label="Which pages to send"
	class="absolute inset-0 z-20 flex items-end justify-center bg-background/80 sm:items-center"
	data-testid="markup-picker"
	role="dialog"
>
	<div class="w-full max-w-md rounded-t-2xl border border-border bg-background p-4 shadow-(--elevation-raised) sm:rounded-2xl">
		<h2 class="text-body font-medium">Which pages go to the model?</h2>

		<p class="mt-1 text-body-sm text-muted-foreground">
			Each page you tick goes as one picture, with its marks.
			{#if pages.length > ANNOTATE_PDF_DEFAULT_PAGES}
				More than {ANNOTATE_PDF_DEFAULT_PAGES} pages is a lot to read: about {approxTokens(ticked.length).toLocaleString()} tokens for {ticked.length}.
			{/if}
		</p>

		<ul class="mt-3 space-y-1">
			{#each pages as p (p.page)}
				<li>
					<label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-muted">
						<input
							checked={ticked.includes(p.page)}
							class="size-5"
							data-testid="markup-pick-{p.page}"
							onchange={() => toggle(p.page)}
							type="checkbox"
						/>

						<span class="text-body-sm">Page {p.page} ({p.marks} {p.marks === 1 ? 'mark' : 'marks'})</span>
					</label>
				</li>
			{/each}
		</ul>

		<div class="mt-4 flex gap-2">
			<Button class="min-h-11 flex-1" data-testid="markup-picker-back" onclick={onback} size="sm" variant="ghost">Back to marking</Button>

			<Button
				class="min-h-11 flex-1 gap-1.5"
				data-testid="markup-picker-send"
				disabled={ticked.length === 0 || sending}
				onclick={onsend}
				size="sm"
			>
				<PaperPlaneTiltIcon size={16} />{sending ? 'Preparing...' : `Send ${ticked.length} ${ticked.length === 1 ? 'page' : 'pages'}`}
			</Button>
		</div>
	</div>
</div>
