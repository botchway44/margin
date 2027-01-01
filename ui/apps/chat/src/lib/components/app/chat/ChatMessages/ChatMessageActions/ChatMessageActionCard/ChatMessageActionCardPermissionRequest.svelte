<script lang="ts">
	import { Button, buttonVariants } from '@ggml-org/llama-ui/ui/button';
	import * as ButtonGroup from '@ggml-org/llama-ui/ui/button-group';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import { cn } from '@ggml-org/llama-ui/utils';
	import { ChevronDown, ShieldQuestion } from '@lucide/svelte';
	import { ChatMessageActionCard } from '#lib/components/app/index.ts';
	import SignedInCodeConfirm from '#lib/components/app/signins/SignedInCodeConfirm.svelte';
	import { TOOL_SERVER_LABELS } from '#lib/constants/index.ts';
	import { BuiltInTool, ToolPermissionDecision, ToolSource } from '#lib/enums/index.ts';
	import { toolsStore } from '#lib/stores/index.ts';
	import type { OutsideRequest } from '#lib/types/agentic.js';
	import { REMOVALS_CHAT_LABEL, REMOVALS_CHAT_NOTE } from '#lib/utils/board/board-removals-words.ts';
	import {
		FENCE_ALWAYS_LABEL,
		FENCE_ONCE_LABEL,
		FENCE_REJECT_LABEL,
		FENCE_UNFENCED_LABELS,
		FENCE_UNFENCED_QUESTION,
		fenceCard,
		fenceSettingsLine
	} from '#lib/utils/fence-words.ts';
	import { alwaysLabel, chatGrantLabel, EVERYTHING_LABEL, signedInLine, type SignedInUse,signedInWhy } from '#lib/utils/signed-in-access.ts';

	interface Props {
		toolName: string;
		serverLabel: string;
		/**
		 * The shell command the call would run, shown in full: the trace row may
		 * show the model's own description of it, which is not what gets executed.
		 */
		command?: string;
		/** The call reaches outside the opened folder: say where, offer once, always for that folder, or deny. */
		outside?: OutsideRequest;
		/** The tool's setting in Connectors is "Needs approval": only Allow once and Deny; "always" is that setting. */
		managed?: boolean;
		/** The whiteboard's removal card in "Needs approval": a third button, "Allow removals in this chat" (kept in memory for this chat only). */
		offersRemovals?: boolean;
		/** The call uses the person's signed-in browser: one line saying what it can do, then Allow once, an Always allow that says what it covers (running code: a More allow options menu with this chat and always) and Reject. */
		signedIn?: SignedInUse;
		/** The call's own question in plain words (the whiteboard's remove): shown in place of "Allow use of the tool?". */
		question?: string;
		onDecision: (decision: ToolPermissionDecision) => void;
	}

	let {
		command,
		managed = false,
		offersRemovals = false,
		onDecision,
		outside,
		question,
		serverLabel,
		signedIn,
		toolName
	}: Props = $props();

	// the shell has its own plain question: one folder, one decision (docs/plans/shell-fence.md section 7)
	const isShell = $derived(toolName === BuiltInTool.SERVER_EXEC_SHELL_COMMAND);
	const fence = $derived(outside && isShell ? fenceCard(outside) : null);
	// running code as the person: Allow once and a menu of two more answers (this chat, always); "always" is decided only after the plain-words question
	const isCode = $derived(signedIn?.kind === 'code');
	const chatLabel = $derived(signedIn ? chatGrantLabel(signedIn) : null);
	let confirming = $state(false);
</script>

