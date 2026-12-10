export { ColorMode, MouseButton, PointerType, TooltipSide } from '@ggml-org/llama-ui/enums';

/**
 * ScrollCarousel arrow placement.
 */
export enum ScrollCarouselVariant {
	CENTER = 'center',
	TOP = 'top'
}

/**
 * Sidebar icon strip actions handled directly by the sidebar.
 */
export enum SidebarAction {
	HOME = 'home',
	MANAGE_MODELS = 'manage-models',
	NEW_CHAT = 'new-chat',
	SCHEDULED = 'scheduled',
	SEARCH = 'search',
	SETTINGS = 'settings',
	UPDATES = 'updates',
	SYSTEMS = 'systems',
	MEMORY = 'memory',
	PROJECTS = 'projects'
}

/** Kind of a sidebar conversation section, which can be dragged into another order. */
export enum SidebarSectionKind {
	GROUP = 'group',
	PINNED = 'pinned',
	RECENT = 'recent'
}

/**
 * MCP prompt display variant
 */
export enum McpPromptVariant {
	ATTACHMENT = 'attachment',
	MESSAGE = 'message'
}

/**
 * URL prefixes for protocol detection
 */
export enum UrlProtocol {
	DATA = 'data:',
	FILE = 'file:',
	HTTP = 'http:',
	HTTPS = 'https:',
	WEBSOCKET = 'ws:',
	WEBSOCKET_SECURE = 'wss:'
}

export enum HtmlInputType {
	FILE = 'file'
}

/**
 * How full the context is, which drives the gauge dial. COMPACTING is the chat compacting by itself before the next message (a
 * dashed ring); CRITICAL is the request being trimmed (red, with a filled centre). Never amber: colour AND shape.
 */
export enum ColorLevel {
	COMPACTING = 'compacting',
	CRITICAL = 'critical',
	NEUTRAL = 'neutral',
	OK = 'ok'
}

/**
 * Which menu an item's actions render in.
 */
export enum MenuKind {
	CONTEXT = 'context',
	DROPDOWN = 'dropdown'
}
