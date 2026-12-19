"""Every size limit of the memory system, in ONE place (docs/plans/memory-v2.md section 7.1). A later measurement changes
one number here; tests/memory/test_limits.py has a boundary test for each. The UI side keeps its own in
ui/lib/agent-core/src/constants/memory-limits.ts (pinned facts: the same three numbers as PIN_* below; the UI builds the pins block from its copy, tests/pins/test_pins.py checks they agree) and compaction.constants.ts."""

CHARS_PER_TOKEN = 3.5  # same estimate as COMPACTION.CHARS_PER_TOKEN in the UI

# Learning notes (me/, this chat's workspace, and this chat's own rules.md, progress.md, notes.md): a share of the model's window, not a character cut.
# The split of that budget (docs/plans/workspaces.md section 5). An implicit workspace has no notes of its own: the chat gets exactly what it got
# before workspaces existed. A project splits it three ways, and the part of me/ or of the workspace that is not used goes to the chat.
NOTES_SHARE = 0.12  # of the window (about 3.8k tokens at 32k); the frame (4%) and the kept steps fit beside it
NOTES_ME_SHARE = 1 / 3  # implicit workspace: of that budget for me/; the rest (two thirds) for the chat's own folder
NOTES_ME_SHARE_PROJECT = 1 / 4  # project: me/
NOTES_WORKSPACE_SHARE_PROJECT = 1 / 4  # project: the workspace's rules.md, progress.md, notes.md and notes/<folder>.md; the rest (half) is the chat's
FOLDER_DESCRIPTION_MAX_CHARS = 9000  # the description of ALL attached folders together (path, two-level map, AGENTS/CLAUDE/README); not notes, so outside the notes budget
FOLDER_DESCRIBED_MAX = 12  # folders described (or named) in one request; the rest are counted in one line
FOLDER_GUIDE_MAX_CHARS = 2500  # one AGENTS.md / CLAUDE.md / README.md inside a description
FOLDER_TREE_LINES = 70  # lines of one folder's map
FOLDER_TREE_DEPTH = 2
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

# Pins (pins.py, docs/plans/pins.md): the first three are the numbers the UI used for pinned facts (ui/lib/agent-core/src/constants/memory-limits.ts keeps its copy: the UI limits its block with it)
PIN_MAX = 30  # places
PIN_TEXT_CHARS = 500  # one pin
PIN_TOTAL_CHARS = 6000  # all active pins together
PIN_AUTO_MAX = 15  # places automatic pins may take (hand pins always keep the rest)
PIN_AUTO_TOTAL_CHARS = 3000
PIN_AUTO_TEXT_CHARS = 200  # one automatic pin is a short line, never a paragraph
PIN_AUTO_PER_REPLY = 2  # the most automatic pins one reply may make (autopins.py counts them; it is also in the counts of GET /api/pins)
PIN_AUTO_USER_MESSAGE_CHARS = 1200  # a longer user message is pasted text, not a statement: the rules do not read it
PIN_AUTO_MAX_MESSAGES = 60  # messages of one turn the rules read: the person's message and the newest ones (a long tool loop loses its middle, never its reply)
PIN_OBSERVE_BODY_MAX_BYTES = 600_000  # one /api/pins/observe request: a turn with its tool results
PIN_OBSERVER_MIN_WORDS = 8  # the person must have written at least this many words (outside quotes and secrets) before the model observer reads the turn
PIN_OBSERVER_ASSISTANT_CHARS = 1500  # the most of the assistant's reply the observer is shown (redacted); never tool output
PIN_OBSERVER_SECONDS = 45  # a model that has not answered by then is given up on, quietly (no pin, no toast)
PIN_OBSERVER_WAIT_SECONDS = 20  # how long the observer waits for the chat model to be idle before giving up for this reply
PIN_AUTO_OFF_MAX = 500  # chats remembered as "pin as we go: off"
PIN_QUOTE_CHARS = 4000  # the exact words a pin came from; a longer selection keeps its `ref` only

