/**
 * The row patch (C-447): the store's `POST /api/<table>/patch` merges a small change into a stored row under its own lock, so the
 * app never reads a row, edits it and writes the whole thing back over what another window or `margin` saved in between.
 *
 * This file holds the shape of a patch, what an OLD store (one without the action) is asked instead, and the one-time memory of
 * which kind of store this is.
 */
import { StoreError } from './store-error';

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** What to change in one row. The store applies set, then unset, then append (skips ids already there), then remove. */
export interface RowPatch {
	set?: Record<string, Json>;
	unset?: string[];
	append?: Record<string, string[]>;
	remove?: Record<string, string[]>;
}

export type RowPatchOp = RowPatch & { id: string };

/** Fields the store refuses to patch: its rules (workspace, working folder) must run on them, which only a whole-row put does. */
const LOCKED = new Set(['id', 'convId', 'workspaceId', 'cwd']);

export function touchesLockedField(patch: RowPatch): boolean {
	const named = [...Object.keys(patch.set ?? {}), ...(patch.unset ?? []), ...Object.keys(patch.append ?? {}), ...Object.keys(patch.remove ?? {})];

	return named.some((field) => LOCKED.has(field));
}

/** Applies a patch to a row the way the store does. Used only when the store is too old to do it. */
export function applyPatch(row: Record<string, Json | undefined>, patch: RowPatch): void {
	Object.assign(row, patch.set ?? {});

	for (const field of patch.unset ?? []) delete row[field];

	for (const [field, ids] of Object.entries(patch.append ?? {})) {
		const have = idsOf(row[field]);

		row[field] = [...have, ...ids.filter((id) => !have.includes(id))];
	}

	// like the store: remove on a field that is absent or null leaves it as it is
	for (const [field, ids] of Object.entries(patch.remove ?? {})) if (Array.isArray(row[field])) row[field] = idsOf(row[field]).filter((id) => !ids.includes(id));
}

function idsOf(value: Json | undefined): string[] {
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** When a store last said it has no patch action (0: never). After RETRY_AFTER_MS the app asks again, so a store that was restarted newer is used. */
let unsupportedAt = 0;
const RETRY_AFTER_MS = 5 * 60_000;

/** False for a few minutes after a store answered "unknown action: patch": changes use get + put meanwhile. */
export function patchSupported(): boolean {
	return unsupportedAt === 0 || Date.now() - unsupportedAt > RETRY_AFTER_MS;
}

export function markPatchUnsupported(): void {
	if (patchSupported()) console.warn('The chat store has no row patch (it is older than the app): changes are saved the slower way, which can overwrite what another window saves at the same moment.');

	unsupportedAt = Date.now();
}

/** For tests: forget what was learned about the store. */
export function resetPatchSupport(): void {
	unsupportedAt = 0;
}

/** The reply of a store that has no patch action (it was started before this feature). */
export function isUnknownPatch(error: Error): boolean {
	return error instanceof StoreError && error.status === 404 && /unknown action/i.test(error.details);
}
