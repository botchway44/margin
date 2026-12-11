/** Reads the chat store's replies for the Connectors page into plain typed rows. A row that is not the expected shape is dropped, never guessed. */
import type { ConnectorHealth, HealthStatus, ToolRow } from '#lib/utils/connector-entries.ts';

const STATUSES: readonly string[] = ['connected', 'sign_in_expired', 'not_responding', 'needs_setup', 'stopped', 'failed'];

/** What the store says about one tool source (a Google connector or an MCP server): where it sends data, whether it is private. */
export interface SourceInfo {
	id: string;
	label: string;
	origin: string;
	description: string;
	hasSecret: boolean;
	privateData: boolean;
	setupNeeded: string | null;
}

const isStatus = (value: unknown): value is HealthStatus => typeof value === 'string' && STATUSES.includes(value);

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function parseHealth(raw: unknown): ConnectorHealth[] {
	const out: ConnectorHealth[] = [];

	for (const item of Array.isArray(raw) ? raw : []) {
		if (typeof item !== 'object' || item === null || !('id' in item) || !('status' in item)) continue;

		if (typeof item.id !== 'string' || !isStatus(item.status)) continue;

		out.push({ checkedAt: 'checkedAt' in item && typeof item.checkedAt === 'number' ? item.checkedAt : 0, id: item.id, message: 'message' in item ? text(item.message) : '', status: item.status });
	}

	return out;
}

export function parseSources(raw: unknown): SourceInfo[] {
	const out: SourceInfo[] = [];

	for (const item of Array.isArray(raw) ? raw : []) {
		if (typeof item !== 'object' || item === null || !('id' in item) || typeof item.id !== 'string') continue;

		out.push({
			description: 'description' in item ? text(item.description) : '',
			hasSecret: 'hasSecret' in item && item.hasSecret === true,
			id: item.id,
			label: 'label' in item ? text(item.label) : item.id,
			origin: 'origin' in item ? text(item.origin) : '',
			// the store says private unless a source declares otherwise: so does this page
			privateData: !('privateData' in item) || item.privateData !== false,
			setupNeeded: 'setupNeeded' in item && typeof item.setupNeeded === 'string' ? item.setupNeeded : null
		});
	}

	return out;
}

export function parseTools(raw: unknown): ToolRow[] {
	const out: ToolRow[] = [];

	for (const item of Array.isArray(raw) ? raw : []) {
		if (typeof item !== 'object' || item === null || !('name' in item) || typeof item.name !== 'string') continue;

		out.push({
			description: 'description' in item ? text(item.description) : '',
			name: item.name,
			readOnly: 'readOnly' in item ? text(item.readOnly) : 'no',
			title: 'title' in item && text(item.title) ? text(item.title) : item.name
		});
	}

	return out;
}
