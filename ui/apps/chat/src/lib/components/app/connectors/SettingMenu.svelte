<script lang="ts">
	/**
	 * ONE tool or group setting: a button with the picture and the words of the current setting ("Needs approval") that opens the three choices,
	 * each a picture, a label and one short line. `value` null is a group whose tools differ ("Mixed"). The trigger is at least 44px tall on touch.
	 */
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import { SETTING_ICONS } from './setting-icons.ts';
	import { isSetting, type PermissionSetting, SETTING_WORDS, settingChoices } from '#lib/utils/connector-permissions.ts';
	import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';

	interface Props {
		value: PermissionSetting | null;
		/** what the setting is for, read out ("Read-only tools", "search_issues") */
		what: string;
		onchange: (next: PermissionSetting) => void;
		disabled?: boolean;
		/** the trigger fills its row (a phone) */
		full?: boolean;
		testid: string;
		/** a change that is approved in the desktop approval window each time: no Always allow in the menu (the store refuses it too) */
		noAllow?: boolean;
		/** a different short line for a setting where the generic one is not true (the signed-in browser is refused, not left out of a list) */
		lines?: Partial<Record<PermissionSetting, string>>;
	}

	let { disabled = false, full = false, lines = {}, noAllow = false, onchange, testid, value, what }: Props = $props();

	const choices = $derived(settingChoices(noAllow));

	const Icon = $derived(SETTING_ICONS[value ?? 'mixed']);
	const label = $derived(value === null ? 'Mixed' : SETTING_WORDS[value].label);
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger
		aria-label="{what}: {label}. Change"
		class="flex min-h-11 shrink-0 items-center gap-2 rounded-md border border-border px-3 text-body-sm hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 lg:min-h-8 {full ? 'w-full justify-between' : ''}"
		{disabled}
		data-no-allow={noAllow}
		data-setting={value ?? 'mixed'}
		data-testid={testid}
	>
		<span class="flex items-center gap-2"><Icon size={16} weight="bold" /><span class="whitespace-nowrap">{label}</span></span>

		<CaretDownIcon size={14} weight="bold" />
	</DropdownMenu.Trigger>

	<DropdownMenu.Content align="end" class="min-w-64">
		<DropdownMenu.RadioGroup onValueChange={(next) => {
			if (isSetting(next)) onchange(next);
		}} value={value ?? ''}>
			{#each choices as setting (setting)}
				{@const Option = SETTING_ICONS[setting]}

				<DropdownMenu.RadioItem class="min-h-11 lg:min-h-9" data-testid="{testid}-{setting}" value={setting}>
					<Option size={16} weight="bold" />

					<span class="flex flex-col"><span>{SETTING_WORDS[setting].label}</span><span class="text-caption text-muted-foreground">{lines[setting] ?? SETTING_WORDS[setting].line}</span></span>
				</DropdownMenu.RadioItem>
			{/each}
		</DropdownMenu.RadioGroup>
	</DropdownMenu.Content>
</DropdownMenu.Root>
