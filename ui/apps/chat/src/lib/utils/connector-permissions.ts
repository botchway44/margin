/**
 * What the assistant may do with each connector's tools (docs/plans/connectors.md, section 5), as the page and the chat see it. Pure: no store,
 * no network. The chat store owns the settings (store/src/chatstore/connectors/permissions.py); this file mirrors only the rules a chat needs to
 * decide for itself, and the shared vectors (store/tests/vectors/permission-vectors.json) keep the two giving the same group for the same hints.
 *
 *   blocked  the tool is not offered to the model (zero tokens), and a call to it is refused
 *   ask      a card asks first, every time
 *   allow    no card
 *
 * A setting is a ceiling, never a grant: it never gives anything to a scheduled task.
 */
import type { OpenAIToolDefinition } from '#lib/types/index.ts';

export type PermissionSetting = 'blocked' | 'ask' | 'allow';
export type PermissionGroup = 'reads' | 'changes';

export const SETTINGS: readonly PermissionSetting[] = ['allow', 'ask', 'blocked'];
export const GROUPS: readonly PermissionGroup[] = ['reads', 'changes'];

/** The choices a setting menu offers: all three, or Blocked and Needs approval only for a change that is approved in the desktop approval window each time (the store refuses Always allow for it too). */
export const settingChoices = (noAllow: boolean): PermissionSetting[] => SETTINGS.filter((setting) => !(noAllow && setting === 'allow'));

/** The words (and the picture's name) for each setting: always both, never colour alone. */
export const SETTING_WORDS: Record<PermissionSetting, { label: string; line: string }> = {
	allow: { label: 'Always allow', line: 'Runs without asking.' },
	ask: { label: 'Needs approval', line: 'Asks you each time.' },
	blocked: { label: 'Blocked', line: 'Not offered to the assistant at all.' }
};

export const GROUP_TITLE: Record<PermissionGroup, string> = { changes: 'Can change things', reads: 'Read-only tools' };

export interface StoredEntry {
	defaults: 'added' | 'strict';
	groups: Partial<Record<PermissionGroup, PermissionSetting>>;
	tools: Record<string, PermissionSetting>;
	/** the level of each tool with one of its own (OWN_LEVEL), kept apart from `tools`; absent in a file that never had one */
	levels?: Record<string, PermissionSetting>;
	/** the class each tool had when the store last listed the connector (the store reads the server's hints; a chat may not hold them) */
	known: Record<string, PermissionGroup>;
	/** the one switch "Always allow everything" (the signed-in browser and the board; the store ignores it for any other connector) */
	everything?: boolean;
}

export interface StoredPermissions {
	/** the file could not be read: the store treats every tool as Blocked */
	damaged: boolean;
	connectors: Record<string, StoredEntry>;
}

export const isSetting = (value: unknown): value is PermissionSetting => value === 'blocked' || value === 'ask' || value === 'allow';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function defaultSetting(group: PermissionGroup, defaults: StoredEntry['defaults']): PermissionSetting {
	return group === 'reads' && defaults === 'added' ? 'allow' : 'ask';
}

/** Tools with a level of their own (the store's `permission_own`): the signed-in browser's running of code and sending of files, and a Google Sheets change. They ask until the person chooses, never follow the group's Always allow, and are Blocked when the group is. */
const OWN_LEVEL: Record<string, readonly string[]> = { google: ['sheets_update'], signed_in_browser: ['browser_eval', 'browser_upload'] };
/** Tools that count as `reads` for permissions only (the store's `permission_reads`), for a page that has not yet read the store's `known`. */
const PERMISSION_READS: Record<string, readonly string[]> = { board: ['board_read', 'board_show', 'board_hide'] };
/** Tools that change things but start at Always allow (the store's `permission_allow`): the board's `board_edit`. `board_remove` asks. A saved group or tool setting beats it. */
const DEFAULT_ALLOW: Record<string, readonly string[]> = { board: ['board_edit'] };
/** Connectors that offer the one "Always allow everything" switch (the store's `permission_everything`). */
const EVERYTHING_SOURCES: readonly string[] = ['board', 'signed_in_browser'];
const NONE: StoredEntry = { defaults: 'added', groups: {}, known: {}, tools: {} };
const STRICT_NONE: StoredEntry = { defaults: 'strict', groups: {}, known: {}, tools: {} };

