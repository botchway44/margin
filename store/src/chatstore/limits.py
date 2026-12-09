"""Every size limit of the memory system, in ONE place (docs/plans/memory-v2.md section 7.1). A later measurement changes
one number here; tests/test_limits.py has a boundary test for each. The UI side keeps its own in
ui/apps/chat/src/lib/constants/memory-limits.constants.ts (pinned facts) and compaction.constants.ts."""

CHARS_PER_TOKEN = 3.5  # same estimate as COMPACTION.CHARS_PER_TOKEN in the UI

# Learning notes (me/ plus one chat's rules.md, progress.md, notes.md): a share of the model's window, not a character cut.
NOTES_SHARE = 0.12  # of the window (about 3.8k tokens at 32k); the frame (4%) and the kept steps fit beside it
NOTES_ME_SHARE = 1 / 3  # of that budget for me/; the rest (two thirds) for the chat's own folder
DEFAULT_WINDOW_TOKENS = 32768  # used when the UI does not say how big the window is
MIN_WINDOW_TOKENS = 1024
MAX_WINDOW_TOKENS = 4_000_000

# notebook_resume ("where we were"): read only when the model calls the tool
RESUME_ANSWER_CHARS = 1500  # of the last answer
RESUME_MAX_CHARS = 6000  # of the whole text

# One message, on disk only (never the prompt): a long pasted file or tool result stays verbatim
MESSAGE_CHARS = 100_000  # in the notebook log and in an episode transcript
EPISODE_MAX_BYTES = 5_000_000  # one episode transcript file
EPISODE_INDEX_CHARS = 60_000  # the search index reads this much of each transcript

# Saved tool output
OUTPUT_MAX_AGE_SECONDS = 30 * 24 * 3600  # unreferenced outputs
OUTPUT_POOL_MAX_BYTES = 500 * 1024 * 1024  # the whole pool
OUTPUT_COPY_MAX_BYTES = 1_000_000  # an output a ledger line points at is copied into the chat's folder up to this size
OUTPUT_COPY_CHAT_MAX_BYTES = 100_000_000  # copies per chat
