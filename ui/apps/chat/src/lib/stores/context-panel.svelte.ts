/**
 * The Context tab's numbers for the chat the page shows: what the next prompt holds, part by part (services/context-inputs.ts), counted
 * by the model server (services/token-count.ts) and put together by utils/context-breakdown.ts.
 *
 * It is computed when the tab opens and after each reply, never while a reply streams and never on a timer. Counted texts are
 * cached, so after a reply only the new messages cost a call.
 */
import { COMPACTION } from '#lib/constants/compaction.constants.ts';
import { MessageType } from '#lib/enums/index.ts';
import { collectContextInputs } from '#lib/services/context-inputs.ts';
import {
	ensureLearningMemory,
	learningFolders,
	learningMemoryFiles,
	learningMemoryPieces
} from '#lib/services/learning-memory.ts';
import { tokenCounter } from '#lib/services/token-count.ts';
import { contextStatsStore } from '#lib/stores/chat/context-stats.svelte.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { manifestSection, sliceAtLastCompaction } from '#lib/utils/compaction.ts';
import { lastCompactedText } from '#lib/utils/compaction-record.ts';
import { autoCompactFraction } from '#lib/utils/compaction-setting.ts';
import { type Breakdown, buildBreakdown, type CountedPart } from '#lib/utils/context-breakdown.ts';
import { type MemoryScopeRow, memoryScopes } from '#lib/utils/context-memory.ts';
import { planRefresh } from '#lib/utils/context-refresh.ts';
import { describeDrop, type DropDescription, selectNextToDrop } from '#lib/utils/next-to-drop.ts';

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
	at: number;
	/** The line to show: when, tokens before and after (only what was recorded), steps kept. */
	text: string;
}

class ContextPanelStore {
	breakdown = $state<Breakdown | null>(null);
	environment = $state<ContextEnvironment>({
		branch: null,
		folder: null,
		instructions: [],
		notes: 0
	});
	lastCompaction = $state<LastCompaction | null>(null);
	/** True while the first count of a chat is running (a skeleton shows, once). */
	loading = $state(false);
	/** The Memory screens' rows: one per scope of the notes, with the files inside (names and sizes, counted with the rest). */
	memory = $state<MemoryScopeRow[]>([]);
	/** What the next compaction would fold, or null when there is nothing to fold. */
	nextDrop = $state<DropDescription | null>(null);
	/** Why counts are rough, when they are: the model is not loaded. */
	roughReason = $state<string | null>(null);

	private run = 0;
	private shownFor: string | null = null;

	/**
	 * Counts the open chat's next prompt. Does nothing while a reply is being written: the numbers would move under the
	 * reader and the model is busy. Safe to call again at once; only the newest call's answer is kept.
	 */
	async refresh(convId: string | null): Promise<void> {
		const plan = planRefresh({
			busy: chatStore.isLoading || chatStore.isStreaming(),
			convId,
			shownFor: this.shownFor
		});

		// before anything else: rows that belong to another chat are never left on screen
		if (plan.clear) {
			this.run++;
			this.breakdown = null;
			this.lastCompaction = null;
			this.memory = [];
			this.nextDrop = null;
			this.shownFor = convId;
			this.loading = convId !== null;
		}

		const conv = conversationsStore.activeConversation;

		// the page can name a chat the store has not opened yet: its rows are counted once it has
		if (!plan.run || convId === null || conv?.id !== convId) return;

		const run = ++this.run;

		await ensureLearningMemory(conv.id);

		// the whole branch, not only the window: a long chat is held a page at a time (C-243)
		const messages = [...conversationsStore.branchForCounts] as DatabaseMessage[];
		const inputs = collectContextInputs(conv.id, messages);
		const flat = inputs.parts.flatMap((part) =>
			part.texts.map((text) => ({ key: part.key, text }))
		);
		// the Memory screens and "Next to drop" count their own texts here, in the same calls: the same texts as the parts above are answered from the cache
		const pieces = learningMemoryPieces(conv.id);
		const lastNode = [...messages]
			.reverse()
			.find((m) => m.type === MessageType.COMPACTION && m.content.trim().length > 0);
		const manifestText = lastNode?.manifest?.trim()
			? manifestSection(lastNode.manifest, conv.id).trim()
			: '';
		const dropped = selectNextToDrop(
			sliceAtLastCompaction(messages),
			chatStore.compactionPreserve(sliceAtLastCompaction(messages))
		);
		const [counted, tools, pieceCounts, manifestCount, dropCounts] = await Promise.all([
			tokenCounter.countMany(flat.map((f) => f.text)),
			tokenCounter.countTools(inputs.tools),
			tokenCounter.countMany(pieces.map((p) => p.text)),
			tokenCounter.count(manifestText),
			tokenCounter.countMany((dropped?.items ?? []).map((i) => i.text))
		]);

		if (run !== this.run) return; // a newer count started: this one is stale

		const parts = new Map<CountedPart['key'], CountedPart>();
		const take = (key: CountedPart['key'], tokens: number, exact: boolean) => {
			const part = parts.get(key) ?? { exact: true, key, tokens: 0 };

			part.tokens += tokens;
			part.exact = part.exact && exact;
			parts.set(key, part);
		};

		flat.forEach((f, i) => take(f.key, counted[i].tokens, counted[i].exact));

		for (const part of inputs.parts)
			if (part.images > 0) take(part.key, part.images * COMPACTION.TOKENS_PER_IMAGE, false);

		take('tools', tools.tokens, tools.exact);

		const all = [...parts.values()];
		const formatting = await tokenCounter.formatting({
			messages: inputs.request,
			partsExact: all.every((p) => p.exact),
			partsTokens: all.reduce((n, p) => n + p.tokens, 0),
			tools: inputs.tools
		});

		if (run !== this.run) return;

		this.breakdown = buildBreakdown({
			autoAt: autoCompactFraction(settingsStore.config),
			formatting,
			parts: all,
			total: contextStatsStore.contextTotal
		});
		this.memory = memoryScopes(
			pieces.map((p, i) => ({
				cut: p.cut,
				exact: pieceCounts[i].exact,
				file: p.file,
				scope: p.scope,
				tokens: pieceCounts[i].tokens
			})),
			manifestText ? manifestCount : null
		);
		this.nextDrop = dropped
			? describeDrop(
					dropped.items,
					dropped.items.map(
						(item, i) => dropCounts[i].tokens + item.images * COMPACTION.TOKENS_PER_IMAGE
					),
					dropCounts.every((c) => c.exact) && dropped.items.every((item) => item.images === 0)
				)
			: null;
		this.roughReason = contextStatsStore.isActiveModelLoaded ? null : 'the model is not loaded';
		this.environment = {
			// the first folder attached to this chat's workspace (or the chat's own folder): the Context tab shows one
			branch: learningFolders(conv.id)[0]?.branch ?? null,
			folder: learningFolders(conv.id)[0]?.path ?? null,
			instructions: learningFolders(conv.id)[0]?.guides ?? [],
			notes: learningMemoryFiles(conv.id).length
		};

		this.lastCompaction = lastNode
			? { at: lastNode.timestamp, text: lastCompactedText(lastNode) }
			: null;
		this.loading = false;
	}
}

export const contextPanel = new ContextPanelStore();
