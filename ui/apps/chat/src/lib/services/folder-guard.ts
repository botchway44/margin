/**
 * The chat store's answers about folders (store/src/chatstore/folderguard.py and folderstate.py).
 *
 * The store decides whether a tool call may reach a path (it follows links, `..`, `~` and case the way the disk does) and
 * whether a folder the person opened is still there. This file only asks and reads the answer.
 */
import { refreshChatMemory } from './learning-memory';
import { STORE_URL } from './remote-db';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export type FolderStatus = 'ok' | 'missing' | 'notfolder' | 'unreadable' | 'none';

export interface GuardPath {
	/** The real place the call reaches. */
	path: string;
	/** The folder "always allow" would save (the path itself when it is a folder). */
	dir: string;
}

export interface GuardAnswer {
	verdict: 'allow' | 'ask' | 'blocked';
	paths: GuardPath[];
	blocked: string[];
	/** "Always allow this folder" is offered (never for the shell, never for the whole disk). */
	canRemember: boolean;
	folderStatus: FolderStatus;
	/** the folder the store judged the call from: the one asked about, else the chat's own work folder (the store names it when none is sent) */
	folder: string;
	/** plain words for a refusal that is not "private" (the old content of a work file could not be kept): shown instead of the private-folder text */
	reason: string;
}

export interface WorkspaceState {
	/** The folder opened now (null: none, or it went away). */
	path: string | null;
	/** The folder that was opened, even when it went away. */
	saved: string | null;
	status: FolderStatus;
}

const STATUSES: readonly FolderStatus[] = ['ok', 'missing', 'notfolder', 'unreadable', 'none'];

function isStatus(
	value: object | string | number | boolean | null | undefined
): value is FolderStatus {
	return STATUSES.some((status) => status === value);
}

type Json = object | string | number | boolean | null | undefined;

function isRecord(value: Json): value is Record<string, Json> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asStatus(value: object | string | number | boolean | null | undefined): FolderStatus {
	return isStatus(value) ? value : 'ok';
}

function strings(value: object | string | number | boolean | null | undefined): string[] {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === 'string')
		: [];
}

export function parseGuardAnswer(body: object | null): GuardAnswer | null {
	if (!isRecord(body)) return null;

	const verdict = body.verdict;

	if (verdict !== 'allow' && verdict !== 'ask' && verdict !== 'blocked') return null;

	const paths: GuardPath[] = [];

	if (Array.isArray(body.paths)) {
		for (const item of body.paths) {
			if (isRecord(item) && typeof item.path === 'string' && typeof item.dir === 'string') {
				paths.push({ dir: item.dir, path: item.path });
			}
		}
	}

	return {
		blocked: strings(body.blocked),
		canRemember: body.canRemember === true,
		folder: typeof body.folder === 'string' ? body.folder : '',
		folderStatus: asStatus(body.folderStatus),
		paths,
		reason: typeof body.reason === 'string' ? body.reason : '',
		verdict
	};
}

/** How long the page waits for the store's answer about one tool call before it counts as no answer. */
const GUARD_TIMEOUT_MS = 10_000;

