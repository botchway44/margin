/**
 * What the Home page shows, gathered in one go from the places that already know it: the chat store (jobs, updates,
 * chats, sandbox), the model server (is it answering?) and, in the desktop app, the approval key. A part that cannot
 * be reached comes back as null: the page says so for that part and shows the rest.
 */
import { type CatchupState, getCatchup } from './catchup.service';
import { dropFileUrl, fetchDropFile, isDropId, parseDropId } from './chat-attachments.service';
import { fetchRootFile, isRootId, parseRootId, rootFileUrl } from './chat-roots.service';
import { STORE_URL } from './remote-db';
import { listNeeds, type NeedsListing, type UpdatesListing } from './updates.service';
import { createSlotsReader } from '#lib/services/slots.service.ts';
import type { Page } from '#lib/utils/infinite-list.svelte.ts';
import { scheduleText } from '#lib/utils/schedule-label.ts';
import type { JobRow, RunRow } from '#lib/utils/schedule-tool.ts';
import type { TaskRow } from '#lib/utils/task-tool.ts';

export interface HomeChat {
	id: string;
	name: string;
	lastModified: number;
	/** When it was pinned (ms), if it is: Home lists the newest pin first. */
	pinnedAt?: number;
}

/** A file the assistant made, from the sandbox's work folder (the store's artifacts.py). */
export interface ArtifactRow {
	path: string;
	name: string;
	kind: 'image' | 'code' | 'document' | 'data' | 'web' | 'other';
	size: number;
	modified: number;
	preview: string;
}

/** The address of one artifact's bytes (served so that nothing in it can run). A file of an attached folder (`@root/...`) or a dropped file (`@drop/...`) has an address too, but it answers only a call that carries the page token: read it with `fetchArtifact`. */
export function artifactUrl(path: string): string {
	const ref = parseRootId(path);
	const drop = parseDropId(path);

	if (drop !== null) return dropFileUrl(drop);

	return ref === null
		? `${STORE_URL}/api/artifacts/file?path=${encodeURIComponent(path)}`
		: rootFileUrl(ref);
}

/** The bytes of one artifact, whichever folder it is in: a chat's or the sandbox's file by its address, a file of an attached folder with the page token. */
export function fetchArtifact(path: string, signal: AbortSignal): Promise<Response> {
	if (isDropId(path)) return fetchDropFile(path, signal);

	return isRootId(path) ? fetchRootFile(path, signal) : fetch(artifactUrl(path), { signal });
}

/** Fetches for `url` (an `artifactUrl`), with what it needs: the page token for an attached folder's file. For viewers that fetch an address themselves. */
export function artifactFetcher(
	path: string
): (url: string, init: { signal: AbortSignal }) => Promise<Response> {
	return (_url, init) => fetchArtifact(path, init.signal);
}

/** Opens one chat or sandbox file in a new window (by its address). A file of an attached folder has no address a window can use (the call needs the page token): use `saveArtifactCopy`. */
export function openArtifactWindow(path: string): void {
	window.open(artifactUrl(path), '_blank', 'noopener');
}

/**
 * Saves a copy of any artifact through a download link on the bytes read with the page token (a click handler, no popup, so the desktop app's lock-down of new windows does not matter:
 * Electron's chat window has no download handler of its own, so it asks where to save). Throws when the file cannot be read; the object address is always given back.
 */
export async function saveArtifactCopy(path: string, name: string): Promise<void> {
	const response = await fetchArtifact(path, AbortSignal.timeout(30_000));

	if (!response.ok) throw new Error('the file could not be read');

	const address = URL.createObjectURL(await response.blob());

	try {
		const link = document.createElement('a');

		link.href = address;
		link.download = name;
		link.rel = 'noopener';
		document.body.append(link);
		link.click();
		link.remove();
	} finally {
		// the save has started by the time the click returns; the address is not kept
		setTimeout(() => URL.revokeObjectURL(address), 1000);
	}
}

export interface HomeSnapshot {
	/** the built-in Catch me up task; null when this store has none */
	catchup: CatchupState | null;
	artifacts: ArtifactRow[] | null;
	/** when every chat was last touched (ms), for the week's activity */
	chatTimes: number[];
	jobs: (JobRow & { lastRuns?: RunRow[]; pausedByFailure?: boolean })[] | null;
	updates: UpdatesListing | null;
	/** the urgent updates still waiting (Needs you); null on an older store, and then the row is hidden */
	needs: NeedsListing | null;
	tasks: TaskRow[] | null;
	chats: HomeChat[] | null;
	/** every pinned chat (not archived), newest pin first; Home shows them above the recent ones */
	pinned: HomeChat[] | null;
	sandbox: { dockerUp: boolean; mode: string } | null;
	/** the chat model: answering someone now, or free; null when it cannot be reached */
	model: { busy: boolean } | null;
	store: boolean;
	approvals: 'ready' | 'not-set-up' | 'needs-desktop' | 'unknown';
}

/** Home shows a few of each: the newest chats and updates. Each has its own page for the rest, which pages. */
const HOME_CHATS = 6;
const HOME_UPDATES = 50;
/** Needs you shows this many urgent updates; the rest are behind "+N more". */
const HOME_NEEDS = 3;
/** Pinned chats are few and chosen: Home lists up to this many of them. */
const HOME_PINNED = 50;

async function json<T>(url: string): Promise<T | null> {
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(4000) });

		return response.ok ? ((await response.json()) as T) : null;
	} catch {
		return null;
	}
}

const readSlots = createSlotsReader();

