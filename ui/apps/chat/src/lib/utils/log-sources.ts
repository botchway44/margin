/** The side panel's Logs tab: which logs there are, and how their lines are paged and followed. Pure helpers, so they are unit-tested. */

export interface LogSource {
	id: string;
	label: string;
	/** Every line starts with a time, so the "All" view can merge it by time. */
	timed: boolean;
	size: number;
	modified: number | null;
}

export interface LogTab {
	id: string;
	label: string;
	/** Nothing has been written to it yet (shown muted, still openable). */
	empty: boolean;
}

export interface LogPage {
	lines: string[];
	/** Byte cursor for the lines above this page; null when the page starts the file. */
	before: number | null;
	/** Byte after the last whole line: the `after` of the next Follow refresh. */
	end: number;
	reset?: boolean;
	name?: string;
}

/** The most lines kept in memory for one log (older ones scroll out of the top while following). */
export const MAX_KEPT_LINES = 4000;
export const PAGE_LINES = 400;

export function tabsFor(sources: LogSource[]): LogTab[] {
	return [{ empty: false, id: 'all', label: 'All' }, ...sources.map((s) => ({ empty: s.size === 0, id: s.id, label: s.label }))];
}

export interface TailQuery {
	file: string;
	lines?: number;
	before?: number | null;
	after?: number | null;
}

export function tailUrl(base: string, query: TailQuery): string {
	const params = new URLSearchParams({ file: query.file, lines: String(query.lines ?? PAGE_LINES) });

	if (query.before != null) params.set('before', String(query.before));

	if (query.after != null) params.set('after', String(query.after));

	return `${base}/api/logs/tail?${params}`;
}

/** New lines at the bottom while following; the oldest fall off the top past the cap. */
export function appendLines(have: string[], more: string[]): string[] {
	if (!more.length) return have;

	const all = have.concat(more);

	return all.length > MAX_KEPT_LINES ? all.slice(all.length - MAX_KEPT_LINES) : all;
}

/** An earlier page placed above what is shown. */
export function prependLines(older: string[], have: string[]): string[] {
	return older.concat(have);
}

/** What a Follow refresh changes: nothing, more lines at the bottom, or everything (the file was rotated or is a different one). */
export function applyRefresh(have: string[], page: LogPage, knownName: string | undefined): { lines: string[]; replaced: boolean } {
	if (page.reset || (knownName !== undefined && page.name !== undefined && page.name !== knownName)) return { lines: page.lines, replaced: true };

	return { lines: appendLines(have, page.lines), replaced: false };
}
