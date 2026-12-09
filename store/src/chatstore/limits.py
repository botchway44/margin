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

# The summary tree (tree_nodes.py, tree_render.py, memory_tree.py): one note per compaction, a manifest the model reads after one
NODE_MAX_CHARS = 12_000  # one node or group page (about 3.4k tokens), whatever the length of the episode
NODE_FACTS = 12  # facts and decisions in one node
NODE_FACT_TEXT_CHARS = 200
NODE_FACT_QUOTE_CHARS = 240
NODE_QUOTE_MIN_CHARS = 20  # a shorter "quote" proves nothing
NODE_TITLE_CHARS = 60
NODE_COVERS_CHARS = 140
NODE_ANSWERS = 4
NODE_ANSWER_CHARS = 60
MANIFEST_MAX_LINES = 24  # lines in the manifest; past this the oldest leaves are folded into groups
MANIFEST_LINE_CHARS = 130  # keeps 24 lines and the instructions under 1.2k tokens even with a long folder path in them
MANIFEST_MAX_TOKENS = 1200
GROUP_SIZE = 8  # leaves in one group
GROUP_KEEP_LEAVES = 8  # the newest leaves are never grouped
NODE_INPUT_CHARS = 60_000  # how much transcript the small model reads for one node pass (head and tail when longer)
NODE_MODEL_TRIES = 3  # a node whose model pass failed is tried again at idle this many times, then left code-made

# The Memory page (memory_page.py): what it lists, shows and lets the person write
MEMORY_PAGE_SIZE = 50  # rows in one page of a list (the chats); more come with "Load more"
ME_NOTE_MAX_CHARS = 20_000  # the editor refuses a longer me/rules.md or me/progress.md (a prompt reads only its share, NOTES_SHARE)
ME_HISTORY_KEEP = 20  # copies of a replaced note kept in me/history/ per note
NOTE_READ_MAX_BYTES = 200_000  # a note file shown on the page; a longer one is cut and says so
WORDS_PAGE_BYTES = 20_000  # one page of the exact words of a stored part (bytes of the file; a page never ends inside a character)
TRANSCRIPT_SERVE_BYTES = EPISODE_MAX_BYTES * 2  # the page serves at most this much of a transcript and says so when it is longer (a store-written file is never near it)