/**
 * The setting in force for one tool: its own entry, then its group's, then the default. The group is the class the store recorded for the tool;
 * `unknown` is used for a tool the store has not listed (a server's tool: `changes`, the safe class). A damaged file blocks everything.
 */
export function effectiveSetting(stored: StoredPermissions, sourceId: string, tool: string, unknown: PermissionGroup, strict = false): PermissionSetting {
	if (stored.damaged) return 'blocked';

	// `strict`: a connector that acts as the person. With no entry yet it is "everything asks", never the default of a server added by hand (reads allowed)
	const entry = stored.connectors[sourceId] ?? (strict ? STRICT_NONE : NONE);
	const group: PermissionGroup = PERMISSION_READS[sourceId]?.includes(tool) ? 'reads' : (entry.known[tool] ?? unknown);
	// the switch (the signed-in browser and the board): everything that is not Blocked runs without asking; Blocked at any level still wins
	const everything = entry.everything === true && EVERYTHING_SOURCES.includes(sourceId);

	if (OWN_LEVEL[sourceId]?.includes(tool)) {
		// Blocked when Reading OR Acting is (running code can do both), or when an older file blocked this tool by itself; else its own level, else ask.
		// An older per-tool Allow or Needs approval is not a choice of this level.
		const blocked = GROUPS.some((g) => (entry.groups[g] ?? defaultSetting(g, entry.defaults)) === 'blocked') || entry.tools[tool] === 'blocked';
		const level = entry.levels?.[tool] ?? 'ask';

		return blocked || level === 'blocked' ? 'blocked' : everything ? 'allow' : level;
	}

	const start = DEFAULT_ALLOW[sourceId]?.includes(tool) ? 'allow' : defaultSetting(group, entry.defaults);
	const found = entry.tools[tool] ?? entry.groups[group] ?? start;

	return everything && found !== 'blocked' ? 'allow' : found;
}

export function parseStored(raw: unknown): StoredPermissions {
	const out: StoredPermissions = { connectors: {}, damaged: false };

	if (!isRecord(raw)) return { connectors: {}, damaged: true };

	out.damaged = raw.damaged === true;

	for (const [id, value] of Object.entries(isRecord(raw.connectors) ? raw.connectors : {})) {
		if (!isRecord(value)) continue;

		const groups: StoredEntry['groups'] = {};
		const tools: StoredEntry['tools'] = {};

		for (const [name, setting] of Object.entries(isRecord(value.tools) ? value.tools : {})) if (isSetting(setting)) tools[name] = setting;

		for (const group of GROUPS) {
			const setting = isRecord(value.groups) ? value.groups[group] : undefined;

			if (isSetting(setting)) groups[group] = setting;
		}

		const levels: NonNullable<StoredEntry['levels']> = {};

		for (const [name, setting] of Object.entries(isRecord(value.levels) ? value.levels : {})) if (isSetting(setting)) levels[name] = setting;

		const known: StoredEntry['known'] = {};

		for (const [name, group] of Object.entries(isRecord(value.known) ? value.known : {})) if (group === 'reads' || group === 'changes') known[name] = group;

		out.connectors[id] = { defaults: value.defaults === 'strict' ? 'strict' : 'added', groups, known, tools, ...(Object.keys(levels).length > 0 ? { levels } : {}), ...(value.everything === true ? { everything: true } : {}) }; // `levels` only when the store sent some, as the store itself writes it
	}

	return out;
}

/** Take the Blocked tools out of the list a NEW chat sends. A chat that already froze its list keeps it (frozen-tools.ts); its calls are refused instead. */
export function omitBlocked(defs: readonly OpenAIToolDefinition[], blocked: (toolName: string) => boolean): OpenAIToolDefinition[] {
	return defs.filter((d) => !blocked(d.function.name));
}

export type CallDecision = { action: 'run' } | { action: 'ask' } | { action: 'refuse'; message: string };

