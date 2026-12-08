<script lang="ts">
	/**
	 * The ONE count badge: a number in a small pill beside a title, tab or nav item (AGENTS.md "think wholistically": never a bare number in muted text).
	 * `default` is filled with the primary colour, for what needs the person (unread, waiting on you). `quiet` is a muted fill, for a plain total
	 * (how many items a section holds). Never red: red is only for failures. Same size and shape everywhere; tabular digits and a min width keep
	 * the pill from jumping as the number changes; past 99 it reads "99+".
	 */
	import { formatCount } from './count-badge.ts';

	interface Props {
		count: number;
		tone?: 'default' | 'quiet';
		/** read by screen readers instead of the bare number, e.g. "3 unread" */
		label?: string;
		class?: string;
		'data-testid'?: string;
	}

	let { class: className = '', count, 'data-testid': testid, label, tone = 'default' }: Props = $props();
</script>

<span
	aria-label={label}
	class={[
		'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-caption font-medium tabular-nums',
		tone === 'default' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
		className
	]}
	data-testid={testid}
	data-tone={tone}
>{formatCount(count)}</span>
