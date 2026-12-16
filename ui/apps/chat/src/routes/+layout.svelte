<script lang="ts">
	import '../app.css';
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import MarkUpHost from '#lib/components/app/annotate/MarkUpHost.svelte';
	import GoogleSignInHost from '#lib/components/app/connectors/GoogleSignInHost.svelte';
	import FolderGoneDialog from '#lib/components/app/folder/FolderGoneDialog.svelte';
	import {
		DialogConfirmation,
		DialogConversationSelection,
		DialogImportConversationPreview,
		DialogImportConversationsResult,
		DialogSettingsImportPreview,
		DialogShortcuts,
		DropImportOverlay,
		GlassKey,
		MenuIcon,
		SidebarNavigation
	} from '#lib/components/app/index.ts';
	import TitleBar from '#lib/components/app/misc/TitleBar.svelte';
	import UpdatesPill from '#lib/components/app/misc/UpdatesPill.svelte';
	import SidePanel from '#lib/components/app/side-panel/SidePanel.svelte';
	import { PwaMetaTags, PwaRefreshAlert } from '#lib/components/pwa/index.ts';
	import {
		BOX_BORDER,
		CHAT_FORM_CHROME_FADE_MS,
		FAVICON_PATHS,
		FAVICON_SELECTORS,
		HEADERS,
		NEW_CHAT_TAB_ID,
		ROUTES,
		SETTINGS_KEYS,
		TOOLTIP_DELAY_DURATION
	} from '#lib/constants/index.ts';
	import { useDropImport } from '#lib/hooks/use-drop-import.svelte.ts';
	import { usePwa } from '#lib/hooks/use-pwa.svelte.ts';
	import { useSidebarReveal } from '#lib/hooks/use-sidebar-reveal.svelte.ts';
	import { askAboutSelection } from '#lib/services/ask.service.ts';
	import { askWebWords } from '#lib/services/ask-browser.service.ts';
	import { pinWebPayload } from '#lib/services/pin-hand.service.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { checkStoreBuild } from '#lib/services/store-stale.ts';
	import { handleShortcutKeydown, onShortcut } from '#lib/shortcuts.ts';
	import { startHuggingFace } from '#lib/stores/huggingface.svelte.ts';
	import {
		chatStore,
		conversationsStore,
		deviceStore,
		mcpStore,
		modelsStore,
		serverStore,
		settingsStore,
		tabsStore,
		uiStore,
		versionStore
	} from '#lib/stores/index.ts';
	import { initStores } from '#lib/stores/init.ts';
	import { navHistory } from '#lib/stores/nav-history.svelte.ts';
	import { panelMenu } from '#lib/stores/panel-menu.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { resolveTabTarget, resolveWindowCloseTab } from '#lib/utils/chat-tabs.ts';
	import { hapticTap } from '#lib/utils/index.ts';
	import { goto, syncLinkHistoryMode } from '#lib/utils/navigation.ts';
	import { runPageRef } from '#lib/utils/run-page.ts';
	import { serverUrl } from '#lib/utils/server-config.ts';
	import { browser } from '$app/env';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { mode, ModeWatcher } from 'mode-watcher';
	import { untrack } from 'svelte';
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';
	import { Toaster } from 'svelte-sonner';

	let { children } = $props();

	// migrations and store startup, ordered explicitly instead of import side effects
	void initStores();

	// the desktop app (macOS) has no native title bar: the page draws its own (TitleBar.svelte)
	const hasTitlebar = browser && window.desktop?.titlebar === true;

	if (hasTitlebar) document.documentElement.setAttribute('data-titlebar', '');

	let innerHeight = $state<number | undefined>();
	let innerWidth = $state(browser ? window.innerWidth : 0);

	let showBuildVersion = $derived(
		settingsStore.config[SETTINGS_KEYS.SHOW_BUILD_VERSION] as boolean
	);

	// the side panel's Runs tab exists only on a scheduled run's own chat: decided from the route and the chat it shows
	$effect(() => {
		const id = page.params.id;
		const chat = conversationsStore.conversations.find((c) => c.id === id) ?? (conversationsStore.activeConversation?.id === id ? conversationsStore.activeConversation : undefined);

		// the chat's own panel first (it clears the Runs tab of the chat left), then this chat's Runs tab, and only then the browser's openChat below
		sidePanel.showingChat(askTarget(chatIdOnPage(page.route.id, page.params.id)).key);
		sidePanel.setRun(runPageRef(page.route.id, page.params.id, chat));
	});

	// Keep the hook object intact: destructuring would read its getters once and freeze them
	const pwa = usePwa();

	function updateFavicon() {
		const dark = deviceStore.systemTheme.isDark;

		let icoLink = document.querySelector(FAVICON_SELECTORS.ICO_48X48) as HTMLLinkElement | null;

		if (icoLink) {
			icoLink.href = dark ? FAVICON_PATHS.ICO_DARK : FAVICON_PATHS.ICO_LIGHT;
		}

		let svgLink = document.querySelector(FAVICON_SELECTORS.SVG_ANY) as HTMLLinkElement | null;

		if (svgLink) {
			svgLink.href = dark ? FAVICON_PATHS.SVG_DARK : FAVICON_PATHS.SVG_LIGHT;
		}
	}

	function navigateToTab(direction: -1 | 1) {
		// only makes sense with conversation tabs enabled
		if (!settingsStore.config.conversationTabs) return;

		const openTabs = tabsStore.openTabs;

		if (openTabs.length === 0) return;

		const activeId = page.params.id ?? NEW_CHAT_TAB_ID;
		const idx = openTabs.indexOf(activeId);
		// active tab not in list (e.g. a non-chat route): start from an edge
		const targetIdx =
			idx === -1
				? direction === 1
					? 0
					: openTabs.length - 1
				: (idx + direction + openTabs.length) % openTabs.length;

		void tabsStore.activate(openTabs[targetIdx]);
	}

	function navigateToConversation(direction: -1 | 1) {
		const allConvs = conversationsStore.conversations;

		if (allConvs.length === 0) return;

		const currentId = page.params.id;

		if (!currentId) {
			goto(RouterService.chat(allConvs[direction === 1 ? 0 : allConvs.length - 1].id));

			return;
		}

		const idx = allConvs.findIndex((c) => c.id === currentId);

		if (idx === -1) return;

		const targetIdx = idx + direction;

		if (targetIdx >= 0 && targetIdx < allConvs.length) {
			goto(RouterService.chat(allConvs[targetIdx].id));
		} else {
			conversationsStore.openNewChat();
		}
	}

	// the phone's menu key: opening the sidebar lands with a haptic tap, as a native drawer does
	function toggleSidebar() {
		if (!uiStore.isSidebarExpanded) hapticTap();

		uiStore.isSidebarExpanded = !uiStore.isSidebarExpanded;
	}

	const sidebarReveal = useSidebarReveal();

	const isRevealed = $derived(uiStore.isSidebarExpanded || sidebarReveal.dragOffset !== null);

	// phone only: the page slides aside by the sidebar's width, or follows the finger mid-drag
	const revealTransform = $derived.by(() => {
		if (!deviceStore.isMobile) return undefined;

		if (sidebarReveal.dragOffset !== null)
			return `translate3d(${sidebarReveal.dragOffset}px, 0, 0)`;

		return uiStore.isSidebarExpanded ? 'translateX(var(--sidebar-reveal))' : undefined;
	});

	// Global drag-and-drop import (works on any route)
	const dropImport = useDropImport();

	// Global keyboard shortcuts: the registry (constants/shortcut-registry.ts) names every key; this window listens for them all
	// once, and each component binds the ones it can act on. These are the ones that need no component of their own.
	function handleKeydown(event: KeyboardEvent) {
		handleShortcutKeydown(event, deviceStore.isApplePlatform);
	}

	/** The chat the page shows, else nothing: the active conversation stays set after leaving its page. */
	function shownChatId(): string | undefined {
		return page.route.id === ROUTES.CHAT ? page.params.id : undefined;
	}

	onMount(() => {
		const unbind = [
			onShortcut('go-back', () => navHistory.back()),
			onShortcut('go-forward', () => navHistory.forward()),
			onShortcut('go-connectors', () => void goto(resolve(ROUTES.CONNECTORS))),
			onShortcut('go-signins', () => void goto(resolve(ROUTES.SIGNINS))),
			onShortcut('prev-chat', () => navigateToConversation(-1)),
			onShortcut('next-chat', () => navigateToConversation(1)),
			onShortcut('prev-tab', () => navigateToTab(-1)),
			onShortcut('next-tab', () => navigateToTab(1)),
			onShortcut('close-tab', () => {
				// close-tab only makes sense with conversation tabs enabled
				if (!settingsStore.config.conversationTabs) return false;

				const activeId = resolveTabTarget(page);

				if (activeId) void tabsStore.close(activeId, true);
			}),
			// the browser's own close key: closes the tab, and with none to close leaves the window's own close alone;
			// the tab strip is hidden on a phone, where the key keeps closing the window
			onShortcut('close-window', () => {
				if (!settingsStore.config.conversationTabs || deviceStore.isMobile) return false;

				const tabId = resolveWindowCloseTab(page, tabsStore.openTabs);

				if (!tabId) return false;

				void tabsStore.close(tabId, true);
			}),
			onShortcut('pin-chat', () => {
				const id = shownChatId();

				if (!id) return false;

				void conversationsStore.toggleConversationPin(id);
			}),
			onShortcut('edit-chat', () => {
				const id = shownChatId();

				if (!id) return false;

				uiStore.openConversationRename(id);
			}),
			onShortcut('export-chat', () => {
				const id = shownChatId();

				if (!id) return false;

				void conversationsStore.downloadConversation(id);
			}),
			onShortcut('toggle-panel', () => sidePanel.toggle()),
			onShortcut('panel-files', () => sidePanel.show('files')),
			onShortcut('panel-browser', () => sidePanel.browserTab()),
			onShortcut('panel-new-browser', () => sidePanel.newBrowserTab()),
			onShortcut('panel-board', () => {
				if (sidePanel.boardChat === null || deviceStore.isMobile) return false;

				sidePanel.openBoard();
			}),
			onShortcut('panel-views', () => {
				sidePanel.open();
				panelMenu.toggle('views');
			}),
			onShortcut('panel-tasks', () => sidePanel.show('tasks')),
			onShortcut('panel-context', () => sidePanel.show('context')),
			onShortcut('panel-logs', () => sidePanel.show('logs')),
			// the Runs tab exists only on a scheduled run's own chat
			onShortcut('panel-runs', () => {
				if (!sidePanel.runRef) return false;

				sidePanel.show('runs');
			}),
			onShortcut('shortcuts-help', () => {
				uiStore.isShortcutsOpen = !uiStore.isShortcutsOpen;
			})
		];

		return () => unbind.forEach((off) => off());
	});

	function checkApiKey() {
		const apiKey = settingsStore.config.apiKey;

		// Without a stored key there is nothing to re-validate here; the keyless
		// 401 case is handled by validateApiKey() at navigation time, and the
		// reload below must never fire in a keyless loop.
		if (!apiKey || apiKey.trim() === '') {
			return;
		}

		untrack(() => {
			if (
				(page.route.id === ROUTES.START ||
					page.route.id === ROUTES.CHAT ||
					page.route.id === ROUTES.MODELS) &&
				page.status !== 401 &&
				page.status !== 403
			) {
				const headers: Record<string, string> = {
					'Content-Type': 'application/json',
					[HEADERS.AUTHORIZATION]: `${HEADERS.BEARER}${apiKey.trim()}`
				};

				fetch(serverUrl('/props'), { headers })
					.then((response) => {
						if (response.status === 401 || response.status === 403) {
							window.location.reload();
						}
					})
					.catch((e) => {
						console.error('Error checking API key:', e);
					});
			}
		});
	}

	onMount(() => {
		updateFavicon();

		// the model opened a page in the app browser: show it in the side panel (never in a separate window)
		window.desktop?.onShowBrowserPanel?.(() => sidePanel.show('browser'));
		// the person chose "Pin Selected Words" in the browser's right-click menu (desktop/browser/pin-words.js)
		window.desktop?.onPinWords?.((words) => void pinWebPayload(words));
		// the person chose Ask About Selection (Shift+Cmd+A) in the desktop menu, which a focused page cannot swallow: the same handler as the key (services/ask.service.ts)
		window.desktop?.onAskShortcut?.(() => void askAboutSelection());
		// words selected on the live browser page (the right-click item, or the same key with the page focused): checked again, then a card (services/ask-browser.service.ts)
		window.desktop?.onAskWords?.((words) => void askWebWords(words));

		startHuggingFace();
		void checkStoreBuild(); // so a 400 from a store older than this app can be explained

		// snapshot of every backend running stream on first load, populates the sidebar spinners
		// so the user sees each conv that has a live inference, even ones not opened yet
		void chatStore.syncRemoteRunningStreams();
	});

	// refresh that snapshot when the tab returns to the foreground, a stream may have advanced
	// or ended while it was hidden. snapshot only, no polling
	function handleVisibilityChange() {
		if (document.visibilityState !== 'visible') return;

		void chatStore.syncRemoteRunningStreams();
	}

	$effect(() => {
		void deviceStore.systemTheme.isDark;

		updateFavicon();
	});

	// the chat that is open: what the person does in the app browser (a download he starts) belongs to it; a new chat that is not started yet has none (desktop/browser/controller.js)
	$effect(() => {
		const chat = conversationsStore.activeConversation?.id ?? null;

		void window.desktop?.browser?.run('openChat', { chat })?.catch(() => undefined);
	});

	// an installed app replaces history on link clicks too, see #lib/utils/navigation.ts
	$effect(() => {
		void deviceStore.isStandalone;

		syncLinkHistoryMode();
	});

	// Initialize server properties on app load (run once)
	$effect(() => {
		// Only fetch if we don't already have props
		if (!serverStore.props) {
			untrack(() => {
				serverStore.fetch();
			});
		}
	});

	// Sync settings when server props are loaded
	$effect(() => {
		const serverProps = serverStore.props;

		if (serverProps) {
			untrack(() => {
				settingsStore.syncWithServerDefaults();
			});
		}
	});

	// Inject custom CSS at runtime through an attachment on the head style node, which reruns when
	// the setting changes; textContent keeps the value as text, never parsed as HTML
	function customCss(node: HTMLStyleElement) {
		node.textContent = (settingsStore.config.customCss as string | undefined) ?? '';
	}

	// Fetch router models when in router mode (for status and modalities)
	// Wait for models to be loaded first, run only once
	let routerModelsFetched = false;

	$effect(() => {
		const isRouter = serverStore.isRouterMode;
		const modelsCount = modelsStore.models.length;

		// Only fetch router models once when we have models loaded and in router mode
		if (isRouter && modelsCount > 0 && !routerModelsFetched) {
			routerModelsFetched = true;

			untrack(() => {
				modelsStore.fetchRouterModels();
			});
		}
	});

	// Live model status and load progress via the /models/sse feed (router mode)
	$effect(() => {
		if (!browser) return;

		if (!serverStore.isRouterMode) return;

		untrack(() => {
			modelsStore.status.subscribe();
		});

		return () => {
			modelsStore.status.unsubscribe();
		};
	});

	// Background MCP server health checks on app load.
	// Health-check every configured server with a URL - including disabled ones -
	// so the MCP servers dialog can display health metadata for servers that are
	// currently turned off. Disabled servers never get promoted to active
	// connections (see runHealthCheck), so their tools/prompts/resources stay
	// out of the chat-side stores.
	// Only IDLE servers are checked; already-resolved (SUCCESS / ERROR) servers
	// keep their existing state, so adding or removing a server does not flash
	// every other card back through skeleton state.
	$effect(() => {
		if (!browser) return;

		// Enable MCP off: no server is checked or connected, open connections close
		if (!mcpStore.isFeatureEnabled) {
			untrack(() => void mcpStore.shutdown());

			return;
		}

		const mcpServers = mcpStore.getServers();
		const serversWithUrls = mcpServers.filter((s) => s.url.trim());

		if (serversWithUrls.length > 0) {
			untrack(() => {
				// Run health checks in background (don't await)
				mcpStore.runHealthChecksForServers(serversWithUrls, true).catch((error) => {
					console.warn('[layout] MCP health checks failed:', error);
				});
			});
		}
	});

	// Monitor API key changes and redirect to error page if removed or changed when required
	$effect(() => {
		checkApiKey();
	});
