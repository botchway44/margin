<script lang="ts">
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { RefreshCw } from '@lucide/svelte';
	import {
		SettingsChatDesktopSidebar,
		SettingsChatFields,
		SettingsChatImportExportTab,
		SettingsChatMobileHeader,
		SettingsChatSandboxTab,
		SettingsChatMemoryTab,
		SettingsChatSummariesTab,
		SettingsChatToolsTab,
		SettingsChatVoiceTab,
		SettingsHuggingFaceAccount,
		SettingsResetButton,
		SettingsSaveStatus,
		SettingsSignInsLink,
		SettingsUnsavedBar
	} from '#lib/components/app/settings/index.ts';
	import {
		ROUTES,
		SETTINGS_KEYS,
		SETTINGS_SECTION_SLUGS,
		settingsChatSections
	} from '#lib/constants/index.ts';
	import { appStorage } from '#lib/services/app-storage.ts';
	import { agenticMode } from '#lib/stores/agentic-mode.svelte.ts';
	import { deviceStore, modelsStore, serverStore, settingsStore, uiStore } from '#lib/stores/index.ts';
	import { settingsDraft } from '#lib/stores/settings-draft.svelte.ts';
	import { saveDraft, settingsSave } from '#lib/stores/settings-save-live.svelte.ts';
	import type { SettingsSection, SettingsSectionTitle } from '#lib/types/index.ts';
	import { isSettingShownOn } from '#lib/utils/index.ts';
	import { isExplicitKey, prepareConfigUpdate } from '#lib/utils/settings-save.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import { onDestroy, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { fade } from 'svelte/transition';
	interface Props {
		initialSection?: string;
		/** Where the phone's section tabs pin, see SettingsChatMobileHeader */
		mobileHeaderClass?: string;
		onSectionChange?: (section: SettingsSectionTitle) => void;
	}

	let { initialSection, mobileHeaderClass, onSectionChange }: Props = $props();

	const sections = $derived(settingsChatSections(agenticMode.enabled));

	let activeSlug = $derived(initialSection ?? SETTINGS_SECTION_SLUGS.GENERAL);

	let contentEl = $state<HTMLDivElement>();

	// a new section starts at its top, whether the dialog, the drawer or the page scrolls
	function scrollToTop() {
		let el: HTMLElement | null = contentEl ?? null;

		while (el) {
			const { overflowY } = getComputedStyle(el);

			if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight)
				break;

			el = el.parentElement;
		}

		(el ?? document.scrollingElement)?.scrollTo({ top: 0 });
	}

	// a typed value is saved when its field is left; a section switch or a close leaves it without a blur
	function leaveFocusedField() {
		if (document.activeElement instanceof HTMLElement && contentEl?.contains(document.activeElement)) {
			document.activeElement.blur();
		}
	}

	function handleSectionChange(section: SettingsSectionTitle) {
		leaveFocusedField();
		const found = sections.find((s) => s.title === section);

		// Connectors is a page of its own, not a tab of this one
		if (found?.slug === SETTINGS_SECTION_SLUGS.CONNECTORS) {
			void goto(resolve(ROUTES.CONNECTORS));

			return;
		}

		// the shortcuts list is a dialog of its own, read from the registry
		if (found?.slug === SETTINGS_SECTION_SLUGS.KEYBOARD) {
			uiStore.openShortcuts();

			return;
		}

		if (found && found.slug !== activeSlug) {
			activeSlug = found.slug;
			void tick().then(scrollToTop);
		}

		onSectionChange?.(section);
	}

	let currentSection = $derived(
		sections.find((section) => section.slug === activeSlug) || sections[0]
	);

	// what the fields show: the saved settings, with any edit still waiting for Save on top
	let localConfig: SettingsConfigType = $state({ ...settingsStore.config, ...settingsDraft.values });

	// a setting for another kind of device is left out
	let sectionFields = $derived(
		(currentSection.fields ?? []).filter((field) => isSettingShownOn(field, deviceStore.isMobile))
	);

	// the settings that keep an explicit Save and have an edit that is not saved
	let dirtyKeys = $derived(settingsDraft.dirty(settingsStore.config));
	let allFields = $derived(sections.flatMap((entry) => entry.fields ?? []));
	let dirtyLabels = $derived(
		dirtyKeys.map((key) => allFields.find((field) => field.key === key)?.label ?? key)
	);

	let mobileHeader: { updateCarousel: () => void } | undefined;

	let fetchInitiated = false;

	$effect(() => {
		if (serverStore.isRouterMode && currentSection.fields?.length && !fetchInitiated) {
			fetchInitiated = true;

			void modelsStore
				.fetch()
				.then(() => modelsStore.fetchRouterModels())
				.then(() => modelsStore.props.fetchModalitiesForLoadedModels())
				.then(() => modelsStore.ensureFirstModelSelected());
		}
	});

	/** Takes what the saved settings now hold (a number kept in range, a refused value put back) for every autosaved key. */
	function showSaved() {
		for (const key of Object.keys(settingsStore.config)) {
			if (!isExplicitKey(key)) localConfig[key] = settingsStore.config[key];
		}
	}

	function handleThemeChange(newTheme: string) {
		// saved the moment it is picked, like every autosaved setting; the settings store's saveConfig applies the
		// colour mode (one source for theme)
		void settingsSave.change(SETTINGS_KEYS.THEME, newTheme);
		showSaved();
	}

	function handleConfigChange(key: string, value: string | boolean) {
		localConfig[key] = value;

		// an edit that keeps an explicit Save waits for it (the bar), and survives closing Settings
		if (isExplicitKey(key)) {
			settingsDraft.edit(key, value);

			return;
		}

		// everything else is saved the moment it is changed
		void settingsSave.change(key, value);

		// the discover coupling and the kept-in-range number show at once
		const prepared = prepareConfigUpdate(key, value, allFields);

		if (prepared.ok) Object.assign(localConfig, prepared.updates);

		showSaved();
	}

	function handleReset() {
		settingsDraft.discard();
		localConfig = { ...settingsStore.config };
		mobileHeader?.updateCarousel();
	}

	function handleDiscard() {
		settingsDraft.discard();
		localConfig = { ...settingsStore.config };
	}

	async function handleSave() {
		leaveFocusedField();
		await saveDraft();
		localConfig = { ...settingsStore.config, ...settingsDraft.values };
	}

	// closing Settings keeps an unsaved edit (it is in the draft), and says so
	onDestroy(() => {
		if (settingsDraft.dirty(settingsStore.config).length > 0) {
			toast.info('Unsaved settings changes are kept. Open Settings to save or discard them.');
		}
	});

	export function reset() {
		localConfig = { ...settingsStore.config, ...settingsDraft.values };
	}
