<script lang="ts">
	/**
	 * "Use this model" on a model's own page (docs/plans/change-model.md 3.6). One question before it starts (Switch or Cancel), then the Margin app restarts the chat
	 * model with this one; the window shows its loading screen and comes back to Home, where one line says how it ended. If the new model does not start, Margin goes back to
	 * the old one by itself. The page never writes a file and never restarts anything: it asks the app, and the store (which holds the real checks) can refuse with a sentence.
	 * Outside the Margin app (the page opened in a browser) nothing can restart the model, so the page says where to change it instead of showing a button that does nothing.
	 */
	import DialogConfirmation from '#lib/components/app/dialogs/DialogConfirmation.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import { canSwitchModel, switchModel } from '#lib/services/model-switch.service.ts';
	import { modelSwitch } from '#lib/stores/model-switch.svelte.ts';
	import { canAskNow, switchConfirmWords } from '#lib/utils/model-switch.ts';
	import { onMount } from 'svelte';

	interface Props {
		/** the fit band the store gave this model ('good' | 'tight' | 'too-big'), when it has one */
		band?: string;
		/** the name of the model in use now */
		current: string;
		id: string;
		label: string;
		/** a plain reason this model cannot be used right now (in use, not checked): the button is then disabled and the sentence says why */
		reason?: string;
		/** the page was opened with ?use=1 (the chooser's "is ready" screen): ask the question once the page has what it needs */
		autoAsk?: boolean;
	}

	let { autoAsk = false, band, current, id, label, reason = '' }: Props = $props();

	let asking = $state(false);
	let busy = $state(false);
	let problem = $state('');

	const inApp = canSwitchModel();
	const changing = $derived(modelSwitch.data?.switch?.state === 'pending');
	const tooBig = $derived(band === 'too-big');

	onMount(() => {
		void modelSwitch.refresh().then(() => {
			// the same disabled reasons as the button: in use, not checked, too big, a change already under way all leave it as it is, with the sentence that says why
			if (autoAsk && canAskNow({ busy, changing, inApp, reason, tooBig })) void ask();
		});
	});

	async function ask() {
		problem = '';
		await modelSwitch.refresh(); // is a reply being written right now? The confirm says so before it stops one
		asking = true;
	}

	async function use() {
		asking = false;
		busy = true;
		problem = (await switchModel(id)) ?? '';
		busy = false; // only reached when the change was refused or went back: a change that worked replaces this page
	}
</script>

<div class="flex flex-col items-start gap-2" data-testid="model-use">
	{#if !inApp}
		<p class="text-body-sm text-muted-foreground" data-testid="model-use-browser">Change the model from the Margin app.</p>
	{:else}
		<ActionButton {busy} busyLabel="Switching..." data-testid="model-use-button" disabled={busy || changing || tooBig || reason !== ''} onclick={() => void ask()} variant="default" verb="Use this model" />

		{#if reason}<p class="text-body-sm text-muted-foreground" data-testid="model-use-blocked">{reason}</p>{:else if tooBig}<p class="text-body-sm text-muted-foreground" data-testid="model-use-blocked">This model needs more memory than this Mac has.</p>{/if}

		{#if changing}<p class="text-body-sm text-muted-foreground" data-testid="model-use-pending">Margin is already changing the model.</p>{/if}

		{#if problem}<p class="text-body-sm text-destructive" data-testid="model-use-problem" role="alert">{problem}</p>{/if}

		<DialogConfirmation confirmText="Switch" description={switchConfirmWords({ band, current, label, replying: modelSwitch.data?.replying ?? false })} onCancel={() => (asking = false)} onConfirm={() => void use()} bind:open={asking} title="Use {label}?" />
	{/if}
</div>
