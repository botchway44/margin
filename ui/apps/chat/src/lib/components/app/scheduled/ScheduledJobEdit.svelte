<script lang="ts">
	import { describeError } from '#lib/services/store-error.ts';
	/**
	 * The person edits a scheduled task: a wide dialog with four tabs (Instructions, Schedule, Access, Updates) and the name on top.
	 * Saving sends only what changed. A change the store covers with its fingerprint voids the approval: the dialog says so before
	 * saving, and afterwards the job page shows Approve / Deny (this never approves anything).
	 */
	import AccessTab from './AccessTab.svelte';
	import { REPORT_CHOICES } from './ScheduledJobActions.ts';
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import { Input } from '@ggml-org/llama-ui/ui/input';
	import * as Tabs from '@ggml-org/llama-ui/ui/tabs';
	import { Textarea } from '@ggml-org/llama-ui/ui/textarea';
	import { updateJob } from '#lib/services/schedule.service.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
	import {
		changeSummary,
		changedFields,
		describeSchedule,
		draftOf,
		MAX_NAME,
		MAX_PROMPT,
		nextRunLine,
		pickerToSchedule,
		scheduleToPicker,
		validateSchedule,
		WEEKDAY_NAMES,
		type PickerKind
	} from '#lib/utils/schedule-edit.ts';
	import { type JobRow, when } from '#lib/utils/schedule-tool.ts';
	import { untrack } from 'svelte';

	let { job, open = $bindable(false), onsaved }: { job: JobRow; open: boolean; onsaved: (job: JobRow, kind: 'settings' | 'approval' | 'none') => void } = $props();

	const PRESETS: { value: PickerKind; label: string }[] = [
		{ label: 'Every few minutes', value: 'minutes' },
		{ label: 'Every few hours', value: 'hours' },
		{ label: 'Every day', value: 'daily' },
		{ label: 'Weekdays', value: 'weekdays' },
		{ label: 'Once a week', value: 'weekly' },
		{ label: 'Once a day, when idle', value: 'idle' },
		{ label: 'Custom', value: 'custom' }
	];

	let tab = $state('instructions');
	let draft = $state(untrack(() => draftOf(job)));
	let picker = $state(untrack(() => scheduleToPicker(job.schedule)));
	let saving = $state(false);
	let saveError = $state('');
	let confirmClose = $state(false);

	// each time the dialog opens it starts from the job as it is now (untracked: the 5-second refresh must not wipe typing)
	$effect(() => {
		if (!open) return;

		untrack(() => {
			draft = draftOf(job);
			picker = scheduleToPicker(job.schedule);
			tab = 'instructions';
			saveError = '';
			void connectorsStore.refresh();
			sidePanel.cover();
		});

		return () => untrack(() => sidePanel.uncover());
	});

	function setPicker() {
		draft.schedule = pickerToSchedule(picker);
	}

	const fields = $derived(changedFields(job, draft));
	const kind = $derived(changeSummary(job, fields));
	const scheduleError = $derived(validateSchedule(draft.schedule));
	const promptError = $derived(!draft.prompt.trim() ? 'The instructions are empty.' : draft.prompt.length > MAX_PROMPT ? `The instructions are longer than ${MAX_PROMPT} characters.` : '');
	const blocked = $derived(Boolean(scheduleError && 'schedule' in fields) || Boolean(promptError));
	const nextLine = $derived(nextRunLine(draft.schedule, when));

	function ask(value: boolean) {
		if (value) {
			open = true;

			return;
		}

		if (kind === 'none' || saving) open = false;
		else confirmClose = true;
	}

	async function save() {
		if (kind === 'none' || blocked) return;

		saving = true;
		saveError = '';

		try {
			const saved = await updateJob(job.id, fields);

			open = false;
			onsaved(saved, kind);
		} catch (error) {
			saveError = describeError(error);
		} finally {
			saving = false;
		}
	}
</script>