</script>

<svelte:head>
	{#if settingsStore.config.customCss}
		<style {@attach customCss}></style>
	{/if}

	<PwaMetaTags />
</svelte:head>

<svelte:window bind:innerHeight bind:innerWidth onkeydown={handleKeydown} />
<svelte:document
	ondragenter={dropImport.dragHandlers.dragenter}
	ondragleave={dropImport.dragHandlers.dragleave}
	ondragover={dropImport.dragHandlers.dragover}
	ondrop={dropImport.dragHandlers.drop}
	onvisibilitychange={handleVisibilityChange}
/>

<Tooltip.Provider delayDuration={TOOLTIP_DELAY_DURATION}>
	<MarkUpHost />

	{#if hasTitlebar}
		<TitleBar />
	{/if}

	<!-- clip, not hide: the page slid aside for the phone sidebar must not widen the document,
		 or iOS pans it sideways and leaves it stuck there -->
	<!-- desktop: the shell is exactly one viewport tall and never scrolls; the page column below is the
		 one scroller (a phone keeps the document scroll, its bars are fixed to the screen)
		 md:relative on the shell and the page column: an absolutely placed child (the Home cards' previews) with no
		 positioned ancestor escapes both overflow clips and made the DOCUMENT 74px taller than the window -->
	<div class="flex flex-col overflow-x-clip md:relative md:h-(--app-h) md:flex-row md:overflow-hidden">
		<SidebarNavigation />

		<UpdatesPill />

		<!-- min-w-0 lets the chat column shrink below its content width, so wide
		     code blocks and tables scroll inside their own containers instead of
		     stretching the page into a horizontal scrollbar -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			style:transform={revealTransform}
			class={[
				'min-w-0 flex-1 md:relative md:h-(--app-h) md:overflow-y-auto md:overscroll-contain',
				deviceStore.isMobile && 'relative z-10 bg-background',
				// the installed iOS app sizes the locked, slid page to the screen less its status bar,
				// so it reaches down by that much more; locked, it cannot scroll by it
				deviceStore.isMobile &&
					(sidebarReveal.isRevealed ? 'min-h-[calc(100dvh+var(--safe-area-top))]' : 'min-h-dvh'),
				deviceStore.isMobile &&
					sidebarReveal.dragOffset === null &&
					'transition-transform duration-300 ease-sheet',
				// slid aside: nothing inside scrolls or takes a tap, which lands on the page itself and
				// closes the sidebar; forced on every descendant, as the fixed bars opt back into events
				sidebarReveal.isRevealed && 'touch-none [&_*]:pointer-events-none!'
			]}
			data-app-scroll
			data-testid="app-main"
			onclickcapture={sidebarReveal.handleClickCapture}
			onpointercancel={sidebarReveal.handlePointerUp}
			onpointerdown={sidebarReveal.handlePointerDown}
			onpointermove={sidebarReveal.handlePointerMove}
			onpointerup={sidebarReveal.handlePointerUp}
			ontransitionend={sidebarReveal.handleTransitionEnd}
		>
			<!-- the installed app's status bar sits over the page: what scrolls under it fades out;
			     the expanded chat form keeps clear of the bar itself -->
			{#if deviceStore.isMobile && !uiStore.isComposerExpanded}
				<div
					transition:fade={{ duration: CHAT_FORM_CHROME_FADE_MS }}
					aria-hidden="true"
					class="status-bar-fade sidebar-reveal-pin-top pointer-events-none fixed inset-x-0 top-0 z-20"
				></div>

				{#if deviceStore.isIOSSafari}
					<div
						aria-hidden="true"
						class="status-bar-edge sidebar-reveal-pin-top fixed inset-x-0 top-0 z-20"
					></div>

					<!-- under the chat form, which keeps its taps where the two overlap -->
					<div
						aria-hidden="true"
						class="screen-bottom-edge sidebar-reveal-pin-bottom fixed inset-x-0 bottom-0 z-6"
					></div>
				{/if}

				<!-- over the content, under the chat form (see its wrapper in ChatScreen) -->
				<div
					aria-hidden="true"
					class="screen-bottom-fade sidebar-reveal-pin-bottom pointer-events-none fixed inset-x-0 bottom-0 z-5"
				></div>
			{/if}

			<!-- the phone sidebar sits under the page, so its toggle rides on the page; it steps
			     aside while the expanded chat form covers the screen -->
			{#if deviceStore.isMobile && page.route.id !== ROUTES.SEARCH && !uiStore.isComposerExpanded}
				<div transition:fade={{ duration: CHAT_FORM_CHROME_FADE_MS }}>
					<GlassKey
						class="sidebar-reveal-pin-top fixed top-(--corner-control-top) left-4 z-30"
						icon={MenuIcon}
						label={uiStore.isSidebarExpanded ? 'Collapse navigation' : 'Expand navigation'}
						onclick={toggleSidebar}
					/>
				</div>
			{/if}

			{@render children?.()}
		</div>

		{#if !deviceStore.isMobile}
			<SidePanel />
		{/if}

		<!-- frames the slid page as a rounded card; its corners are masked in the sidebar tint -->
		{#if deviceStore.isMobile}
			<!-- a soft shadow cast on the sidebar beside the slid page, so the two read apart. It lies
			     above the frame below: the frame paints a band of the sidebar's tint around the page
			     to round its corners, which would cut the shadow's inner part off at a hard edge. An
			     outer shadow paints only outside its own rounded shape, so the page stays clear -->
			<div
				style:transform={revealTransform}
				aria-hidden="true"
				class={[
					'pointer-events-none fixed inset-0 z-25 rounded-[2.5rem]',
					'shadow-[-0.5rem_0_2rem_-0.25rem_rgb(0_0_0/0.12)] dark:shadow-[-0.5rem_0_2rem_-0.25rem_rgb(0_0_0/0.45)]',
					sidebarReveal.dragOffset === null &&
						'transition-[transform,opacity] duration-300 ease-sheet',
					isRevealed
						? 'opacity-100'
						: 'opacity-0 [transition-delay:0ms,150ms] [transition-duration:300ms,150ms]'
				]}
			></div>

			<div
				style:transform={revealTransform}
				aria-hidden="true"
				class={[
					'pointer-events-none fixed inset-0 z-20 overflow-hidden',
					sidebarReveal.dragOffset === null &&
						'transition-[transform,opacity] duration-300 ease-sheet',
					// on close the corners hold until the page is nearly home, then fade
					isRevealed
						? 'opacity-100'
						: 'opacity-0 [transition-delay:0ms,150ms] [transition-duration:300ms,150ms]'
				]}
			>
				<div
					class="absolute inset-0 rounded-[2.5rem] shadow-[0_0_0_2.5rem_var(--sidebar-reveal-bg)] {BOX_BORDER}"
				></div>
			</div>
		{/if}
	</div>

	<ModeWatcher />

	<!-- Toasts go to the top: top right on a desktop (owner 2026-12-11), top centre on a phone, where the bottom holds the composer and the tab bar and they sit under the title strip. Buttons are touch size below lg. -->
	<Toaster
		closeButton
		mobileOffset={{ top: 112 }}
		position={deviceStore.isMobile ? 'top-center' : 'top-right'}
		richColors
		style="--width: 480px"
		theme={mode.current}
		toastOptions={{ classes: { actionButton: 'min-h-11 min-w-11 lg:min-h-0 lg:min-w-0', cancelButton: 'min-h-11 min-w-11 lg:min-h-0 lg:min-w-0' } }}
	/>

	<FolderGoneDialog />

	<GoogleSignInHost />

	{#if dropImport.isDragOver}
		<DropImportOverlay />
	{/if}

	<DialogConversationSelection
		bind:open={dropImport.ui.showSelection}
		conversations={dropImport.ui.availableConversations}
		messageCountMap={dropImport.ui.selectionMessageCountMap}
		mode="import"
		onCancel={dropImport.cancelSelection}
		onConfirm={dropImport.handleSelectionConfirm}
	/>

	<DialogShortcuts />

	<DialogSettingsImportPreview
		bind:open={dropImport.ui.showSettingsPreview}
		diff={dropImport.ui.settingsDiff}
		onCancel={dropImport.cancelSettingsImport}
		onConfirm={dropImport.confirmSettingsImport}
	/>

	<DialogImportConversationPreview
		bind:open={dropImport.ui.showPreview}
		messages={dropImport.ui.previewData?.messages}
		onCancel={dropImport.cancelPreview}
		onConfirm={dropImport.confirmImportSingle}
	/>

	<DialogConfirmation
		bind:open={dropImport.ui.showOpenImported}
		cancelText="Not now"
		confirmText="Open"
		description={dropImport.ui.openImported?.alreadyInLibrary
			? `"${dropImport.ui.openImported.conv.name}" was already in your library. Open it now?`
			: `"${dropImport.ui.openImported?.conv.name ?? ''}" is now in your library. Open it now?`}
		onCancel={dropImport.cancelOpenImported}
		onConfirm={dropImport.confirmOpenImported}
		title={dropImport.ui.openImported?.alreadyInLibrary
			? 'Already in your library'
			: 'Conversation imported'}
	/>

	<DialogImportConversationsResult
		bind:open={dropImport.ui.showOpenBulk}
		conversations={dropImport.ui.importedConversations}
		messageCountMap={dropImport.ui.bulkMessageCountMap}
		onClose={dropImport.cancelBulk}
		onOpen={dropImport.openConversation}
	/>

	<!-- a debug tool, kept with the tests and loaded on demand, so it stays out of the production bundle -->
	{#if import.meta.env.DEV && import.meta.env.VITE_DEBUG}
		{#await import('../../tests/debug/ViewportProbe.svelte') then { default: ViewportProbe }}
			<ViewportProbe />
		{/await}
	{/if}
</Tooltip.Provider>

<!-- PWA update prompt + version -->
<div class="fixed right-4 bottom-4 z-9999 flex flex-col items-end gap-1">
	{#if showBuildVersion && versionStore.build}
		<span class="text-caption-sm tabular-nums text-muted-foreground">{versionStore.build}</span>
	{/if}

	<PwaRefreshAlert needRefresh={pwa.needRefresh} updateServiceWorker={pwa.updateServiceWorker} />
</div>
