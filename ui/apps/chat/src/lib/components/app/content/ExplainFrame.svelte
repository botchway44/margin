<script lang="ts">
	/**
	 * An interactive drawing the model wrote, in a locked box. The page is tested in a hidden copy of the box first
	 * (explain/preflight.ts), repaired at most twice (explain/settle.ts), and only then shown. If it never passes, a plain
	 * card says so and offers the code as text. Everything about the box is in explain/sandbox.ts.
	 */
	import SkeletonBlock from '../misc/SkeletonBlock.svelte';
	import { mountFrame } from '#lib/explain/mount-frame.ts';
	import { forgetOutcome, outcomeFor, pageKey } from '#lib/explain/outcomes.ts';
	import { runPreflight } from '#lib/explain/preflight.ts';
	import { plainReason } from '#lib/explain/reason.ts';
	import { buildSrcdoc } from '#lib/explain/sandbox.ts';
	import { MAX_REPAIRS, settle } from '#lib/explain/settle.ts';
	import { askForRepair } from '#lib/services/explain-repair.service.ts';
	import { mode } from 'mode-watcher';
	import { onMount } from 'svelte';

	interface Props {
		/** The whole message the drawing is in (its words go to the model if a repair is needed). */
		context: string;
		/** True when the message streamed in this view: a broken drawing is repaired at once. Otherwise it shows its fallback with Try again. */
		live: boolean;
		source: string;
	}

	let { context, live, source }: Props = $props();

	let phase = $state<'checking' | 'failed' | 'shown'>('checking');
	// how many corrected pages the model has been asked for so far
	let tries = $state(0);
	let shownSource = $state('');
	let failure = $state('');
	let collateral = $state(false);
	let showCode = $state(false);
	let root = $state<HTMLDivElement>();
	let frameHost = $state<HTMLDivElement>();
	const dark = $derived(mode.current === 'dark');

	function start(repairs: boolean) {
		const width = root?.clientWidth || 600;
		const key = pageKey(source);

		phase = 'checking';
		tries = 0;
		collateral = false;

		const outcome = outcomeFor(key, () =>
			settle({
				ask: (error) => (repairs ? askForRepair(context, error) : Promise.resolve(null)),
				onState: (state) => {
					if (state !== 'checking') tries = Number(state.slice('repairing:'.length));
				},
				source,
				test: (page) => runPreflight(page, { dark, width })
			})
		);

		void outcome.then((result) => {
			if (result.ok) {
				shownSource = result.source;
				phase = 'shown';
			} else {
				failure = result.error;
				phase = 'failed';
			}
		});
	}

	// Try again / Redraw: forget the result and run the whole path again, now with the model's help
	function again() {
		forgetOutcome(pageKey(source));
		start(true);
	}

	onMount(() => start(live));

	// The visible box: made by the same factory as the hidden one. It re-opens when the colour mode changes.
	$effect(() => {
		if (phase !== 'shown' || !frameHost) return;

		const built = buildSrcdoc(shownSource, { dark });

		if (!built.ok) {
			failure = built.reason;
			phase = 'failed';

			return;
		}

		return mountFrame(frameHost, built.srcdoc, {
			isAlive: () => Boolean(root?.isConnected),
			onFrozen: (other) => {
				collateral = other;
				failure = 'The drawing stopped responding.';
				phase = 'failed';
			}
		});
	});
</script>

<div
	bind:this={root}
	class="explain-box border-border bg-background overflow-hidden rounded-xl border"
	data-phase={phase}
	data-testid="explain-box"
>
	{#if phase === 'checking'}
		<div class="flex flex-col gap-3 p-4" data-testid="explain-checking" data-tries={tries}>
			<p class="text-muted-foreground text-body-sm" role="status">
				{tries > 0 ? `Fixing this drawing (try ${tries} of ${MAX_REPAIRS})` : 'Checking this drawing'}
			</p>

			<SkeletonBlock class="h-24 w-full" />
		</div>
	{:else if phase === 'failed'}
		<div class="flex flex-col gap-3 p-4" data-testid="explain-fallback">
			<p class="text-foreground text-body-sm font-medium">I couldn't draw this.</p>

			<p class="text-muted-foreground text-body-sm" data-testid="explain-reason">
				{collateral ? 'Another drawing froze, so this one was stopped too.' : plainReason(failure)}
			</p>

			<div class="flex flex-wrap gap-2">
				{#if collateral || !live}
					<button
						class="border-border hover:bg-muted inline-flex min-h-11 items-center rounded-lg border px-4 text-body-sm"
						data-testid="explain-retry"
						onclick={again}
						type="button"
					>
						{collateral ? 'Redraw' : 'Try again'}
					</button>
				{/if}

				<button
					aria-expanded={showCode}
					class="border-border hover:bg-muted inline-flex min-h-11 items-center rounded-lg border px-4 text-body-sm"
					data-testid="explain-view-code"
					onclick={() => (showCode = !showCode)}
					type="button"
				>
					{showCode ? 'Hide the code' : 'View the code'}
				</button>
			</div>

			{#if showCode}
				<div class="flex flex-col gap-1" data-testid="explain-error">
					<p class="text-foreground text-caption font-medium">Error</p>

					<p class="text-muted-foreground text-caption break-words">{failure}</p>
				</div>

				<pre
					class="bg-muted max-h-80 overflow-auto rounded-lg p-3 text-caption whitespace-pre-wrap"
					data-testid="explain-code">{source}</pre>
			{/if}
		</div>
	{:else}
		<div bind:this={frameHost} data-testid="explain-host"></div>

		<p class="text-muted-foreground border-border !my-0 border-t px-3 py-1.5 text-caption">
			Made by the model. It runs only in this box.
		</p>
	{/if}
</div>
