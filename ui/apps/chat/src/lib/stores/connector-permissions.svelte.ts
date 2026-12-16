/**
 * What the person allowed for each connector's tools, as a chat needs it (the settings page has its own, per-connector view). Two jobs:
 *   - `settingHeld`: the settings the page already holds, for deciding what a NEW chat offers (a Blocked tool is left out of its list);
 *   - `check`: the settings read FRESH from the chat store at the moment a tool is about to run, so a tool blocked after the chat froze its
 *     list is still refused. If the store cannot be asked, the last answer is used; with none, the call asks first (never silently runs).
 * The store owns the file (store/src/chatstore/connectors/permissions.py); a chat cannot loosen it.
 */
import { getStoredPermissions } from '#lib/services/connector-permissions.service.ts';
import { effectiveSetting, type PermissionGroup, type PermissionSetting, type StoredPermissions } from '#lib/utils/connector-permissions.ts';
import { CODE_TOOL, SIGNED_IN_SOURCE } from '#lib/utils/signed-in-access.ts';

const ASK_SECONDS = 3000;

class ConnectorPermissionsStore {
	/** Goes up every time the signed-in browser's "Acting as you" level (opening a page) differs from the last answer: a chat's "Allow for this chat" on the first-use card is kept only while it stays the same. */
	changesEpoch = $state(0);

	/** Goes up every time the signed-in browser's run-code level (as the store answers it) differs from the last answer: a chat's "Allow for this chat" is kept only while it stays the same. */
	codeEpoch = 0;

	/** the last answer from the store (null before the first) */
	stored = $state<StoredPermissions | null>(null);
	private lastChanges: PermissionSetting | null = null;
	private lastCode: PermissionSetting | null = null;

	/** The setting right now, from a fresh read. Unknown (the store cannot be asked and nothing was held) means ask first. */
	async check(source: string, tool: string, unknown: PermissionGroup, signal?: AbortSignal, strict = false): Promise<PermissionSetting> {
		const latest = await this.refresh(signal);

		return latest === null ? 'ask' : effectiveSetting(latest, source, tool, unknown, strict);
	}

	/** Reads the settings again; a failure keeps what was known. */
	async refresh(signal?: AbortSignal): Promise<StoredPermissions | null> {
		try {
			this.stored = await getStoredPermissions(signal ?? AbortSignal.timeout(ASK_SECONDS));

			const code = effectiveSetting(this.stored, SIGNED_IN_SOURCE, CODE_TOOL, 'changes', true);

			if (this.lastCode !== null && this.lastCode !== code) this.codeEpoch += 1;

			this.lastCode = code;

			const changes = effectiveSetting(this.stored, SIGNED_IN_SOURCE, 'browser_open', 'changes', true);

			if (this.lastChanges !== null && this.lastChanges !== changes) this.changesEpoch += 1;

			this.lastChanges = changes;
		} catch {
			// the store did not answer: keep the last answer (check() asks first when there is none)
		}

		return this.stored;
	}

	/** The setting from what the page holds. With nothing held yet it says ask (not blocked): the call itself is checked again, fresh, when it runs. */
	settingHeld(source: string, tool: string, unknown: PermissionGroup): PermissionSetting {
		return this.stored === null ? 'ask' : effectiveSetting(this.stored, source, tool, unknown);
	}
}

export const connectorPermissions = new ConnectorPermissionsStore();