async function postJson(path: string, body: object, token?: string): Promise<Response> {
	return fetch(`${STORE_URL}${path}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json', ...(token ? { [UI_TOKEN_HEADER]: token } : {}) },
		method: 'POST',
		signal: AbortSignal.timeout(GUARD_TIMEOUT_MS)
	});
}

/**
 * The tools the store judges by where the path REALLY leads (links, `..`, case, the chat store's private folders): the file tools, the media reader
 * and the shell (store/src/chatstore/folderguard.py FILE_TOOLS and SHELL_TOOLS). The page cannot follow a link, so it is not the authority for these.
 */
export const JUDGED_TOOLS: readonly string[] = [
	'read_file',
	'write_file',
	'edit_file',
	'file_glob_search',
	'grep_search',
	'read_media',
	'exec_shell_command'
];

/**
 * The words for a judged call the store did not answer (down, a 404, an error, too slow): it does not run. Silence is never "yes": the page cannot see
 * where a path leads, and a read goes straight to llama-server, which cannot tell one chat's files from another's. '' for any other tool.
 */
export function unansweredReason(tool: string): string {
	if (!JUDGED_TOOLS.includes(tool)) return '';

	return tool === 'write_file' || tool === 'edit_file'
		? "Margin's store could not be reached, so it could not keep the earlier version of the file. Nothing was written. Try again in a moment."
		: "Margin's store could not be reached, so it could not check where this path really leads. Nothing was read or run. Try again in a moment.";
}

/**
 * The store's verdict on one tool call, or null when the store cannot be asked (down, 404, an error, no answer in time). `folder` is left out when
 * none is opened: the store then judges from the chat's own work folder.
 */
export async function checkToolCall(
	convId: string,
	tool: string,
	args: object,
	folder: string | undefined,
	toolCallId = ''
): Promise<GuardAnswer | null> {
	try {
		const response = await postJson('/api/folderguard/check', {
			args,
			convId,
			...(folder ? { folder } : {}),
			tool,
			toolCallId
		});

		return response.ok ? parseGuardAnswer(await response.json()) : null;
	} catch {
		return null;
	}
}

/**
 * "Always allow this folder for this project": the store attaches `dir` to the chat's workspace at that level (a chat with no workspace yet keeps
 * the old list for `folder`). Resolves to the store's reason when it refuses.
 */
export async function allowFolder(
	folder: string,
	dir: string,
	convId: string
): Promise<string | null> {
	try {
		const response = await postJson(
			'/api/folderguard/allow',
			{ convId, dir, folder },
			await uiToken.get()
		); // only a click on the card may add a grant

		if (response.ok) {
			// the folder is now attached to this chat's workspace: its description and the project's notes change, so the held text is read again at once
			// (one prompt re-read, caused by the person; docs/plans/workspaces.md section 5)
			await refreshChatMemory(convId).catch(() => undefined);

			return null;
		}

		const body: object | null = await response.json().catch(() => null);

		return isRecord(body) && typeof body.error === 'string' ? body.error : 'The store said no.';
	} catch {
		return 'Margin could not reach its store.';
	}
}

/** One status per path (a path the store could not be asked about is not reported). */
export async function folderStatuses(paths: string[]): Promise<Record<string, FolderStatus>> {
	if (paths.length === 0) return {};

	try {
		const response = await postJson('/api/folders/status', { paths });
		const body: object | null = response.ok ? await response.json() : null;
		const out: Record<string, FolderStatus> = {};

		if (isRecord(body) && isRecord(body.statuses)) {
			for (const [path, status] of Object.entries(body.statuses)) out[path] = asStatus(status);
		}

		return out;
	} catch {
		return {};
	}
}

export async function workspaceState(): Promise<WorkspaceState | null> {
	try {
		const response = await fetch(`${STORE_URL}/api/workspace/remembered`);
		const body: object | null = response.ok ? await response.json() : null;

		if (!isRecord(body)) return null;

		return {
			path: typeof body.path === 'string' ? body.path : null,
			saved: typeof body.saved === 'string' ? body.saved : null,
			status: asStatus(body.status)
		};
	} catch {
		return null;
	}
}

/** "Open without a folder": the store stops remembering the folder that went away. */
export async function forgetWorkspace(): Promise<boolean> {
	try {
		let response = await postJson('/api/workspace', { path: null }, await uiToken.get());

		if (response.status === 403) {
			uiToken.reset(); // a restarted store answers 403 to the old token: ask once more, retry once
			response = await postJson('/api/workspace', { path: null }, await uiToken.get());
		}

		return response.ok;
	} catch {
		return false;
	}
}

/** What went wrong with a folder, in plain words. */
export function folderProblemText(status: FolderStatus, path: string): string {
	switch (status) {
		case 'notfolder':
			return `${path} is a file now, not a folder.`;
		case 'unreadable':
			return `Margin is not allowed to look inside ${path}.`;
		default:
			return `Margin cannot find ${path}. It may have been moved or deleted, or its disk is not connected.`;
	}
}
