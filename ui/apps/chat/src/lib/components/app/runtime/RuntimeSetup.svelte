<script lang="ts">
	/**
	 * The container engine setup. One question per screen: why it is needed, then what it will download (and the
	 * button that agrees), then progress, then the result. It opens from Home (Systems) and from a connector that says
	 * "needs a container engine", and always has Back. Nothing is downloaded until the person presses Install.
	 */
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { engineAction, getRuntime, runtimeAct, type RuntimeAction, type RuntimeStatus } from '#lib/services/runtime.service.ts';
	import { navHistory } from '#lib/stores/nav-history.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { progressPercent, screenFor, sizeLine, type RuntimeStep } from '#lib/utils/runtime-screen.ts';
	import { resolve } from '$app/paths';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import { onDestroy, onMount } from 'svelte';

	const GIVE_UP_MS = 15_000;
	const POLL_MS = 1500;

	let status = $state<RuntimeStatus | null>(null);
	let failed = $state(false);
	let step = $state<RuntimeStep>('why');
	let working = $state(false);
	let note = $state('');
	let timer: ReturnType<typeof setInterval> | undefined;
	let giveUp: ReturnType<typeof setTimeout> | undefined;

	const screen = $derived(screenFor(status, failed, step));
	const percent = $derived(status?.progress ? progressPercent(status.progress) : null);
	const actions = $derived(status ? engineAction(status) : { canRemove: false, canStop: false });

	async function refresh() {
		const next = await getRuntime();

		if (next) {
			status = next;
			failed = false;
			clearTimeout(giveUp);
		} else if (!status) failed = true;
	}

	function load() {
		failed = false;
		clearTimeout(giveUp);
		giveUp = setTimeout(() => (failed = !status), GIVE_UP_MS); // never a skeleton for ever
		void refresh();
	}

	onMount(() => {
		load();
		timer = setInterval(() => {
			if (!status || status.state === 'starting' || status.state === 'installing') void refresh();
		}, POLL_MS);
	});
	onDestroy(() => {
		clearInterval(timer);
		clearTimeout(giveUp);
	});

	async function act(action: RuntimeAction) {
		working = true;
		note = '';

		try {
			status = (await runtimeAct(action)) ?? status;
			step = 'why';
		} catch (error) {
			note = error instanceof Error ? error.message : String(error);
		} finally {
			working = false;
			void refresh();
		}
	}

	/** Back goes to where the person came from; with nowhere to go back to, Home. */
	function back() {
		if (screen === 'size' || screen === 'remove') return void (step = 'why');

		if (navHistory.canGoBack) navHistory.back();
		else void goto(resolve(ROUTES.HOME));
	}
</script>

