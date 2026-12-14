<script lang="ts">
	/**
	 * Whether the assistant may use the signed-in browser, in three levels with the same three settings as a connector's tools (Blocked, Needs approval,
	 * Always allow): READING pages as you, ACTING as you (opening, clicking, typing) and RUNNING CODE as you (its own level: Acting as you never covers
	 * it, and turning it to Always allow asks in plain words first). Kept by the chat store under one source id and shared with the approval card in a
	 * chat; each level covers every site. A scheduled job still needs the browser in its own Access tab: these are ceilings and never give a job anything.
	 */
	import DamagedReset from '#lib/components/app/connectors/DamagedReset.svelte';
	import SettingMenu from '#lib/components/app/connectors/SettingMenu.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import SignedInCodeConfirm from './SignedInCodeConfirm.svelte';
	import { getPermissions, putPermissions } from '#lib/services/connector-permissions.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
	import type { PermissionGroup, PermissionSetting, PermissionsDetail } from '#lib/utils/connector-permissions.ts';
	import { Switch } from '@ggml-org/llama-ui/ui/switch';
	import { CODE_TOOL, EVERYTHING_SWITCH_LABEL, EVERYTHING_SWITCH_LINE, SIGNED_IN_SOURCE } from '#lib/utils/signed-in-access.ts';
	import { onMount } from 'svelte';

	const JOBS = 'Jobs that have it in their Access tab use it without asking.';
	/** `code` is the level of one tool (running code), the others are the store's two groups */
	type Level = { key: 'reads' | 'changes' | 'code'; group?: PermissionGroup; title: string; line: string; lines: Partial<Record<PermissionSetting, string>> };
	const LEVELS: Level[] = [
		{
			group: 'reads',
			key: 'reads',
			line: 'Look at a page you are signed in to, as you.',
			lines: { allow: 'Reads your signed-in pages without asking.', ask: `Asks you each time in a chat. ${JOBS}`, blocked: 'Refused, in chats and in jobs.' },
			title: 'Reading'
		},
		{
			group: 'changes',
			key: 'changes',
			line: 'Open pages, click and type as you.',
			lines: { allow: 'Opens, clicks and types as you without asking.', ask: `Asks you each time in a chat. ${JOBS}`, blocked: 'Refused, in chats and in jobs.' },
			title: 'Acting as you'
		},
		{
			key: 'code',
			line: 'Run its own code in a page, as you. It can read and send anything you can. Changing this ends every "Allow for this chat".',
			lines: { allow: 'Runs code as you on any site without asking.', ask: `Asks you each time in a chat. ${JOBS}`, blocked: 'Refused, in chats and in jobs. Also refused while Reading or Acting as you is Blocked.' },
			title: 'Running code as you'
		}
	];

	const valueOf = (level: Level): PermissionSetting | null => {
		if (!detail) return null;

		if (detail.damaged) return 'blocked';

		return level.group ? detail.groups[level.group].setting : (detail.tools.find((t) => t.name === CODE_TOOL)?.setting ?? 'ask');
	};

	/** "Always allow" for running code waits here for the person's "Turn on" (nothing is saved before it) */
	let confirming = $state(false);

	let detail = $state<PermissionsDetail | null>(null);
	let loaded = $state(false);
	let error = $state('');
	let saving = $state(false);
	let note = $state('');
	let noteIsError = $state(false);

	async function load(): Promise<void> {
		try {
			detail = await getPermissions(SIGNED_IN_SOURCE);
			error = '';
		} catch (failure) {
			error = describeError(failure);
		} finally {
			loaded = true;
		}
	}

	async function setEverything(next: boolean): Promise<void> {
		saving = true;

		try {
			detail = await putPermissions(SIGNED_IN_SOURCE, { everything: next });
			note = 'Saved.';
			noteIsError = false;
			void connectorPermissions.refresh();
		} catch (failure) {
			note = describeError(failure);
			noteIsError = true;
		} finally {
			saving = false;
		}
	}

	function choose(level: Level, next: PermissionSetting): void {
		if (level.key === 'code' && next === 'allow') {
			confirming = true;

			return;
		}

		void save(level, next);
	}

	async function save(level: Level, next: PermissionSetting): Promise<void> {
		saving = true;

		try {
			detail = await putPermissions(SIGNED_IN_SOURCE, level.group ? { groups: { [level.group]: next } } : { tools: { [CODE_TOOL]: next } });
			note = 'Saved.';
			noteIsError = false;
			void connectorPermissions.refresh();
		} catch (failure) {
			note = describeError(failure);
			noteIsError = true;
		} finally {
			saving = false;
		}
	}

	onMount(() => void load());
</script>

<section class="flex flex-col gap-3 border-b border-border pb-4" data-testid="signedin-access">
	<Loadable onretry={load} state={{ count: detail === null ? 0 : 1, failed: error !== '' && detail === null, loaded }} testid="signedin-access" what="the signed-in browser setting">
		{#snippet skeleton()}
			<SkeletonBlock class="h-24 w-full" />
		{/snippet}

		{#if detail}
			<h2 class="text-body-sm font-medium">Assistant access</h2>

			{#if detail.damaged}
				<DamagedReset id={SIGNED_IN_SOURCE} onreset={() => void load()} text={detail.damagedText} />
			{/if}

			{#if detail.canEverything}
				<div class="flex items-center justify-between gap-3" data-testid="signedin-access-everything">
					<div class="min-w-0">
						<h3 class="text-body-sm" id="signedin-everything-label">{EVERYTHING_SWITCH_LABEL}</h3>

						<p class="text-caption text-muted-foreground" data-testid="signedin-access-everything-line">{EVERYTHING_SWITCH_LINE}</p>
					</div>

					<Switch aria-labelledby="signedin-everything-label" checked={detail.everything} data-testid="signedin-access-everything-switch" disabled={saving || detail.damaged} onCheckedChange={(next) => void setEverything(next)} />
				</div>
			{/if}

			{#each LEVELS as level (level.key)}
				<div class="flex flex-wrap items-center justify-between gap-3" data-testid="signedin-access-{level.key}">
					<div class="min-w-0">
						<h3 class="text-body-sm">{level.title}</h3>

						<p class="text-caption text-muted-foreground" data-testid="signedin-access-line">{level.line} Every site.</p>
					</div>

					<div class="max-md:w-full">
						<SettingMenu disabled={saving || detail.damaged} full={true} lines={level.lines} onchange={(next) => choose(level, next)} testid="signedin-access-{level.key}-setting" value={valueOf(level)} what="The assistant: {level.title.toLowerCase()} in the signed-in browser" />
					</div>
				</div>
			{/each}

			<SignedInCodeConfirm
				onCancel={() => (confirming = false)}
				onConfirm={() => {
					confirming = false;
					void save(LEVELS[2], 'allow');
				}}
				open={confirming}
			/>

			{#if note}
				<p class="text-caption {noteIsError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="signedin-access-note" role={noteIsError ? 'alert' : 'status'}>{note}</p>
			{/if}
		{/if}
	</Loadable>
</section>
