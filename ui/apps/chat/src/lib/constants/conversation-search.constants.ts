/**
 * Search constants (the Search dialog and the phone's Search page share one state, hooks/conversation-search.svelte.ts): how many results each section keeps and how long typing settles
 * before the slower searches (message content, Hugging Face) run. The message search is the store's ranked word index
 * (FTS5, one row per chat), see services/conversation-search.service.ts.
 */

/** Recent chats shown before typing, so the actions stay in view below them. */
export const CONVERSATION_SEARCH_RECENT_LIMIT = 5;

/** Title matches in one page; "Load more" at the end of the Chats section brings the next page. */
export const CONVERSATION_SEARCH_MATCH_LIMIT = 50;

/** Chats matched by their messages in one page, best match first; "Load more" at the end of the section asks the store for the next page. */
export const CONVERSATION_SEARCH_CONTENT_LIMIT = 20;

/** Pause after typing before the store is asked for the chats whose messages match. */
export const CONVERSATION_SEARCH_CONTENT_DEBOUNCE_MS = 150;

/** Hugging Face matches kept: Discover lists the rest. */
export const CONVERSATION_SEARCH_HUB_LIMIT = 8;

/** Pause after typing before Hugging Face is asked, as long as the Discover search waits. */
export const CONVERSATION_SEARCH_HUB_DEBOUNCE_MS = 300;

/** Pause after typing before the chat store is asked for matching titles. */
export const CONVERSATION_SEARCH_TITLE_DEBOUNCE_MS = 120;