<ChatMessageActionCard icon={ShieldQuestion}>
	{#snippet message()}
		{#if fence}
			<span class="font-semibold" data-testid="fence-question">{fence.question}</span>
		{:else if managed && isShell}
			<span class="font-semibold" data-testid="unfenced-question">{FENCE_UNFENCED_QUESTION}</span>
		{:else if outside}
			<span class="font-semibold">{toolName}</span> wants to use a place outside the opened folder.
		{:else if question}
			<span class="font-semibold" data-testid="permission-question">{question}</span>
		{:else if signedIn}
			<span class="font-semibold" data-testid="signedin-card">Your signed-in browser.</span>

			<span data-testid="signedin-line">{signedInLine(signedIn)}</span>

			<span class="block text-caption text-muted-foreground" data-testid="signedin-why">{signedInWhy(signedIn.kind)}</span>
		{:else}
			Allow use of <span class="font-semibold">{toolName}</span>{#if serverLabel}
				&nbsp;from <span class="font-semibold">{serverLabel}</span>{/if}?
		{/if}
	{/snippet}

	{#snippet detail()}
		{#if outside && !isShell}
			<div class="mb-3 space-y-1 text-caption text-muted-foreground" data-testid="outside-detail">
				{#each outside.paths as path (path)}
					<p class="break-all">Path: <span class="font-mono text-foreground">{path}</span></p>
				{/each}

				<p class="break-all">Opened folder: <span class="font-mono">{outside.folder}</span></p>
			</div>

			<p class="mb-3 text-caption text-muted-foreground" data-testid="outside-levels">
				Allow once is for this call only and attaches nothing. Always allow attaches the folder to
				this chat's project and remembers it.
			</p>
		{/if}

		{#if fence?.note}
			<p class="mb-3 text-caption text-muted-foreground" data-testid="fence-locked">{fence.note}</p>
		{/if}

		{#if managed && !signedIn}
			<p class="mb-3 text-caption text-muted-foreground" data-testid="managed-note">
				{#if toolName === BuiltInTool.SERVER_EXEC_SHELL_COMMAND}
					{fenceSettingsLine(false)}
				{:else}
					Set to "Needs approval" in Connectors. Change it there to stop being asked.
				{/if}
			</p>
		{/if}

		{#if offersRemovals && managed}
			<p class="mb-3 text-caption text-muted-foreground" data-testid="removals-note">
				{REMOVALS_CHAT_NOTE}
			</p>
		{/if}

		{#if command}
			<pre
				class="mb-3 max-h-40 overflow-auto rounded-md bg-(--surface-code) px-3 py-2 font-mono text-caption whitespace-pre-wrap break-words">{command}</pre>
		{/if}
	{/snippet}

	{#snippet actions()}
		{#if outside}
			<Button
				class="max-md:min-h-11"
				data-testid="outside-allow-once"
				onclick={() => onDecision(ToolPermissionDecision.ONCE)}
				size="sm"
				variant="outline"
			>
				{fence?.once ?? FENCE_ONCE_LABEL}
			</Button>

			{#if outside.canRemember && outside.dirs.length > 0 && fence?.remember !== false}
				<Button
					class="max-md:min-h-11"
					data-testid="outside-allow-folder"
					onclick={() => onDecision(ToolPermissionDecision.ALWAYS_FOLDER)}
					size="sm"
					variant="outline"
				>
					{FENCE_ALWAYS_LABEL}
				</Button>
			{/if}
		{:else if signedIn && isCode}
			<DropdownMenu.Root>
				<ButtonGroup.Root>
					<Button
						class="max-md:min-h-11"
						data-testid="permission-allow-once"
						onclick={() => onDecision(ToolPermissionDecision.ONCE)}
						size="sm"
						variant="outline"
					>
						Allow once
					</Button>

					<ButtonGroup.Separator />

					<DropdownMenu.Trigger
						aria-label="More allow options"
						class={cn(
							buttonVariants({ size: 'sm', variant: 'outline' }),
							'inline-flex cursor-pointer items-center !px-2 max-md:min-h-11 max-md:!px-3'
						)}
						data-testid="signedin-code-menu"
					>
						<ChevronDown class="size-icon-sm" />
					</DropdownMenu.Trigger>
				</ButtonGroup.Root>

				<DropdownMenu.Content align="start" class="min-w-32" collisionPadding={12}>
					<DropdownMenu.Item
						class="max-md:min-h-11"
						data-testid="signedin-everything"
						onclick={() => onDecision(ToolPermissionDecision.ALWAYS_EVERYTHING)}
					>
						{EVERYTHING_LABEL}
					</DropdownMenu.Item>

					{#if chatLabel}
						<DropdownMenu.Item
							class="max-md:min-h-11"
							data-testid="signedin-code-chat"
							onclick={() => onDecision(ToolPermissionDecision.ALLOW_CHAT)}
						>
							{chatLabel}
						</DropdownMenu.Item>
					{/if}

					<DropdownMenu.Item
						class="max-md:min-h-11"
						data-testid="signedin-code-always"
						onclick={() => (confirming = true)}
					>
						{alwaysLabel('code')}
					</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>

			<SignedInCodeConfirm
				onCancel={() => (confirming = false)}
				onConfirm={() => {
					confirming = false;
					onDecision(ToolPermissionDecision.ALWAYS);
				}}
				open={confirming}
			/>
		{:else if signedIn}
			<Button
				class="max-md:min-h-11"
				data-testid="permission-allow-once"
				onclick={() => onDecision(ToolPermissionDecision.ONCE)}
				size="sm"
				variant="outline"
			>
				Allow once
			</Button>

			<Button
				class="max-md:min-h-11"
				data-testid="signedin-always"
				onclick={() => onDecision(ToolPermissionDecision.ALWAYS)}
				size="sm"
				variant="outline"
			>
				{alwaysLabel(signedIn.kind)}
			</Button>
		{:else if managed}
			<Button
				class="max-md:min-h-11"
				data-testid="permission-allow-once"
				onclick={() => onDecision(ToolPermissionDecision.ONCE)}
				size="sm"
				variant="outline"
			>
				{isShell ? FENCE_UNFENCED_LABELS[0] : 'Allow once'}
			</Button>

			{#if offersRemovals}
				<Button
					class="max-md:min-h-11"
					data-testid="permission-allow-removals-chat"
					onclick={() => onDecision(ToolPermissionDecision.ALLOW_REMOVALS_CHAT)}
					size="sm"
					variant="outline"
				>
					{REMOVALS_CHAT_LABEL}
				</Button>
			{/if}
		{:else}
			<DropdownMenu.Root>
				<ButtonGroup.Root>
					<Button
						onclick={() => onDecision(ToolPermissionDecision.ONCE)}
						size="sm"
						variant="outline"
					>
						Allow once
					</Button>

					<ButtonGroup.Separator />

					<DropdownMenu.Trigger
						aria-label="More allow options"
						class={cn(
							buttonVariants({ size: 'sm', variant: 'outline' }),
							'inline-flex cursor-pointer items-center !px-2'
						)}
					>
						<ChevronDown class="size-icon-sm" />
					</DropdownMenu.Trigger>
				</ButtonGroup.Root>

				<DropdownMenu.Content align="start" class="min-w-32">
					<DropdownMenu.Item onclick={() => onDecision(ToolPermissionDecision.ALWAYS)}>
						Always allow <pre>{toolName}</pre>
						tool
					</DropdownMenu.Item>

					{#if serverLabel}
						<DropdownMenu.Item onclick={() => onDecision(ToolPermissionDecision.ALWAYS_SERVER)}>
							Always allow all tools from {serverLabel}
						</DropdownMenu.Item>
					{:else}
						{@const source = toolsStore.getToolSource(toolName)}
						{@const providerName =
							source === ToolSource.SERVER
								? TOOL_SERVER_LABELS[ToolSource.SERVER]
								: source === ToolSource.CUSTOM
									? TOOL_SERVER_LABELS[ToolSource.CUSTOM]
									: 'MCP Tools'}
						<DropdownMenu.Item onclick={() => onDecision(ToolPermissionDecision.ALWAYS_SERVER)}>
							Approve all tools from {providerName}
						</DropdownMenu.Item>
					{/if}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}

		<!-- outside the folder, Deny is the default: it has the focus, so Enter or Space refuses -->
		<Button
			{@attach (node: HTMLElement) => {
				if (outside) node.focus({ preventScroll: true });
			}}
			class="max-md:min-h-11"
			data-testid="permission-deny"
			onclick={() => onDecision(ToolPermissionDecision.DENY)}
			size="sm"
			variant="destructive"
		>
			{FENCE_REJECT_LABEL}
		</Button>
	{/snippet}
</ChatMessageActionCard>