</script>

<div in:fade={{ duration: 150 }} class="mx-auto flex size-full flex-col">
	<div class="flex flex-1 flex-col md:flex-row md:gap-4">
		<SettingsChatDesktopSidebar
			isActive={(section: SettingsSection) => section.slug === activeSlug}
			onSectionChange={handleSectionChange}
			{sections}
		/>

		<SettingsChatMobileHeader
			bind:this={mobileHeader}
			class={mobileHeaderClass}
			isActive={(section: SettingsSection) => section.slug === activeSlug}
			onSectionChange={handleSectionChange}
			{sections}
		/>

		<div bind:this={contentEl} class="mx-auto w-full min-w-0 max-w-2xl px-4 flex-1 md:mt-4">
			<!-- the one fixed spot a change says it was saved: top of the pane, in view while the controls are -->
			<SettingsSaveStatus class="sticky top-2 z-30 -mb-9 md:top-0" />

			<div class="space-y-6 pt-3">
				<div class="grid">
					{#if currentSection.slug === SETTINGS_SECTION_SLUGS.TOOLS}
						<SettingsChatToolsTab />
					{:else if currentSection.slug === SETTINGS_SECTION_SLUGS.IMPORT_EXPORT}
						<SettingsChatImportExportTab />
					{:else if currentSection.slug === SETTINGS_SECTION_SLUGS.SUMMARIES}
						<SettingsChatSummariesTab />
					{:else if currentSection.slug === SETTINGS_SECTION_SLUGS.MEMORY && currentSection.fields}
						<SettingsChatMemoryTab
							fields={sectionFields}
							{localConfig}
							onConfigChange={handleConfigChange}
						/>
					{:else if currentSection.slug === SETTINGS_SECTION_SLUGS.SANDBOX}
						<SettingsChatSandboxTab />
					{:else if currentSection.slug === SETTINGS_SECTION_SLUGS.VOICE && currentSection.fields}
						<SettingsChatVoiceTab
							fields={sectionFields}
							{localConfig}
							onConfigChange={handleConfigChange}
						/>
					{:else if currentSection.fields}
						<div class="space-y-6">
							<SettingsChatFields
								{dirtyKeys}
								fields={sectionFields}
								{localConfig}
								onConfigChange={handleConfigChange}
								onThemeChange={handleThemeChange}
							/>

							{#if currentSection.slug === SETTINGS_SECTION_SLUGS.GENERAL}
								<SettingsHuggingFaceAccount />

								<SettingsSignInsLink />

								<div class="flex justify-end gap-2">
									<SettingsResetButton onReset={handleReset} />

									<Button onclick={() => window.location.reload()} variant="outline">
										<RefreshCw class="size-icon-md" />
										Reload app
									</Button>
								</div>
							{/if}
						</div>
					{/if}
				</div>

				<div class="mt-8 border-t border-border/30 pt-6 pb-6">
					<p class="text-caption text-muted-foreground">
						{appStorage.persistent ? 'Saved on this computer' : 'Not saved: the chat store is not running'}
					</p>
				</div>
			</div>

			<SettingsUnsavedBar labels={dirtyLabels} onDiscard={handleDiscard} onSave={() => void handleSave()} />
		</div>
	</div>
</div>