/**
 * What a call to a connector's tool does right now, from the setting the store holds at this moment (not the setting the chat's list was frozen with).
 * `approvesInResult`: the tool only PREPARES a change that the person approves in the desktop app window the card under its result opens (the store lists such tools), so
 * Needs approval must not ALSO show the generic Allow-once card. Blocked still refuses.
 */
export function decideCall(setting: PermissionSetting, toolName: string, approvesInResult: boolean = false): CallDecision {
	if (setting === 'blocked') {
		return { action: 'refuse', message: `'${toolName}' is blocked in Connectors, so it was not run. Tell the person it is blocked and that they can unblock it in Connectors. Do not try again.` };
	}

	return setting === 'ask' && !approvesInResult ? { action: 'ask' } : { action: 'run' };
}

// ---- one connector's page ---------------------------------------------------------------------------------

export interface PermissionTool {
	name: string;
	title: string;
	description: string;
	readOnly: string;
	group: PermissionGroup;
	setting: PermissionSetting;
	changed: boolean;
	/** a change approved in the desktop approval window each time: it may be Blocked or Needs approval, never Always allow (the store refuses it too) */
	noAllow: boolean;
}

export interface GroupState {
	title: string;
	count: number;
	/** every tool of the group is a change approved in the desktop approval window: its menu has no Always allow either */
	noAllow?: boolean;
	/** null: the tools of the group differ ("Mixed") */
	setting: PermissionSetting | null;
}

export interface PermissionsDetail {
	id: string;
	sourceId: string;
	label: string;
	ok: boolean;
	reason: string;
	damaged: boolean;
	damagedText: string;
	claimed: boolean;
	groups: Record<PermissionGroup, GroupState>;
	tools: PermissionTool[];
	/** the connector offers the one "Always allow everything" switch, and whether it is on */
	canEverything: boolean;
	everything: boolean;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function parseTool(raw: unknown): PermissionTool | null {
	if (!isRecord(raw) || typeof raw.name !== 'string') return null;

	return {
		changed: raw.changed === true,
		description: text(raw.description),
		group: raw.group === 'reads' ? 'reads' : 'changes',
		name: raw.name,
		noAllow: raw.noAllow === true,
		readOnly: text(raw.readOnly),
		setting: isSetting(raw.setting) ? raw.setting : 'ask',
		title: text(raw.title) || raw.name
	};
}

export function parseDetail(raw: unknown): PermissionsDetail | null {
	if (!isRecord(raw) || typeof raw.id !== 'string') return null;

	const listed = (Array.isArray(raw.tools) ? raw.tools : []).map(parseTool).filter((t): t is PermissionTool => t !== null);
	const groupState = (group: PermissionGroup): GroupState => {
		const value = isRecord(raw.groups) ? raw.groups[group] : undefined;
		const members = listed.filter((t) => t.group === group);

		return { count: isRecord(value) && typeof value.count === 'number' ? value.count : 0, noAllow: members.length > 0 && members.every((t) => t.noAllow), setting: isRecord(value) && isSetting(value.setting) ? value.setting : null, title: GROUP_TITLE[group] };
	};

	return {
		canEverything: raw.canEverything === true,
		claimed: raw.claimed === true,
		damaged: raw.damaged === true,
		damagedText: text(raw.damagedText),
		everything: raw.everything === true,
		groups: { changes: groupState('changes'), reads: groupState('reads') },
		id: raw.id,
		label: text(raw.label),
		ok: raw.ok === true,
		reason: text(raw.reason),
		sourceId: text(raw.sourceId),
		tools: listed
	};
}

export interface ToolFull extends PermissionTool {
	/** the tool's inputs, as the server describes them (read-only) */
	schema: string;
}

export function parseToolFull(raw: unknown): { tool: ToolFull; claimed: boolean; label: string } | null {
	if (!isRecord(raw) || !isRecord(raw.tool)) return null;

	const base = parseTool(raw.tool);

	if (!base) return null;

	return { claimed: raw.claimed === true, label: text(raw.label), tool: { ...base, schema: JSON.stringify(raw.tool.schema ?? {}, null, 2) } };
}
