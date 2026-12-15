import type { RouteId } from '$app/types';

/** Query params the chat routes read from the URL. */
export const URL_PARAMS = {
	/** Load the selected model instead of waiting for the first message. */
	LOAD: 'load',
	/** Model to select. */
	MODEL: 'model',
	/** Prompt to send on arrival. */
	QUERY: 'q'
} as const;

/**
 * Route ids of the app's pages, as `page.route.id` reports them. Navigate with
 * `resolve(ROUTES.MODELS)` from `$app/paths`, which checks the route exists and returns its URL
 * (`#/models` with the hash router); URLs with ids come from RouterService.
 */
export const ROUTES = {
	/** Connectors: what the assistant can call as tools (Google accounts, MCP servers). */
	CONNECTORS: '/connectors',
	/** One connector: what it does, its tools, how safe it is, how to fix or remove it. */
	CONNECTOR: '/connectors/[id]',
	/** One connector's Permissions tab: Blocked, Needs approval or Always allow for each of its tools. */
	CONNECTOR_PERMISSIONS: '/connectors/[id]/permissions',
	/** One tool of a connector: its full text and inputs, read-only, and its setting. */
	CONNECTOR_TOOL: '/connectors/[id]/tools/[name]',
	/** A conversation. */
	CHAT: '/(chat)/chat/[id]',
	/** Home: what is going on (tasks, updates, chats, systems). */
	HOME: '/home',
	/** Memory: what Margin remembers about you and each chat; rows open a chat's page. */
	MEMORY: '/memory',
	/** What the daily consolidation learned from your chats: the lines it added (with Undo) and the ones waiting for you. */
	MEMORY_LEARNED: '/memory/learned',
	/** Every line of what Margin knows about you (me/notes.md), each a row that opens its own page. */
	MEMORY_LEARNED_LINES: '/memory/learned/lines',
	/** One line of what Margin knows about you: where it came from, and Remove. */
	MEMORY_LEARNED_LINE: '/memory/learned/line/[id]',
	/** One line the consolidation is not sure about: what you have, what a chat says, and the one question. */
	MEMORY_PROPOSAL: '/memory/learned/proposal/[run]/[pid]',
	/** One of your own notes (rules, progress): the one editor. */
	MEMORY_ABOUT: '/memory/about/[key]',
	/** One chat's memory: what is remembered in it and its stored parts. */
	MEMORY_CHAT: '/memory/chat/[id]',
	/** One stored part of a chat: its page and the way to the exact words. */
	MEMORY_NODE: '/memory/chat/[id]/node/[nid]',
	/** The exact words of one stored part, a page at a time. */
	MEMORY_WORDS: '/memory/chat/[id]/node/[nid]/words',
	/** One pin of a chat: its words, where it came from, Edit and Remove. */
	MEMORY_PIN: '/memory/chat/[id]/pin/[pid]',
	/** The one editor of a pin's words. */
	MEMORY_PIN_EDIT: '/memory/chat/[id]/pin/[pid]/edit',
	/** The pins the cap moved out of a chat's list. */
	MEMORY_OLDER_PINS: '/memory/chat/[id]/older',
	/** The files the model made in a chat's working folder. */
	MEMORY_FILES: '/memory/chat/[id]/files',
	/** One work file: itself (the latest) and its saved earlier versions. */
	MEMORY_FILE: '/memory/chat/[id]/file/[...path]',
	/** One version of a work file (or the latest), as read-only text. */
	MEMORY_VERSION: '/memory/chat/[id]/version/[n]/[...path]',
	/** One thing remembered in a chat, as plain text. */
	MEMORY_NOTE: '/memory/chat/[id]/note/[key]',
	/** Models: the models installed on this Mac. */
	MODELS: '/models',
	/** One installed model: its details and Delete. */
	MODEL: '/models/[id]',
	/** Projects: the workspaces with a folder, a name or two chats. */
	PROJECTS: '/projects',
	/** One project: its chats and its folders. */
	PROJECT: '/projects/[id]',
	/** A folder chosen from the File menu: where should it go, a new project or one of yours? */
	PROJECT_OPEN: '/projects/open',
	/** Scheduled tasks: the jobs the assistant runs on a schedule. */
	SCHEDULED: '/scheduled',
	/** One scheduled job and its runs. */
	SCHEDULED_JOB: '/scheduled/[id]',
	/** Search — mobile-only full-page conversation search. */
	SEARCH: '/search',
	/** One task: its full text, and the buttons to answer, close or send it back. */
	TASK: '/tasks/[id]',
	/** Browser sign-ins: the sites signed in to in the Browser tab, and signing out of them. */
	SIGNINS: '/signins',
	/** Systems: the control panel for the model, store, sandbox, traces, search and approvals. */
	SYSTEMS: '/systems',
	/** Model activity: the full page for the model's speed, its wait before an answer and the days it ran. */
	SYSTEMS_ACTIVITY: '/systems/activity',
	/** Updates: what scheduled tasks found or finished; a row opens the chat of its run. */
	UPDATES: '/updates',
	/** Settings - a page on a phone, a dialog elsewhere. */
	SETTINGS: '/settings',
	/** Root — start of the app. */
	START: '/(chat)'
} as const satisfies Record<string, RouteId>;
