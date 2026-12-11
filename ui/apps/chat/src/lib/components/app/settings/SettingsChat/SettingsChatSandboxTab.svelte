<script lang="ts">
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import {
		getSandboxStatus,
		resetSandbox,
		type SandboxMode,
		type SandboxStatus,
		setSandboxMode	} from '#lib/services/sandbox-admin.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';

	interface Props {
		/** Drawn inside the phone's settings sheet. */
		inset?: boolean;
	}

	let { inset = false }: Props = $props();

	let status = $state<SandboxStatus | null>(null);
	let loadError = $state('');
	let message = $state('');
	let messageIsError = $state(false);
	let busy = $state(false);
	let confirmReset = $state(false);

	const MODES: { id: SandboxMode; label: string; note: string }[] = [
		{
			id: 'open',
			label: 'Any public website',
			note: 'The sandbox can reach the internet (pip, apt, git, downloads, APIs). Your Mac, your network and your other containers stay unreachable.'
		},
		{
			id: 'allowlist',
			label: 'Package sites only',
			note: 'Only pypi, npm, GitHub, Debian, Go and Rust package sources. Everything else is refused.'
		}
	];

	async function load() {
		loadError = '';

		try {
			status = await getSandboxStatus();
			loadError = '';
		} catch (error) {
			loadError = describeError(error);
		}
	}

	onMount(load);

	function say(text: string, isError = false) {
		message = text;
		messageIsError = isError;
	}

	async function pick(mode: SandboxMode) {
		if (!status || status.mode === mode) return;

		busy = true;
		try {
			await setSandboxMode(mode);
			say('Saved. It applies to the next command the sandbox runs.');
			await load();
		} catch (error) {
			say(describeError(error), true);
		} finally {
			busy = false;
		}
	}

	async function reset() {
		busy = true;
		confirmReset = false;
		try {
			await resetSandbox();
			say('The machine was thrown away. A fresh one starts at the next command. Files in /work stay.');
			await load();
		} catch (error) {
			say(describeError(error), true);
		} finally {
			busy = false;
		}
	}
</script>

<div in:fade={{ duration: 150 }} class={inset ? 'space-y-4 px-4 py-3' : 'space-y-4'}>
	<div>
		<h3 class="text-heading">Sandbox machine</h3>

		<p class="text-body-sm text-muted-foreground">
			A disposable Linux machine the model can install packages in and run code on. It cannot see
			your files or your Mac. It only talks to the internet through a guard that refuses private
			addresses. Turn the tools on or off in the Tools settings.
		</p>
	</div>

	<Loadable back={false} onretry={load} state={{ count: status ? 1 : 0, failed: loadError !== '', loaded: status !== null }} testid="sandbox" what="the sandbox">
		{#snippet skeleton()}<SkeletonRows count={1} rowClass="h-24 rounded-lg" />{/snippet}

{#if status}
		<div class="rounded-lg border p-3 text-body-sm">
			{#if !status.dockerUp}
				<p class="text-amber-600 dark:text-amber-400">
					Docker is not running. Start OrbStack (or Docker) and the sandbox will work.
				</p>
			{:else}
				<p>
					Machine: <strong>{status.sandbox ?? 'not created yet (made at first use)'}</strong>
					&nbsp;·&nbsp; Guard: <strong>{status.proxy ?? 'not created yet'}</strong>
				</p>
			{/if}

			<p class="mt-1 text-caption text-muted-foreground">
				Shared folder on your Mac: <span class="font-mono">{status.workFolder}</span> (it is /work
				inside)
			</p>
		</div>

		<div aria-label="Internet access of the sandbox" class="space-y-2" role="radiogroup">
			{#each MODES as m (m.id)}
				<label
					class="flex cursor-pointer gap-3 rounded-lg border p-3 {status.mode === m.id
						? 'border-primary'
						: 'border-border'}"
				>
					<input
						checked={status.mode === m.id}
						class="mt-1"
						disabled={busy}
						name="sandbox-mode"
						onchange={() => pick(m.id)}
						type="radio"
						value={m.id}
					/>

					<span class="space-y-1">
						<span class="block text-body-sm font-medium">{m.label}</span>

						<span class="block text-caption text-muted-foreground">{m.note}</span>
					</span>
				</label>
			{/each}
		</div>

		<div class="space-y-2">
			{#if confirmReset}
				<p class="text-body-sm">
					Throw the machine away and start a fresh one? Everything installed in it is lost. Files in
					/work stay.
				</p>

				<div class="flex gap-2">
					<Button disabled={busy} onclick={reset} variant="destructive">Yes, start fresh</Button>

					<Button onclick={() => (confirmReset = false)} variant="outline">Cancel</Button>
				</div>
			{:else}
				<Button disabled={busy || !status.dockerUp} onclick={() => (confirmReset = true)} variant="outline">
					Start with a fresh machine
				</Button>
			{/if}
		</div>

		{#if status.denied.length}
			<div class="space-y-1">
				<p class="text-body-sm font-medium">The guard refused lately</p>

				{#each status.denied.slice(-5) as line (line)}
					<p class="font-mono text-caption text-muted-foreground">{line}</p>
				{/each}
			</div>
		{/if}

		{#if message}
			<p class="text-body-sm {messageIsError ? 'text-destructive' : 'text-muted-foreground'}">{message}</p>
		{/if}
{/if}
	</Loadable>
</div>
