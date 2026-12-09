<script lang="ts">
	/**
	 * THE one action button: a picture and the words, never the picture alone (a tired person reads words faster, and the visible words are
	 * the accessible name). `verb` picks the icon from the one mapping in utils/action-icons.ts; a verb with no icon shows its words only.
	 * While `busy` the icon and the words stay (give `busyLabel`, like "Restarting...") and a turning arrow spins only when motion is allowed.
	 * Colour comes from `variant` as for any Button: red only where the action is destructive, never green.
	 */
	import { Button, type ButtonProps } from '@ggml-org/llama-ui/ui/button';
	import { actionIcon, actionSpins } from '#lib/utils/action-icons.ts';

	interface Props extends Omit<ButtonProps, 'children'> {
		/** which icon: "Restart", "Stop", "Configure"... */
		verb: string;
		/** the visible words (defaults to the verb as given) */
		label?: string;
		busy?: boolean;
		busyLabel?: string;
	}

	let { busy = false, busyLabel, class: className, label, verb, ...rest }: Props = $props();

	const Icon = $derived(actionIcon(verb));
	const spin = $derived(busy && actionSpins(verb));
</script>

<Button class="max-lg:min-h-11 {className ?? ''}" size="sm" {...rest}>
	{#if Icon}<span
			aria-hidden="true"
			class="inline-flex {spin ? 'motion-safe:animate-spin' : ''}"
			data-action-icon={verb}><Icon size={16} /></span
		>{/if}{busy && busyLabel ? busyLabel : (label ?? verb)}
</Button>
