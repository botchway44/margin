/**
 * The Connectors page's data: the Google client file and accounts, the saved MCP servers, and the health of each (one shared check in the
 * chat store). Kept in memory only. Both pages (the list and a connector's own page) use this one object; `start()` and `stop()` are counted,
 * so going from the list to a detail page never stops the five-minute refresh in between. Everything the pages DO (connect, disconnect, turn
 * on or off, remove, upload the client file) is here too, so a button on the list and the same button on the detail page cannot differ.
 */
import { getConnectorHealth } from '#lib/services/connectors.service.ts';
import { disconnectGoogle, getGoogleClient, listGoogleAccounts, removeGoogleClient, uploadGoogleClient } from '#lib/services/google.service.ts';
import { describeError } from '#lib/services/store-error.ts';
import { accountHealth, buildEntries, type ConnectorEntry, type ConnectorHealth, entryHealth, type McpServerLike } from '#lib/utils/connector-entries.ts';
import { type GoogleAccountRow, type GoogleClientInfo, type GooglePermission, PERMISSIONS } from '#lib/utils/google-tool.ts';
import { parseMcpServerSettings } from '#lib/utils/mcp.ts';
import { removeServerEntry, setServerEnabled } from '#lib/utils/mcp-servers-edit.ts';
import { settingsStore } from './settings/index.svelte';
import { toolsStore } from './tools.svelte';

const HEALTH_EVERY_MS = 5 * 60 * 1000;

/** The settings file is written in the background (app-storage.ts has no way to wait for it), and the health check reads that file: give the write a moment first. */
const settingsSaved = () => new Promise<void>((resolve) => setTimeout(resolve, 400));

export type Confirm = { kind: 'disconnect'; id: string } | { kind: 'remove-server'; id: string; name: string } | { kind: 'remove-file' };

class ConnectorEntriesStore {
	client = $state<GoogleClientInfo | null>(null);
	accounts = $state<GoogleAccountRow[]>([]);
	loaded = $state(false);
	loadError = $state('');
	health = $state<ConnectorHealth[]>([]);
	/** `loading` until the first answer; `failed` when the check itself could not run (the store is older, or did not answer) */
	healthState = $state<'loading' | 'ready' | 'failed'>('loading');
	busy = $state(false);
	message = $state('');
	messageIsError = $state(false);
	/** the sign-in dialog and the confirm dialog, shared by both pages (ConnectorDialogs.svelte shows them) */
	connectOpen = $state(false);
	reconnect = $state<{ email: string; permissions: GooglePermission[]; add?: GooglePermission } | null>(null);
	/** the last account the sign-in dialog connected, and how many times it has: a card that asked for a reconnect watches these */
	connectedEmail = $state('');
	connectedCount = $state(0);
	confirm = $state<Confirm | null>(null);
	stepsOpen = $state(false);
	fileInput = $state<HTMLInputElement | null>(null);
	private users = 0;
	private timer: ReturnType<typeof setInterval> | undefined;

	/** the saved MCP servers, on or off, exactly as the settings hold them */
	get servers(): McpServerLike[] {
		return parseMcpServerSettings(settingsStore.config.mcpServers).map((s) => ({ displayName: s.displayName, enabled: s.enabled, headers: s.headers, id: s.id, name: s.name, url: s.url }));
	}

	get entries(): ConnectorEntry[] {
		return buildEntries({ accounts: this.accounts, client: this.client, servers: this.servers });
	}

	get configured(): boolean {
		return this.client?.configured === true;
	}

	/**
	 * What the load gate may count as "held": real data only. `entries` always carries the Google row, so counting it would show
	 * "Not connected" before the store has answered (the truth is unknown then). The row is the true state once the store answered.
	 */
	get gateCount(): number {
		if (this.loaded && this.loadError === '') return this.entries.length;

		return this.accounts.length + this.servers.length;
	}

	healthOf(id: string): ConnectorHealth | undefined {
		return this.health.find((h) => h.id === id);
	}

	/** The health of a service: a server's own, or Google's worst account (or "Not connected"). */
	healthOfEntry(entry: ConnectorEntry): ConnectorHealth | undefined {
		return entryHealth(entry, this.health);
	}