# The scheduled consolidation into me/ (me_consolidate.py, docs/plans/memory-v2.md 6.7b)
CONSOLIDATE_ACTIVE_DAYS = 14  # a chat is "active" when it was used within this many days
CONSOLIDATE_CHAT_CHARS = 6000  # the most of ONE chat's notes.md and progress.md (together) the writer is shown
CONSOLIDATE_MAX_CHATS = 12  # chats read in one scope in one run (the newest)
CONSOLIDATE_MAX_ADDED = 6  # lines one run may add to me/notes.md, and (separately) lines it may propose
CONSOLIDATE_LINE_CHARS = 200  # one added line is a short sentence
CONSOLIDATE_SECONDS = 120  # a writer that has not answered by then is given up on (the run is "busy", tried again next time)
CONSOLIDATE_WAIT_SECONDS = 600  # how long a run waits for the chat model to be idle before giving up for today
CONSOLIDATE_DECLINE_DAYS = 30  # a line the person took back (Undo, Remove) is not offered again for this long; one they refused ("keep mine") never
CONSOLIDATE_RUN_SECONDS = 900  # the whole run (every writer call together) stops at this, the rest is tried tomorrow
CONSOLIDATE_MAX_PROPOSED = 6  # proposals one run may leave for the person (across every scope)
IDLE_TRIGGER_SECONDS = 600  # a "when idle" job starts only after nobody has typed to the chat model for this long
IDLE_RETRY_SECONDS = 1800  # a "when idle" job that did not finish (busy, stopped) is tried again after this long
CONSOLIDATE_KEEP_RUNS = 30  # change records kept in me/history/consolidate/ (older ones, their before-copies and Undo go)
PIN_KEY_CHARS = 80
PIN_TOOL_CHARS = 80
PIN_ID_CHARS = 80  # a message or part id in a pin's `ref`
PIN_URL_CHARS = 2000
PIN_TITLE_CHARS = 300
PIN_FILE_MAX_BYTES = 1_000_000  # pins.jsonl and pins.older.jsonl: a bigger one is not read (it is set aside as damaged)
PIN_HISTORY_KEEP = 200  # removed and replaced pins kept in pins.jsonl (so Undo and "never offered again" work); the oldest beyond this are tidied away
PIN_OLDER_MAX = 500  # pins in the older-pins file; when it is full an automatic pin is refused rather than one deleted
PIN_BODY_MAX_BYTES = 20_000  # one request to the pins routes
PIN_RECORD_TEXT_CHARS = 20_000  # the most a pins.jsonl line may hold as text (an old pinned fact was capped at 500; this only bounds a damaged or forged line)
VERSION_MAX_BYTES = 50_000_000  # a work file the model is about to replace is kept whole (versions.py); a bigger one is not replaced at all (the write is refused, never cut)
VERSION_KEEP = 50  # saved versions per file kept in place; the next one moves the oldest into archive/ (nothing is deleted)


def served() -> dict[str, object]:
    """The numbers the page may read (GET /api/defaults), so it keeps no copy of its own: the notes share and its split, the folder caps."""
    return {
        "charsPerToken": CHARS_PER_TOKEN,
        "notesShare": NOTES_SHARE,
        "notesSplit": {
            "implicit": {"me": NOTES_ME_SHARE, "workspace": 0, "chat": 1 - NOTES_ME_SHARE},
            "project": {"me": NOTES_ME_SHARE_PROJECT, "workspace": NOTES_WORKSPACE_SHARE_PROJECT, "chat": 1 - NOTES_ME_SHARE_PROJECT - NOTES_WORKSPACE_SHARE_PROJECT},
        },
        "folderDescriptionMaxChars": FOLDER_DESCRIPTION_MAX_CHARS,
        "folderDescribedMax": FOLDER_DESCRIBED_MAX,
        "folderGuideMaxChars": FOLDER_GUIDE_MAX_CHARS,
        "folderTreeLines": FOLDER_TREE_LINES,
        "folderTreeDepth": FOLDER_TREE_DEPTH,
    }
