<script lang="ts">
	/** A project's tile: a rounded square with its initial. The same tile wherever a project is named (the shape says "project", never the colour alone). */
	import { projectInitial } from '#lib/utils/project-label.ts';

	interface Props {
		/** the project's name: its first letter is shown */
		name: string;
		/** `md` is a list row's tile, `sm` a header's or the sidebar's */
		size?: 'md' | 'sm';
	}

	let { name, size = 'md' }: Props = $props();
</script>

<span aria-hidden="true" class="flex shrink-0 items-center justify-center rounded-lg bg-primary font-medium text-primary-foreground {size === 'md' ? 'size-9 text-body-sm' : 'size-6 text-caption'}" data-testid="project-tile">{projectInitial(name)}</span>