	/** The account whose sign-in the service's Reconnect button should open: the first one that expired, else the first. */
	reconnectTarget(): GoogleAccountRow | undefined {
		return this.accounts.find((a) => accountHealth(a.email, this.health)?.status === 'sign_in_expired') ?? this.accounts[0];
	}

	say(text: string, isError = false): void {
		this.message = text;
		this.messageIsError = isError;
	}

	async load(): Promise<void> {
		try {
			[this.client, this.accounts] = await Promise.all([getGoogleClient(), listGoogleAccounts()]);
			this.loadError = '';
			void toolsStore.refreshGoogleAccounts(); // the model is offered the Google tools as soon as an account exists
		} catch (error) {
			this.loadError = describeError(error);
		} finally {
			this.loaded = true;
		}
	}

	async checkHealth(fresh = false): Promise<void> {
		try {
			this.health = await getConnectorHealth(fresh, AbortSignal.timeout(20_000));
			this.healthState = 'ready';
		} catch {
			// a failed check never hides the list: the rows say "Could not check" and Try again asks once more
			this.healthState = this.health.length ? 'ready' : 'failed';
		}
	}

	/** Reads everything again (after a change). */
	async refresh(fresh = false): Promise<void> {
		await Promise.all([this.load(), this.checkHealth(fresh)]);
	}

	start(): void {
		this.users += 1;

		if (this.users > 1) return;

		void this.refresh();
		this.timer = setInterval(() => void this.checkHealth(), HEALTH_EVERY_MS);
	}

	stop(): void {
		this.users = Math.max(0, this.users - 1);

		if (this.users === 0) clearInterval(this.timer);
	}

	private async act(work: () => Promise<unknown> | void, done: string): Promise<boolean> {
		this.busy = true;

		try {
			await work();
			this.say(done);
			await this.refresh(true);

			return true;
		} catch (error) {
			this.say(describeError(error), true);

			return false;
		} finally {
			this.busy = false;
		}
	}

	/** Opens the sign-in dialog: a new account, or `row` again (its current services ticked, plus `add` if given). */
	startConnect(row?: GoogleAccountRow, options?: { add?: GooglePermission }): void {
		this.reconnect = row ? { add: options?.add, email: row.email, permissions: PERMISSIONS.map((p) => p.id).filter((id) => row.scopes.includes(id)) } : null;
		this.connectOpen = true;
	}

	connected(email: string): void {
		this.connectedEmail = email;
		this.connectedCount += 1;
		this.say(`Connected ${email}.`);
		void this.refresh(true);
	}

	pickFile(): void {
		this.fileInput?.click();
	}

	async uploadClient(file: File | undefined): Promise<void> {
		if (!file) return;

		if (file.size > 20 * 1024) return this.say('That file is too big to be a Google client file.', true);

		await this.act(async () => uploadGoogleClient(await file.text()), 'Saved. You can connect an account now.');
	}

	disconnectAccount(email: string): Promise<boolean> {
		return this.act(() => disconnectGoogle(email), 'Disconnected.');
	}

	removeClientFile(): Promise<boolean> {
		return this.act(removeGoogleClient, 'Removed. Connected accounts will need the file again.');
	}

	/** Turns an MCP server on or off in the saved list (the same list the MCP editor writes). */
	setServerOn(serverId: string, on: boolean): Promise<boolean> {
		return this.act(async () => {
			const next = setServerEnabled(settingsStore.config.mcpServers, serverId, on);

			if (next === null) throw new Error('That server is no longer in the list.');

			settingsStore.updateConfig('mcpServers', next);
			await settingsSaved();
		}, on ? 'Turned on.' : 'Turned off.');
	}

	removeServer(serverId: string): Promise<boolean> {
		return this.act(async () => {
			const next = removeServerEntry(settingsStore.config.mcpServers, serverId);

			if (next === null) throw new Error('That server is no longer in the list.');

			settingsStore.updateConfig('mcpServers', next);
			await settingsSaved();
		}, 'Removed.');
	}

	async runConfirmed(): Promise<boolean> {
		const asked = this.confirm;

		this.confirm = null;

		if (asked?.kind === 'disconnect') return this.disconnectAccount(asked.id);

		if (asked?.kind === 'remove-server') return this.removeServer(asked.id);

		if (asked?.kind === 'remove-file') return this.removeClientFile();

		return false;
	}
}

export const connectorEntries = new ConnectorEntriesStore();