<Dialog.Root {open} onOpenChange={ask}>
	<Dialog.Content class="flex max-h-[100dvh] flex-col gap-0 p-0 md:max-h-[90dvh] md:w-[calc(100vw-4rem)]! md:max-w-3xl!" data-testid="job-edit-dialog" onEscapeKeydown={(event) => { if (kind !== 'none') { event.preventDefault(); confirmClose = true; } }}>
		<Dialog.Header class="gap-3 border-b border-border/40 p-5">
			<Dialog.Title class="text-title">Edit task</Dialog.Title>

			<Dialog.Description class="sr-only">Change the instructions, schedule, access or notifications of this scheduled task.</Dialog.Description>

			<label class="flex flex-col gap-1 text-body-sm">
				Name

				<Input bind:value={draft.name} data-testid="edit-name" disabled={Boolean(job.system)} maxlength={MAX_NAME} />
			</label>
		</Dialog.Header>

		<Tabs.Root bind:value={tab} class="flex min-h-0 flex-1 flex-col gap-0">
			<Tabs.List class="mx-5 mt-3 max-w-full overflow-x-auto" variant="line">
				<Tabs.Trigger data-testid="tab-instructions" value="instructions">Instructions</Tabs.Trigger>

				<Tabs.Trigger data-testid="tab-schedule" value="schedule">Schedule</Tabs.Trigger>

				{#if job.system !== 'consolidate'}<Tabs.Trigger data-testid="tab-access" value="access">Access</Tabs.Trigger>{/if}

				<Tabs.Trigger data-testid="tab-updates" value="updates">Updates</Tabs.Trigger>
			</Tabs.List>

			<div class="min-h-0 flex-1 overflow-y-auto p-5">
				<Tabs.Content value="instructions">
					<label class="flex flex-col gap-2 text-body-sm">
						What should this task do each time it runs?

						<Textarea bind:value={draft.prompt} class="min-h-64 text-body-sm" data-testid="edit-prompt" readonly={Boolean(job.system)} />

					{#if job.system}<p class="text-caption text-muted-foreground" data-testid="edit-built-in">This task is built in, so its wording is fixed. {job.system === 'consolidate' ? 'You can change how often it runs. It reads only the notes and progress files of your recent chats, so there is nothing to grant.' : 'You can change how often it runs and what it may read.'}</p>{/if}
					</label>

					<p class="mt-1 flex justify-between text-caption {promptError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="edit-prompt-count">
						<span>{promptError}</span>

						<span>{draft.prompt.length} / {MAX_PROMPT}</span>
					</p>
				</Tabs.Content>

				<Tabs.Content class="flex flex-col gap-5" value="schedule">
					<label class="flex flex-col gap-2 text-body-sm">
						How often?

						<select
							bind:value={picker.kind}
							class="w-full rounded-lg border border-border bg-background px-3 py-2 text-body-sm"
							data-testid="edit-preset"
							onchange={() => {
								if (picker.kind === 'custom' && !picker.cron.trim()) picker.cron = draft.schedule;

								setPicker();
							}}
						>
							{#each PRESETS as preset (preset.value)}<option value={preset.value}>{preset.label}</option>{/each}
						</select>
					</label>

					{#if picker.kind === 'minutes' || picker.kind === 'hours'}
						<label class="flex flex-col gap-2 text-body-sm">
							Every how many {picker.kind}?

							<Input bind:value={picker.n} class="w-32" data-testid="edit-every" min="1" oninput={setPicker} type="number" />
						</label>
					{:else if picker.kind === 'custom'}
						<label class="flex flex-col gap-2 text-body-sm">
							Schedule text (cron, like 0 9 * * 1-5)

							<Input bind:value={picker.cron} data-testid="edit-cron" oninput={setPicker} />
						</label>
					{:else if picker.kind !== 'idle'}
						{#if picker.kind === 'weekly'}
							<label class="flex flex-col gap-2 text-body-sm">
								On which day?

								<select bind:value={picker.day} class="w-full rounded-lg border border-border bg-background px-3 py-2 text-body-sm md:w-56" data-testid="edit-day" onchange={setPicker}>
									{#each WEEKDAY_NAMES as day, index (day)}<option value={index}>{day}</option>{/each}
								</select>
							</label>
						{/if}

						<label class="flex flex-col gap-2 text-body-sm">
							At what time?

							<Input bind:value={picker.time} class="w-40" data-testid="edit-time" oninput={setPicker} type="time" />
						</label>
					{/if}

					<div class="rounded-lg bg-muted p-3 text-body-sm" data-testid="edit-schedule-preview">
						{#if scheduleError}
							<p class="text-destructive" data-testid="edit-schedule-error">{scheduleError}</p>
						{:else}
							<p>{describeSchedule(draft.schedule)}</p>

							{#if nextLine}<p class="text-muted-foreground" data-testid="edit-next-run">{nextLine}</p>{/if}
						{/if}
					</div>
				</Tabs.Content>

				<Tabs.Content value="access">
					<AccessTab bind:access={draft.access} connectors={connectorsStore.list} error={connectorsStore.error} loaded={connectorsStore.loaded} onretry={() => void connectorsStore.refresh()} />
				</Tabs.Content>

				<Tabs.Content value="updates">
					<label class="flex flex-col gap-2 text-body-sm">
						When should this task tell you?

						<select bind:value={draft.report} class="w-full rounded-lg border border-border bg-background px-3 py-2 text-body-sm" data-testid="edit-report">
							{#each REPORT_CHOICES as choice (choice.value)}<option value={choice.value}>{choice.label}</option>{/each}
						</select>
					</label>
				</Tabs.Content>
			</div>
		</Tabs.Root>

		<div class="flex flex-col gap-3 border-t border-border/40 p-5">
			{#if kind === 'approval'}
				<p class="text-body-sm" data-testid="edit-reapprove-note">Saving changes means you will approve this task again before it runs.</p>
			{:else if kind === 'settings'}
				<p class="text-body-sm text-muted-foreground" data-testid="edit-settings-note">This only changes a setting. The task stays approved.</p>
			{/if}

			{#if saveError}<p class="text-body-sm text-destructive" data-testid="edit-error" role="alert">{saveError}</p>{/if}

			<div class="flex justify-end gap-2">
				<Button class="max-md:min-h-11" data-testid="edit-cancel" onclick={() => ask(false)} variant="outline">Cancel</Button>

				<Button class="max-md:min-h-11" data-testid="edit-save" disabled={kind === 'none' || blocked || saving} onclick={save}>{saving ? 'Saving...' : 'Save changes'}</Button>
			</div>
		</div>
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={confirmClose}>
	<AlertDialog.Content data-testid="edit-discard-confirm">
		<AlertDialog.Header>
			<AlertDialog.Title>Discard your changes?</AlertDialog.Title>

			<AlertDialog.Description>What you changed here is not saved.</AlertDialog.Description>
		</AlertDialog.Header>

		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep editing</AlertDialog.Cancel>

			<AlertDialog.Action
				onclick={() => {
					confirmClose = false;
					open = false;
				}}
			>
				Discard
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
