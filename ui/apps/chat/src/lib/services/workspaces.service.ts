/** The Projects pages' data (chat store, workspace_routes.py): the visible projects, one project, the project of a chat, and the changes: make, move, delete, attach. */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export type FolderAccess = 'ask' | 'always';

export type FolderState = 'ok' | 'missing' | 'notfolder' | 'unreadable';

/** One row of the Projects list. `problem` is the ONE thing wrong, when something is (a folder that is gone). */
export interface ProjectRow {
	id: string;
	name: string;
	project: boolean;
	chats: number;
	folders: number;
	problem: string | null;
	lastModified: number;
	created: number | null;
}

export interface ProjectChat {
	id: string;
	name: string;
	lastModified: number;
}

export interface ProjectFolder {
	path: string;
	label: string;
	access: FolderAccess;
	status: FolderState;
	added: number | null;
	/** the other projects that have this folder too */
	alsoIn: { id: string; name: string }[];
}

export interface ProjectDetail {
	id: string;
	name: string;
	project: boolean;
	visible: boolean;
	created: number | null;
	chats: ProjectChat[];
	folders: ProjectFolder[];
}

/** One file of a project (store workspace_files.py): attached to a message of one of its chats, or made by the model in one's work folder. */
export interface ProjectFile {
	kind: 'attached' | 'made';
	name: string;
	/** an attachment's type (IMAGE, PDF, TEXT ...); `FILE` for one the model made */
	type: string;
	size: number;
	/** when it was attached or last changed (ms) */
	when: number;
	chatId: string;
	chatName: string;
	/** the message it was attached to; empty for a file the model made */
	messageId: string;
	/** a file the app browser downloaded: the site it came from, and whether it is one Margin leaves alone (a program, installer, script, disk image, archive or unknown binary) */
	host?: string;
	notOpened?: boolean;
}

/** `total` is every file there is; `files` is the newest of them (at most the limit), and `more` says the rest were left out. */
export interface ProjectFiles {
	files: ProjectFile[];
	total: number;
	more: boolean;
}

export interface ChatProject {
	id: string;
	name: string;
	project: boolean;
}

async function read<T>(path: string): Promise<T> {
	const response = await storeFetch(`${STORE_URL}/api/workspaces${path}`);

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as T;
}

async function write<T>(action: string, body: Record<string, string>): Promise<T> {
	const response = await storeFetch(`${STORE_URL}/api/workspaces/${action}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get() },
		method: 'POST'
	});

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as T;
}

export const listProjects = async () => (await read<{ workspaces: ProjectRow[] }>('')).workspaces;
export const getProject = (id: string) => read<ProjectDetail>(`/one?id=${encodeURIComponent(id)}`);
export const getProjectFiles = (id: string) => read<ProjectFiles>(`/files?id=${encodeURIComponent(id)}`);
export const projectOfChat = async (conv: string) => (await read<{ project: ChatProject | null }>(`/of?conv=${encodeURIComponent(conv)}`)).project;
export const projectsWithFolder = async (path: string, except: string) => (await read<{ projects: { id: string; name: string }[] }>(`/with-folder?path=${encodeURIComponent(path)}&except=${encodeURIComponent(except)}`)).projects;

/** A new project; with `conv` that chat moves into it. */
export const createProject = (name: string, conv?: string) => write<{ id: string }>('create', conv ? { conv, name } : { name });
/** Make a chat's workspace a project, or rename one. */
export const promoteProject = (id: string, name: string) => write<{ id: string }>('promote', { id, name });
export const moveChat = (conv: string, to: string) => write<{ id: string; to: string; cwdReset: boolean }>('move', { conv, to });
/** Take a chat out of its project: it becomes a chat of its own. */
export const leaveProject = (conv: string) => write<{ id: string; to: string; cwdReset: boolean }>('leave', { conv });
/** Delete a project and keep its chats as separate chats. */
export const deleteProject = (id: string) => write<{ kept: number; trashed: string }>('delete', { id });
export const attachFolder = (id: string, path: string, access: FolderAccess) => write<{ path: string; label: string; access: FolderAccess }>('attach', { access, id, path });
export const detachFolder = (id: string, path: string) => write<{ path: string; label: string; reset: string[] }>('detach', { id, path });
