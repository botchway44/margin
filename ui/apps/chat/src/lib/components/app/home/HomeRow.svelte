<script lang="ts">
	/**
	 * One row of Home: an icon tile, a title over one line of detail, and one small status chip at the right end, vertically centred (on a phone with no room it wraps under the text, still right-aligned). A row with `onopen` is a
	 * single button (the whole row, at least 44px tall) that navigates to the thing's own page or chat: nothing opens or
	 * expands inside the list. A row of the control panel (Systems) has no `onopen` and keeps its buttons on the right.
	 */
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import StatusActions from '#lib/components/app/misc/StatusActions.svelte';
	import StatusDot, { type DotState } from '#lib/components/app/misc/StatusDot.svelte';
	import ProjectTile from '#lib/components/app/projects/ProjectTile.svelte';
	import { LIST_ROW_CLASS, LIST_ROW_GUTTER_CLASS, ROW_AFFORDANCE_CLASS } from '#lib/constants/css-classes.constants.ts';
	import { statusHint } from '#lib/utils/home-summary.ts';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import type { Component, Snippet } from 'svelte';

	interface Props {
		icon: Component<{ size?: number | string }>;
		/** a project's tile: its initial in a rounded square (the same tile wherever a project is named); it takes the icon's place */
		tile?: string;
		title: string;
		subtitle?: string;
		/** the title may take two lines and break inside a long word, instead of ending in ... (a file name: the whole name must stay readable) */
		wrapTitle?: boolean;
		/** the status chip shows from 768px wide up and not below (a phone gives the room to the text) */
		statusFromMd?: boolean;
		/** replaces `subtitle` with the caller's own one line (the caller says which part is cut when there is no room) */
		detail?: Snippet;
		/** the line is a reason the person must read in full (a failing part): it wraps instead of ending in ... */
		wrap?: boolean;
		/** `icon` or `dot` add a SHAPE before the words (a row that asks for it, like Connectors: colour is never the only cue) */
		status?: { text: string; tone?: 'attention' | 'quiet' | 'good' | 'bad'; starting?: boolean; hint?: string; icon?: Component<{ size?: number | string }>; dot?: DotState };
		/** a small dot before the title, e.g. an unread update */
		dot?: boolean;
		/** the row is a button that navigates */
		onopen?: () => void;
		actions?: Snippet;
		/** a small control at the row's far end that is not part of the open button (a ... menu); only on a row with `onopen` */
		trailing?: Snippet;
		/** under the row, inside its divider (buttons the row's state asks for, e.g. Approve); only on a row with `onopen` */
		below?: Snippet;
		/** extra data-* attributes on the row (e.g. which job it is) */
		data?: Record<string, string>;
		/** an address under the text, clickable (opens in the person's browser) */
		link?: { text: string; onclick: () => void };
		id?: string;
		testid?: string;
	}

	let { actions, below, data, detail, dot = false, icon: Icon, id, link, onopen, status, statusFromMd = false, subtitle = '', testid, tile, title, trailing, wrap = false, wrapTitle = false }: Props = $props();

	const tones = {
		attention: 'bg-primary/10 text-primary',
		bad: 'bg-destructive/10 text-destructive',
		good: 'bg-muted text-foreground',
		quiet: 'bg-muted text-muted-foreground'
	};
</script>

{#snippet label()}
	<span class="block min-w-0 flex-1 basis-40">
		<span class="flex w-full min-w-0 items-center gap-1.5 text-body-sm font-medium">
			{#if dot}<span class="size-1.5 shrink-0 rounded-full bg-primary"></span>{/if}

			<span class="min-w-0 {wrapTitle ? 'line-clamp-2 break-all' : 'truncate'}">{title}</span>
		</span>

		{#if detail}<span class="block text-caption text-muted-foreground">{@render detail()}</span>{:else if subtitle}<span class="block text-caption text-muted-foreground {wrap ? '' : 'truncate'}">{subtitle}</span>{/if}
	</span>
{/snippet}

{#snippet chip()}
	{#if status}
		{@const Shape = status.icon}

		<Hint class="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-caption {tones[status.tone ?? 'quiet']}" testid="row-status" text={status.hint ?? statusHint(status.text)}>{#if Shape}<Shape size={12} />{:else if status.dot}<StatusDot state={status.dot} />{/if}{status.text}</Hint>
	{/if}
{/snippet}

<div class="flex min-w-0 scroll-mt-24 {onopen && below ? 'flex-col' : 'items-start'} gap-3 border-b border-border py-1" data-testid={testid} {id} {...data}>
	{#if onopen}
		<div class="flex w-full min-w-0 items-center gap-1">
		<button class="flex min-w-0 flex-1 items-center gap-3 text-left {LIST_ROW_GUTTER_CLASS} {LIST_ROW_CLASS}" data-testid="row-open" onclick={onopen} type="button">
			{#if tile}
				<ProjectTile name={tile} />
			{:else}
				<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"><Icon size={18} /></span>
			{/if}

			<span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
				{@render label()}

				<span class="ml-auto shrink-0 {statusFromMd ? 'hidden md:flex' : 'flex'}">{@render chip()}</span>
			</span>

			<CaretRightIcon aria-hidden="true" class={ROW_AFFORDANCE_CLASS} data-testid="row-affordance" size={14} />
		</button>

		{@render trailing?.()}
		</div>

		{@render below?.()}
	{:else}
		<div class="mt-3 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
			<Icon size={18} />
		</div>

		<div class="min-w-0 flex-1 py-3" data-testid="system-card">
			<div class="flex flex-wrap items-start gap-x-3 gap-y-2">
				{@render label()}

				<StatusActions {actions} {status} />
			</div>

			{#if link}
				<button class="block max-w-full truncate text-left text-caption text-primary underline underline-offset-2" data-testid="row-link" onclick={link.onclick} type="button">{link.text}</button>
			{/if}
		</div>
	{/if}
</div>
