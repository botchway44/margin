/* Conversation compaction constants */
import { CONVERSATION_ID_SEPARATOR } from './stream.constants';

const SUMMARY_PLACEHOLDER = '{{SUMMARY}}';

export const COMPACTION = {
	// The DEFAULT share of the window at which a chat compacts by itself. The person's choice (60/70/80 or Off) is the
	// compactionAuto + compactionAutoAt settings, read through utils/compaction-setting.ts; this is what they hold until chosen.
	AUTO_THRESHOLD: 0.7,
	// Rough sizes for the cap: real counts come from the server, this only decides what to keep.
	CHARS_PER_TOKEN: 3.5,
	CONTEXT_TEMPLATE: `This conversation was compacted. Summary of the earlier exchange:\n\n${SUMMARY_PLACEHOLDER}`,
	// Steps a compaction keeps as written: a user message, or an assistant
	// message with its tool results.
	DEFAULT_PRESERVED_STEPS: 5,
	// Size cap on the steps kept as written. Ten steps can be most of the window
	// (one answer or one attached PDF can be thousands of tokens), so a compaction
	// keeps as many of the last steps as fit in this many tokens, up to the step count.
	DEFAULT_PRESERVED_TOKENS: 3000,
	DEFAULT_PROMPT:
		'Summarize this conversation so it can continue in a fresh context. Write plain prose addressed to the assistant that will resume. Rules: state only what the messages actually say. Never write that the user understood, ran, finished or agreed to something unless they said so in their own words; if it is not clear, write "not confirmed". Do not decide the next step yourself: the next step is only what the assistant last proposed, and it has NOT been accepted unless the user said so. Include: (1) the goal, and how the user wants things explained, in their own words where possible; (2) the order of the stages, lessons or steps that were planned, saying which one the user is on NOW and which are not started; (3) what has been covered, keeping names, terms and key numbers specific; (4) where it stopped: quote the user\'s last message and the assistant\'s last question or instruction; (5) anything the user said they did not understand. If the conversation starts with an earlier summary, keep every concrete fact, name, number, rule and decision from it and add the new material: never shrink it into general statements. If notes at the top of the conversation (rules, progress) disagree with the chat, say so instead of choosing. Aim for 300 to 600 words. Return ONLY the summary, nothing else.',
	// Told to the model after the summary of a compaction saved BEFORE the summary tree existed (it has no manifest): where the original text of the
	// summarized messages is. A compaction with a manifest (store/src/chatstore/tree_render.py, kept on the node) gets that instead.
	EPISODES_HINT:
		'\n\nThe original text of the earlier messages is saved word for word in files in {dir}/ (episode-01.transcript.md, episode-02.transcript.md, ...; the matching .summary.md files hold the summaries; the transcripts also list every tool call, and ledger-01.md, ... list what each tool did). If you need an exact detail the summary does not have, search those files with your file tools (grep_search, read_file) before you say you do not know.',
	// Why the model stops once its output limit cut the answer.
	FINISH_CUT: 'length',
	// The heading of the tool-action lines the store's ledger (store/src/chatstore/ledger.py) adds after the summary.
	LEDGER_INTRO:
		'What the tools did in the earlier part of this conversation (built by code from the real tool calls, newest last). A line ending in output_read id=... has its whole result saved: call output_read with that id for the exact text.',
	// Each compaction keeps the earlier notes word for word and adds a summary of only the new
	// part, so details cannot fade by being summarized again. Past this many tokens of notes the
	// whole thing is condensed again (lossy), so the notes never crowd out the chat.
	MAX_NOTES_TOKENS: 5000,
	// What a question may spend on the stored notes (the manifest says it too): the third note open, or the second exact-words lookup, is refused.
	MEMORY_BUDGET: {
		EXACT_WORDS: 1,
		NOTES: 2,
		REFUSED:
			'Memory budget used for this question: answer from what you have, or say it is not in your notes and ask.'
	},
	// The most the ledger lines may add to the frame, in tokens. The store already keeps its tail near 800 tokens; this is the
	// ceiling the frame enforces itself, oldest lines dropped first.
	MEMORY_FRAME_MAX_TOKENS: 2500,
	// The instruction for a summary written in the middle of a run that is still going on.
	MIDRUN_PROMPT:
		'Summarize the first part of a task that is still in progress, so that the work can continue from your summary alone. Write plain prose addressed to the assistant that will carry on. State only what the messages show. Include: (1) what the user asked for, in their own words where possible; (2) what has been done so far, step by step, with each result; (3) every file path, command, name and number that matters, exactly as they appeared; (4) problems that came up and how they were solved, so they are not repeated; (5) what still remains to be done. If an earlier summary is included, keep every concrete fact, path and number from it. Aim for 200 to 500 words. Return ONLY the summary.',
	NOTES_SEPARATOR: '\n\n---\n\nLater in the conversation:\n\n',
	// Every request is shrunk (old tool output dropped) so it stays under this share of the window,
	// leaving room for the answer.
	REQUEST_LIMIT: 0.85,
	// Server stream sessions are matched by exact id or by the id::* prefix,
	// so a prefixed identity keeps the summary stream inside the visibility
	// kick and byte-offset resume machinery while the reload probe for the
	// bare conversation id can never reattach it as a chat turn.
	STREAM_ID_PREFIX: `compact${CONVERSATION_ID_SEPARATOR}`,
	SUMMARY_PLACEHOLDER,
	// Measured 2026-12-09 (docs/PERFORMANCE.md, "What a picture costs"): about 1,280 tokens per megapixel, so a 1 MP picture is about 1,300.
	// Was a guess of 1000. A marked-up picture is capped at 1.3 MP (about 1,650).
	TOKENS_PER_IMAGE: 1300
} as const;

/** The background pre-summary (docs/plans/c23-background-presummary.md). Whole percents, so every comparison is exact integer maths. */
export const PRESUMMARY = {
	// A draft is prepared once the chat passes the auto-compact point minus this many points of the window (60% when the point is 70%).
	LEAD_POINTS: 10,
	// A draft is used when the chat grew at most this share of the window past the messages it covers; more and it is behind.
	MAX_GAP_PERCENT: 3,
	// After a failed draft, no new try until the chat has grown by this share of the window.
	RETRY_GROWTH_PERCENT: 10
} as const;
