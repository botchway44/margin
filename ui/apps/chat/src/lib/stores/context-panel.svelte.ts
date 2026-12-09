/**
 * The Context tab's numbers for the open chat: what the next prompt holds, part by part (services/context-inputs.ts), counted
 * by the model server (services/token-count.ts) and put together by utils/context-breakdown.ts.
 *
 * It is computed when the tab opens and after each reply, never while a reply streams and never on a timer. Counted texts are
 * cached, so after a reply only the new messages cost a call.
 */
import { collectContextInputs } from '#lib/services/context-inputs.ts';
import { ensureLearningMemory, learningMemoryFiles, workspaceBranch, workspaceGuideFiles, workspacePath } from '#lib/services/learning-memory.ts';
import { tokenCounter } from '#lib/services/token-count.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { contextStatsStore } from '#lib/stores/chat/context-stats.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { MessageType } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { autoCompactFraction } from '#lib/utils/compaction-setting.ts';
import { buildBreakdown, type Breakdown, type CountedPart } from '#lib/utils/context-breakdown.ts';
import { COMPACTION } from '#lib/constants/compaction.constants.ts';

export interface ContextEnvironment {
	branch: string | null;
	/** The opened folder, or null. */
	folder: string | null;
	/** The project files the model was given (AGENTS.md, README.md), by name. */
	instructions: string[];
	/** How many note files the prompt holds. */
	notes: number;
}

export interface LastCompaction {
	kept: number | null;
	at: number;
}

class ContextPanelStore {
	breakdown = $state<Breakdown | null>(null);
	environment = $state<ContextEnvironment>({ branch: null, folder: null, instructions: [], notes: 0 });
	lastCompaction = $state<LastCompaction | null>(null);
	/** True while the first count of a chat is running (a skeleton shows, once). */
	loading = $state(false);
	/** Why counts are rough, when they are: the model is not loaded. */
	roughReason = $state<string | null>(null);

	private shownFor: string | null = null;
	private run = 0;

	/**
	 * Counts the open chat's next prompt. Does nothing while a reply is being written: the numbers would move under the
	 * reader and the model is busy. Safe to call again at once; only the newest call's answer is kept.
	 */
	async refresh(): Promise<void> {
		const conv = conversationsStore.activeConversation;

		if (!conv) {
			this.breakdown = null;
			this.shownFor = null;

			return;
		}

		if (chatStore.isLoading || chatStore.isStreaming()) return;

		const run = ++this.run;

		if (this.shownFor !== conv.id) {
			this.breakdown = null;
			this.loading = true;
		}

		await ensureLearningMemory(conv.id);

		const messages = [...conversationsStore.activeMessages] as DatabaseMessage[];
		const inputs = collectContextInputs(conv.id, messages);
		const flat = inputs.parts.flatMap((part) => part.texts.map((text) => ({ key: part.key, text })));
		const [counted, tools] = await Promise.all([tokenCounter.countMany(flat.map((f) => f.text)), tokenCounter.countTools(inputs.tools)]);

		if (run !== this.run) return; // a newer count started: this one is stale

		const parts = new Map<CountedPart['key'], CountedPart>();
		const take = (key: CountedPart['key'], tokens: number, exact: boolean) => {
			const part = parts.get(key) ?? { exact: true, key, tokens: 0 };

			part.tokens += tokens;
			part.exact = part.exact && exact;
			parts.set(key, part);
		};

		flat.forEach((f, i) => take(f.key, counted[i].tokens, counted[i].exact));

		for (const part of inputs.parts) if (part.images > 0) take(part.key, part.images * COMPACTION.TOKENS_PER_IMAGE, false);

		take('tools', tools.tokens, tools.exact);

		const used = contextStatsStore.contextUsed;

		this.breakdown = buildBreakdown({
			autoAt: autoCompactFraction(settingsStore.config),
			parts: [...parts.values()],
			realUsed: used > 0 ? used : null,
			total: contextStatsStore.contextTotal
		});
		this.roughReason = contextStatsStore.isActiveModelLoaded ? null : 'the model is not loaded';
		this.environment = {
			branch: workspaceBranch(),
			folder: workspacePath(),
			instructions: workspaceGuideFiles(),
			notes: learningMemoryFiles(conv.id).length
		};

		const node = [...messages].reverse().find((m) => m.type === MessageType.COMPACTION && m.content.trim().length > 0);

		this.lastCompaction = node ? { at: node.timestamp, kept: typeof node.kept === 'number' ? node.kept : null } : null;
		this.shownFor = conv.id;
		this.loading = false;
	}
}

export const contextPanel = new ContextPanelStore();