<div class="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-screen={screen} data-testid="runtime-page">
	<div>
		<Button class="-ml-2 max-md:min-h-11" data-testid="runtime-back" onclick={back} size="sm" variant="ghost"><ArrowLeftIcon size={16} /> Back</Button>
	</div>

	<h1 class="font-serif text-display font-normal tracking-tight">Container engine</h1>

	{#if screen === 'loading'}
		<div class="flex flex-col gap-3" data-testid="runtime-loading">
			<SkeletonBlock class="h-6 w-2/3" />

			<SkeletonBlock class="h-4 w-full" />

			<SkeletonBlock class="h-4 w-4/5" />

			<SkeletonBlock class="h-11 w-40" />
		</div>
	{:else if screen === 'error'}
		<div class="flex flex-col gap-3" data-testid="runtime-error">
			<p class="text-body">Margin could not reach its chat store, so it cannot tell what is installed.</p>

			<p class="text-body-sm text-muted-foreground">Check that the store is running, then try again.</p>

			<div><Button class="max-md:min-h-11" onclick={load}>Try again</Button></div>
		</div>
	{:else if screen === 'checking' && status}
		<div class="flex flex-col gap-3" data-testid="runtime-checking">
			<p class="text-body">{status.message}</p>

			<SkeletonBlock class="h-2 w-full" />
		</div>
	{:else if screen === 'why' && status}
		<div class="flex flex-col gap-4" data-testid="runtime-why">
			<h2 class="text-body font-medium">Margin needs a small engine to run commands safely</h2>

			<p class="text-body-sm text-muted-foreground">{status.message}</p>

			<p class="text-body-sm text-muted-foreground">It keeps the code the model runs apart from your files and apps. Chat, search and everything else work without it.</p>

			<div class="flex flex-wrap gap-2">
				{#if status.canInstall}<Button class="max-md:min-h-11" data-testid="runtime-continue" onclick={() => (step = 'size')}>Continue</Button>{/if}

				<Button class="max-md:min-h-11" disabled={working} onclick={() => act('check')} variant="outline">Check again</Button>
			</div>
		</div>
	{:else if screen === 'size' && status}
		<div class="flex flex-col gap-4" data-testid="runtime-size">
			<h2 class="text-body font-medium">Install Margin's own engine?</h2>

			<p class="text-body-sm text-muted-foreground" data-testid="runtime-size-line">{sizeLine(status.estimate)}</p>

			<p class="text-body-sm text-muted-foreground">Everything goes in one folder inside Margin's data. It needs no password, and Remove deletes it all.</p>

			<div class="flex flex-wrap gap-2">
				<Button class="max-md:min-h-11" data-testid="runtime-install" disabled={working} onclick={() => act('install')}>Install</Button>

				<Button class="max-md:min-h-11" onclick={() => (step = 'why')} variant="outline">Not now</Button>
			</div>
		</div>
	{:else if screen === 'installing' && status}
		<div class="flex flex-col gap-4" data-testid="runtime-installing">
			<h2 class="text-body font-medium">{status.progress?.label || 'Setting up'}</h2>

			<div aria-valuemax={100} aria-valuemin={0} aria-valuenow={percent ?? undefined} class="h-2 w-full overflow-hidden rounded-full bg-muted" role="progressbar">
				<div class="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none {percent === null ? 'w-1/3 animate-pulse motion-reduce:animate-none' : ''}" data-testid="runtime-bar" style:width={percent === null ? undefined : `${percent}%`}></div>
			</div>

			<p class="text-body-sm text-muted-foreground">{percent === null ? 'Working on it.' : `${percent}%`} You can leave this page. It keeps going.</p>
		</div>
	{:else if screen === 'install-failed' && status}
		<div class="flex flex-col gap-4" data-testid="runtime-install-failed">
			<h2 class="text-body font-medium">The install did not finish</h2>

			<p class="text-body-sm text-destructive">{status.error}</p>

			<p class="text-body-sm text-muted-foreground">What was already downloaded is kept, so trying again carries on where it stopped.</p>

			<div><Button class="max-md:min-h-11" disabled={working} onclick={() => act('install')}>Try again</Button></div>
		</div>
	{:else if screen === 'unsafe' && status}
		<div class="flex flex-col gap-4" data-testid="runtime-unsafe">
			<h2 class="text-body font-medium">{status.engine?.name ?? 'This engine'} is not safe to use</h2>

			<p class="text-body-sm text-destructive">{status.message}</p>

			<div class="flex flex-wrap gap-2">
				<Button class="max-md:min-h-11" disabled={working} onclick={() => act('check')} variant="outline">Check again</Button>

				{#if status.canInstall}<Button class="max-md:min-h-11" onclick={() => (step = 'size')}>Use Margin's own engine instead</Button>{/if}
			</div>
		</div>
	{:else if screen === 'missing' && status}
		<div class="flex flex-col gap-4" data-testid="runtime-missing">
			<h2 class="text-body font-medium">No container engine found</h2>

			<p class="text-body-sm text-muted-foreground">{status.message}</p>

			<div><Button class="max-md:min-h-11" disabled={working} onclick={() => act('check')}>Check again</Button></div>
		</div>
	{:else if screen === 'ready' && status}
		<div class="flex flex-col gap-4" data-testid="runtime-ready">
			<h2 class="text-body font-medium">{status.engine?.name} is ready</h2>

			<p class="text-body-sm text-muted-foreground">The sandbox and the hidden browser use it. It passed the test that keeps them away from your Mac.</p>

			<div class="flex flex-wrap gap-2">
				<Button class="max-md:min-h-11" disabled={working} onclick={() => act('check')} variant="outline">Check again</Button>

				{#if actions.canStop}<Button class="max-md:min-h-11" disabled={working} onclick={() => act('stop')} variant="outline">Stop</Button>{/if}

				{#if actions.canRemove}<Button class="max-md:min-h-11" data-testid="runtime-remove" onclick={() => (step = 'remove')} variant="ghost">Remove</Button>{/if}
			</div>
		</div>
	{:else if screen === 'remove' && status}
		<div class="flex flex-col gap-4" data-testid="runtime-remove-step">
			<h2 class="text-body font-medium">Remove Margin's own engine?</h2>

			<p class="text-body-sm text-muted-foreground">This deletes the engine and everything it downloaded. Your chats and the sandbox's work folder stay. The sandbox and hidden browser stop working until you set an engine up again.</p>

			<div class="flex flex-wrap gap-2">
				<Button class="max-md:min-h-11" data-testid="runtime-remove-confirm" disabled={working} onclick={() => act('remove')} variant="destructive">Remove</Button>

				<Button class="max-md:min-h-11" onclick={() => (step = 'why')} variant="outline">Keep it</Button>
			</div>
		</div>
	{/if}

	{#if note}<p class="text-body-sm text-destructive" data-testid="runtime-note">{note}</p>{/if}
</div>
