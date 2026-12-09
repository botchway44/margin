/**
 * Saves a settings change the moment it is made and tells the person, calmly, that it was kept.
 *
 * ONE mechanism for every autosaving setting (dialog, page, sheet): `change(key, value)` checks the value
 * (utils/settings-save.ts), applies it to the settings store, then waits until the settings file has really
 * taken it (`settle` resolves to null, or to the reason it did not). `status` drives the one shared indicator
 * (SettingsSaveStatus): saved (goes away by itself), or failed with what failed and a Retry.
 */
import { prepareConfigUpdate } from '#lib/utils/settings-save.ts';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

interface Deps {
	/** Writes the checked values to the settings store (which sends them to the settings file). */
	apply: (updates: Record<string, string | number | boolean>) => void;
	fields: readonly SettingsFieldConfig[];
	/** The words the person knows a setting by. */
	labelOf: (key: string) => string;
	/** Sends the writes that failed again. */
	retry: () => void;
	/** How long "Saved" stays. */
	savedForMs?: number;
	/** Resolves null once every pending write reached the file, or the reason one did not. */
	settle: () => Promise<string | null>;
}

const SAVED_FOR_MS = 2500;

export class SettingsAutosave {
	/** False when the value itself was refused: the person must change it, sending it again would fail the same way. */
	canRetry = $state(false);
	message = $state('');
	status = $state<SaveStatus>('idle');

	private clearTimer: ReturnType<typeof setTimeout> | undefined;

	async change(key: string, value: string | boolean): Promise<void> {
		const prepared = prepareConfigUpdate(key, value, this.deps.fields);

		if (!prepared.ok) {
			this.fail(prepared.message, false);

			return;
		}

		this.status = 'saving';
		this.deps.apply(prepared.updates);
		await this.finish(Object.keys(prepared.updates));
	}

	constructor(private deps: Deps) {}

	/** Hides the indicator (the person looked at a failure that no longer applies). */
	dismiss(): void {
		clearTimeout(this.clearTimer);
		this.status = 'idle';
		this.message = '';
	}

	async retry(): Promise<void> {
		if (!this.canRetry) return;

		this.status = 'saving';
		this.deps.retry();
		await this.finish([]);
	}

	private fail(message: string, canRetry: boolean): void {
		clearTimeout(this.clearTimer);
		this.message = message;
		this.canRetry = canRetry;
		this.status = 'failed';
	}

	private async finish(keys: string[]): Promise<void> {
		const problem = await this.deps.settle();

		if (problem !== null) {
			const names = keys.map((key) => this.deps.labelOf(key)).join(', ');

			this.fail(names ? `Could not save ${names}: ${problem}` : `Could not save: ${problem}`, true);

			return;
		}

		clearTimeout(this.clearTimer);
		this.message = '';
		this.canRetry = false;
		this.status = 'saved';
		this.clearTimer = setTimeout(() => {
			if (this.status === 'saved') this.status = 'idle';
		}, this.deps.savedForMs ?? SAVED_FOR_MS);
	}
}

export function createSettingsAutosave(deps: Deps): SettingsAutosave {
	return new SettingsAutosave(deps);
}