export async function loadHome(): Promise<HomeSnapshot> {
	const [
		jobs,
		updates,
		tasks,
		chats,
		pinned,
		sandbox,
		slots,
		approver,
		health,
		artifacts,
		catchup,
		needs
	] = await Promise.all([
		json<{ jobs: HomeSnapshot['jobs'] }>(`${STORE_URL}/api/schedule`),
		json<UpdatesListing>(`${STORE_URL}/api/updates?limit=${HOME_UPDATES}`),
		json<{ tasks: TaskRow[] }>(`${STORE_URL}/api/tasks?open=1`),
		json<Page<HomeChat>>(
			`${STORE_URL}/api/conversations?order=lastModified&desc=1&limit=${HOME_CHATS}&runs=0&archived=0`
		),
		json<Page<HomeChat>>(
			`${STORE_URL}/api/conversations?only=pinned&limit=${HOME_PINNED}&runs=0&archived=0`
		),
		json<{ dockerUp: boolean; mode: string }>(`${STORE_URL}/api/sandbox`),
		readSlots().catch(() => null),
		json<{ public: string | null }>(`${STORE_URL}/api/schedule/approver`),
		json<{ ok: boolean }>(`${STORE_URL}/health`),
		json<{ files: ArtifactRow[] }>(`${STORE_URL}/api/artifacts`),
		getCatchup(),
		listNeeds(HOME_NEEDS)
	]);
	const desktop = typeof window === 'undefined' ? undefined : window.desktop?.schedule;

	let approvals: HomeSnapshot['approvals'] = 'unknown';

	if (approver) {
		if (approver.public === null) approvals = 'not-set-up';
		else if (!desktop) approvals = 'needs-desktop';
		else approvals = 'ready';
	}

	return {
		approvals,
		artifacts: artifacts?.files ?? null,
		catchup,
		chats: chats ? chats.items : null,
		chatTimes: chats ? chats.items.map((c) => c.lastModified) : [],
		jobs: jobs?.jobs ?? null,
		model: Array.isArray(slots) ? { busy: slots.some((s) => s.is_processing) } : null,
		needs,
		pinned: pinned
			? [...pinned.items].sort(
					(a, b) => (b.pinnedAt ?? b.lastModified) - (a.pinnedAt ?? a.lastModified)
				)
			: null,
		sandbox,
		store: health?.ok === true,
		tasks: tasks?.tasks ?? null,
		updates
	};
}

/** One thing on the activity row: a task, an update, a job waiting for you, or a file the assistant made. */
export interface ActivityItem {
	id: string;
	kind: 'review' | 'input' | 'approve' | 'update' | 'working' | 'file';
	/** the short label over the title, e.g. "For you to review · email from a recruiter" */
	label: string;
	title: string;
	excerpt: string;
	/** seconds since 1970 */
	time: number;
	needsYou: boolean;
	/** where Home opens it (#/home?...) */
	href: string;
	artifact?: ArtifactRow;
	/** set for a task: Home opens it through openTask (the run chat, or the task page) */
	task?: TaskRow;
}

/** Everything worth seeing, newest first, with what waits for the person ahead of the rest. */
export function activity(snap: HomeSnapshot): ActivityItem[] {
	const items: ActivityItem[] = [];
	const from = (source: string | null | undefined) => (source ? ` · ${source}` : '');

	for (const task of snap.tasks ?? []) {
		if (task.status === 'input')
			items.push({
				excerpt: task.note,
				href: `#/tasks/${task.id}`,
				id: `task-${task.id}`,
				kind: 'input',
				label: `Needs your input${from(task.source)}`,
				needsYou: true,
				task,
				time: task.updated,
				title: task.title
			});
		else if (task.status === 'review')
			items.push({
				excerpt: task.note,
				href: `#/tasks/${task.id}`,
				id: `task-${task.id}`,
				kind: 'review',
				label: `For you to review${from(task.source)}`,
				needsYou: true,
				task,
				time: task.updated,
				title: task.title
			});
		else if (task.status === 'todo' || task.status === 'doing')
			items.push({
				excerpt: task.details,
				href: `#/tasks/${task.id}`,
				id: `task-${task.id}`,
				kind: 'working',
				label: `${task.status === 'doing' ? 'Working on it' : 'On my list'}${from(task.source)}`,
				needsYou: false,
				task,
				time: task.updated,
				title: task.title
			});
	}

	for (const job of snap.jobs ?? [])
		if (!job.approved)
			items.push({
				excerpt: job.prompt,
				href: `#/scheduled/${job.id}`,
				id: `job-${job.id}`,
				kind: 'approve',
				label: `Needs your approval · ${scheduleText(job.schedule)}`,
				needsYou: true,
				time: job.lastRun ?? Date.now() / 1000,
				title: job.name
			});

	for (const item of snap.updates?.items ?? [])
		if (!item.read && !/^(Ready for your review|Needs your input):/.test(item.title))
			items.push({
				excerpt: item.body,
				href: `#/home?update=${item.id}`,
				id: `update-${item.id}`,
				kind: 'update',
				label: `Update · ${item.jobName}`,
				needsYou: true,
				time: item.time,
				title: item.title
			});

	for (const file of snap.artifacts ?? [])
		items.push({
			artifact: file,
			excerpt: file.preview,
			href: `#/home?artifact=${encodeURIComponent(file.path)}`,
			id: `file-${file.path}`,
			kind: 'file',
			label: 'File',
			needsYou: false,
			time: file.modified,
			title: file.name
		});

	return items.sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || b.time - a.time);
}
